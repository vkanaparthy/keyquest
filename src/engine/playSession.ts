import type { Hand, PlayMode, Song } from '../music/types'

/**
 * Runs one play-through of a song and scores it.
 *
 * - wait:     the roll stops at each note (or chord) until you play it. Only right/wrong keys count.
 * - practice: the roll keeps moving (usually slowed down); timing and holds are scored.
 * - perform:  full tempo, same scoring as practice; the only mode that can earn 3 stars below 100% tempo.
 *
 * Time is measured in beats. Input events carry performance.now() timestamps, so a key
 * pressed between two animation frames is judged at the moment it was actually pressed.
 */

export type Rating = 'perfect' | 'good'

export interface NoteJudgement {
  status: 'pending' | 'hit' | 'missed'
  rating?: Rating
  offsetMs?: number
  pressBeat?: number
  releaseBeat?: number
  heldRatio?: number
  holding: boolean
}

export interface WrongPress {
  midi: number
  beat: number
  /** The note the player was most likely aiming for. */
  expected?: number
}

export interface BarStats {
  bar: number
  notes: number
  missed: number
  wrong: number
  avgOffsetMs: number | null
}

export interface HandStats {
  total: number
  hit: number
}

export interface PlayResult {
  songId: string
  songTitle: string
  /** The song has finger numbers (imported songs don't). */
  hasFingers: boolean
  mode: PlayMode
  tempoScale: number
  bpm: number
  total: number
  hits: number
  perfect: number
  good: number
  missed: number
  wrongPresses: number
  /** Keys pressed at all, right or wrong. 0 means no notes reached the app (piano not connected?). */
  keysHeard: number
  shortHolds: number
  early: number
  late: number
  avgOffsetMs: number | null
  accuracy: number
  stars: number
  maxStars: number
  perHand: Record<Hand, HandStats>
  perBar: BarStats[]
  missedNotes: Array<{ midi: number; bar: number; hand: Hand }>
  wrongDetails: WrongPress[]
  shortHoldNotes: Array<{ midi: number; bar: number; heldRatio: number }>
}

export interface SessionOptions {
  mode: PlayMode
  tempoScale: number
  metronome: boolean
}

const PERFECT_MS = 110
/**
 * How far off the beat a key can be and still count for its note (rated "good" past PERFECT_MS).
 * Wide enough for a beginner's timing plus the delay of Bluetooth MIDI or the dev relay; a press
 * just outside it used to count twice, as a missed note and a wrong key.
 */
const WINDOW_EARLY_S = 0.4
const WINDOW_LATE_S = 0.45
/**
 * A second press of a key that just scored, this soon, is a bounce of the key (or a doubled
 * MIDI message), not a wrong note: it is ignored.
 */
const BOUNCE_MS = 250
/**
 * A press this soon after the same key was let go is a bounce too. It is ignored before matching,
 * so it can't take the next note of the same pitch (a real repeat takes longer than this).
 */
const BOUNCE_AFTER_RELEASE_MS = 20
/**
 * A press this close to an unplayed note of the same pitch, but too early or late to score, may be
 * an attempt at that note. If the note ends up missed, the miss is the whole penalty; if the note
 * is played after all, the press was a wrong key.
 */
const NEAR_MISS_S = 0.9
/** In wait mode, how much faster the roll runs to catch up after a note is played before it arrives. */
const WAIT_CATCH_UP = 4
/** Only notes at least this long (in beats) have their hold length scored. */
const HOLD_MIN_BEATS = 1.5
const HOLD_OK_RATIO = 0.6
const FLASH_MS = 260

export class PlaySession {
  readonly song: Song
  readonly mode: PlayMode
  readonly tempoScale: number
  readonly metronome: boolean
  readonly secPerBeat: number
  readonly endBeat: number
  readonly leadInBeats: number

  beat: number
  waiting = false
  finished = false
  judgements: NoteJudgement[]
  wrong: WrongPress[] = []
  /** Running counts, for showing the score while playing. */
  hitCount = 0
  keysHeard = 0
  /** Start of the last note played in wait mode: the roll hurries to it if it was played early. */
  private playedTo = -Infinity
  /** The note (by start beat) that wait mode is stopped at, and since when, in performance.now() time. */
  private stoppedAt: { beat: number; since: number } | null = null
  /** midi -> when it last scored a hit, and when that key was let go, for ignoring key bounce. */
  private lastHitAt = new Map<number, number>()
  private lastReleaseAt = new Map<number, number>()
  /** Note index -> an off-beat press that may have been meant for it (see NEAR_MISS_S). */
  private offBeat = new Map<number, WrongPress>()
  /** Short-lived key colors for the keyboard: midi -> kind + expiry (performance.now()). */
  readonly keyFlash = new Map<number, { kind: 'good' | 'wrong'; until: number }>()

  onTick?: (beatIndex: number, accent: boolean) => void
  onFinish?: (result: PlayResult) => void

  private lastNow: number | null = null
  private lastTick: number

  constructor(song: Song, options: SessionOptions) {
    this.song = song
    this.mode = options.mode
    this.tempoScale = options.tempoScale
    this.metronome = options.metronome
    this.secPerBeat = 60 / (song.bpm * options.tempoScale)
    this.endBeat = Math.max(0, ...song.notes.map((n) => n.start + n.dur))
    // Timed modes get a full bar of count-in clicks; wait mode just scrolls in.
    this.leadInBeats = this.mode === 'wait' ? 2 : song.beatsPerBar
    this.beat = -this.leadInBeats
    this.lastTick = Math.floor(this.beat) - 1
    this.judgements = song.notes.map(() => ({ status: 'pending', holding: false }))
  }

  get started(): boolean {
    return this.lastNow !== null
  }

  start(now: number): void {
    this.lastNow = now
    this.paused = false
  }

  paused = false

  /** Freezes the roll (no time passes, keys are ignored) until resume(). */
  pause(): void {
    this.paused = true
  }

  resume(now: number): void {
    if (!this.paused) return
    this.paused = false
    this.lastNow = now
    this.stoppedAt = null
  }

  /** How long (ms) wait mode has been stopped at the current note or chord; 0 when it isn't. */
  stuckMs(now: number): number {
    return this.waiting && this.stoppedAt ? now - this.stoppedAt.since : 0
  }

  /** Index of the first note still waiting to be played, or -1. */
  private firstPendingIndex(): number {
    return this.judgements.findIndex((j) => j.status === 'pending')
  }

  /** Beat position at a given performance.now() time. */
  private beatAt(time: number): number {
    if (this.lastNow === null || this.waiting) return this.beat
    return this.beat + (time - this.lastNow) / 1000 / this.secPerBeat
  }

  private beatsFromSeconds(seconds: number): number {
    return seconds / this.secPerBeat
  }

  update(now: number): void {
    if (this.lastNow === null || this.finished || this.paused) return
    const dt = Math.max(0, Math.min(0.25, (now - this.lastNow) / 1000))
    this.lastNow = now
    const step = dt / this.secPerBeat
    let next = this.beat + step
    if (this.mode === 'wait' && this.beat < this.playedTo) next = Math.min(this.playedTo, this.beat + step * WAIT_CATCH_UP)

    if (this.mode === 'wait') {
      const i = this.firstPendingIndex()
      if (i >= 0 && next >= this.song.notes[i].start) {
        next = this.song.notes[i].start
        this.waiting = true
        // Still the same chord while only some of its keys are down.
        if (!this.stoppedAt || Math.abs(this.stoppedAt.beat - next) > 0.01) this.stoppedAt = { beat: next, since: now }
      } else {
        this.waiting = false
      }
    } else {
      const late = this.beatsFromSeconds(WINDOW_LATE_S)
      this.song.notes.forEach((note, i) => {
        const j = this.judgements[i]
        if (j.status === 'pending' && next > note.start + late) j.status = 'missed'
      })
    }

    // Metronome ticks on every whole beat crossed (count-in included).
    if (!this.waiting) {
      const whole = Math.floor(next)
      while (this.lastTick < whole) {
        this.lastTick += 1
        if (this.metronome && this.lastTick < this.endBeat) {
          const bar = this.song.beatsPerBar
          this.onTick?.(this.lastTick, ((this.lastTick % bar) + bar) % bar === 0)
        }
      }
    }

    this.beat = next

    // Notes still held after their full length count as fully held.
    this.song.notes.forEach((note, i) => {
      const j = this.judgements[i]
      if (j.holding && this.beat >= note.start + note.dur) {
        j.holding = false
        j.heldRatio = 1
        j.releaseBeat = note.start + note.dur
      }
    })

    const done = this.judgements.every((j) => j.status !== 'pending' && !j.holding)
    if (done && this.beat >= this.endBeat + 0.5) {
      this.finished = true
      this.onFinish?.(this.result())
    }
  }

  noteOn(midi: number, time: number): void {
    if (!this.started || this.finished || this.paused) return
    if (time - (this.lastReleaseAt.get(midi) ?? -Infinity) < BOUNCE_AFTER_RELEASE_MS) return
    this.keysHeard += 1
    const eb = this.beatAt(time)
    let best = -1
    let bestDiff = Infinity

    if (this.mode === 'wait') {
      const first = this.firstPendingIndex()
      if (first >= 0) {
        const groupStart = this.song.notes[first].start
        this.song.notes.forEach((note, i) => {
          if (this.judgements[i].status !== 'pending' || note.midi !== midi) return
          // Only the current note/chord can be played, but as early as you like: the music follows you.
          if (Math.abs(note.start - groupStart) > 0.01) return
          const diff = Math.abs(note.start - eb)
          if (diff < bestDiff) {
            best = i
            bestDiff = diff
          }
        })
      }
    } else {
      const early = this.beatsFromSeconds(WINDOW_EARLY_S)
      const late = this.beatsFromSeconds(WINDOW_LATE_S)
      this.song.notes.forEach((note, i) => {
        // A note already marked missed can still be played: its key press may have arrived late
        // (Bluetooth, the relay) after the roll had moved past it.
        if (this.judgements[i].status === 'hit' || note.midi !== midi) return
        const diff = eb - note.start
        if (diff < -early || diff > late) return
        if (Math.abs(diff) < bestDiff) {
          best = i
          bestDiff = Math.abs(diff)
        }
      })
    }

    if (best >= 0) {
      const note = this.song.notes[best]
      this.hitCount += 1
      this.lastHitAt.set(midi, time)
      const earlier = this.offBeat.get(best)
      if (earlier) {
        // The note was played properly, so the off-beat press wasn't it: a wrong key after all.
        this.wrong.push(earlier)
        this.offBeat.delete(best)
      }
      if (this.mode === 'wait') this.playedTo = note.start
      const offsetMs = this.mode === 'wait' ? 0 : (eb - note.start) * this.secPerBeat * 1000
      this.judgements[best] = {
        status: 'hit',
        rating: Math.abs(offsetMs) <= PERFECT_MS ? 'perfect' : 'good',
        offsetMs,
        pressBeat: eb,
        holding: true,
      }
      this.keyFlash.set(midi, { kind: 'good', until: time + FLASH_MS })
    } else if (this.isBounce(midi, time)) {
      // Key bounce: the same key again right after it scored. Not a new note.
    } else {
      const press: WrongPress = { midi, beat: eb, expected: this.expectedNear(eb, midi) }
      const aimedAt = this.mode === 'wait' ? -1 : this.nearMissIndex(midi, eb)
      if (aimedAt >= 0) this.offBeat.set(aimedAt, press)
      else this.wrong.push(press)
      this.keyFlash.set(midi, { kind: 'wrong', until: time + FLASH_MS })
    }
  }

  noteOff(midi: number, time: number): void {
    if (!this.started) return
    this.lastReleaseAt.set(midi, time)
    const eb = this.beatAt(time)
    let latest = -1
    this.song.notes.forEach((note, i) => {
      if (note.midi === midi && this.judgements[i].holding) latest = i
    })
    if (latest < 0) return
    const note = this.song.notes[latest]
    const j = this.judgements[latest]
    j.holding = false
    j.releaseBeat = eb
    j.heldRatio = Math.max(0, Math.min(1, (eb - note.start) / note.dur))
  }

  private isBounce(midi: number, time: number): boolean {
    return time - (this.lastHitAt.get(midi) ?? -Infinity) < BOUNCE_MS
  }

  /** The closest unplayed note of this pitch within NEAR_MISS_S that no other press has claimed, or -1. */
  private nearMissIndex(midi: number, beat: number): number {
    let best = -1
    let bestDiff = this.beatsFromSeconds(NEAR_MISS_S)
    this.song.notes.forEach((note, i) => {
      if (note.midi !== midi || this.judgements[i].status === 'hit' || this.offBeat.has(i)) return
      const diff = Math.abs(note.start - beat)
      if (diff <= bestDiff) {
        best = i
        bestDiff = diff
      }
    })
    return best
  }

  /** The pending note closest in time (preferring the closest pitch) to a wrong press. */
  private expectedNear(beat: number, played: number): number | undefined {
    let pick: number | undefined
    let score = Infinity
    this.song.notes.forEach((note, i) => {
      if (this.judgements[i].status !== 'pending') return
      const s = Math.abs(note.start - beat) * 10 + Math.abs(note.midi - played) * 0.1
      if (s < score && Math.abs(note.start - beat) <= 1) {
        score = s
        pick = note.midi
      }
    })
    return pick
  }

  /** Upcoming notes the player should be about to play (lit on the keyboard as a guide). */
  upcomingMidis(windowBeats = 0.6): Set<number> {
    const set = new Set<number>()
    this.song.notes.forEach((note, i) => {
      if (this.judgements[i].status === 'pending' && note.start - this.beat <= windowBeats && note.start - this.beat >= -0.3) {
        set.add(note.midi)
      }
    })
    return set
  }

  result(): PlayResult {
    const { song, mode } = this
    const timed = mode !== 'wait'
    const bar = (beat: number) => Math.floor(beat / song.beatsPerBar) + 1
    const perHand: Record<Hand, HandStats> = { L: { total: 0, hit: 0 }, R: { total: 0, hit: 0 } }
    const barMap = new Map<number, { notes: number; missed: number; wrong: number; offsets: number[] }>()
    const getBar = (b: number) => {
      let entry = barMap.get(b)
      if (!entry) {
        entry = { notes: 0, missed: 0, wrong: 0, offsets: [] }
        barMap.set(b, entry)
      }
      return entry
    }

    let perfect = 0
    let good = 0
    let missed = 0
    let shortHolds = 0
    let early = 0
    let late = 0
    const offsets: number[] = []
    const missedNotes: PlayResult['missedNotes'] = []
    const shortHoldNotes: PlayResult['shortHoldNotes'] = []

    song.notes.forEach((note, i) => {
      const j = this.judgements[i]
      const b = getBar(bar(note.start))
      b.notes += 1
      perHand[note.hand].total += 1
      if (j.status === 'hit') {
        perHand[note.hand].hit += 1
        if (j.rating === 'perfect') perfect += 1
        else good += 1
        if (timed && j.offsetMs !== undefined) {
          offsets.push(j.offsetMs)
          b.offsets.push(j.offsetMs)
          if (j.offsetMs < -PERFECT_MS) early += 1
          if (j.offsetMs > PERFECT_MS) late += 1
        }
        const ratio = j.heldRatio ?? 1
        if (timed && note.dur >= HOLD_MIN_BEATS && ratio < HOLD_OK_RATIO) {
          shortHolds += 1
          shortHoldNotes.push({ midi: note.midi, bar: bar(note.start), heldRatio: ratio })
        }
      } else {
        missed += 1
        b.missed += 1
        missedNotes.push({ midi: note.midi, bar: bar(note.start), hand: note.hand })
      }
    })
    this.wrong.forEach((w) => {
      getBar(bar(Math.max(0, w.beat))).wrong += 1
    })

    const total = song.notes.length
    const noteScore = timed ? perfect + good * 0.85 : perfect + good
    const raw = total === 0 ? 0 : (noteScore - shortHolds * 0.25 - this.wrong.length * 0.5) / total
    const accuracy = Math.round(Math.max(0, Math.min(1, raw)) * 100)
    const maxStars = mode === 'perform' || (mode === 'practice' && this.tempoScale >= 0.999) ? 3 : 2
    const earned = accuracy >= 90 ? 3 : accuracy >= 75 ? 2 : accuracy >= 50 ? 1 : 0
    const avg = offsets.length ? offsets.reduce((a, b) => a + b, 0) / offsets.length : null

    return {
      songId: song.id,
      songTitle: song.title,
      hasFingers: song.notes.some((n) => n.finger),
      mode,
      tempoScale: this.tempoScale,
      bpm: Math.round(song.bpm * this.tempoScale),
      total,
      hits: perfect + good,
      perfect,
      good,
      missed,
      wrongPresses: this.wrong.length,
      keysHeard: this.keysHeard,
      shortHolds,
      early,
      late,
      avgOffsetMs: avg === null ? null : Math.round(avg),
      accuracy,
      stars: Math.min(earned, maxStars),
      maxStars,
      perHand,
      perBar: [...barMap.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([b, s]) => ({
          bar: b,
          notes: s.notes,
          missed: s.missed,
          wrong: s.wrong,
          avgOffsetMs: s.offsets.length ? Math.round(s.offsets.reduce((x, y) => x + y, 0) / s.offsets.length) : null,
        })),
      missedNotes,
      wrongDetails: this.wrong.slice(0, 40),
      shortHoldNotes,
    }
  }
}

/** Stars for the key-finding and finger games, from first-try accuracy. */
export function gameStars(firstTryCorrect: number, rounds: number): number {
  const ratio = rounds === 0 ? 0 : firstTryCorrect / rounds
  return ratio >= 0.9 ? 3 : ratio >= 0.7 ? 2 : 1
}
