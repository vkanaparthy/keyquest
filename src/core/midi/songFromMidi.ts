import { KEY_SIGNATURES, inKeyPitchClasses, keyFromSharps } from '../../music/keys'
import { PIANO_HIGH, PIANO_LOW, pitchClass } from '../../music/theory'
import type { Hand, KeySignature, Song, SongNote } from '../../music/types'
import { MidiFileError, type MidiFile, type MidiNote, type MidiPart } from './midiFile'

/**
 * Turns a MIDI file into a KeyQuest song: picks which part each hand plays, splits a part that
 * holds both hands, and tidies the timing onto a sixteenth-note grid so the staff is readable.
 */

/** What to do with a part: one hand, both hands (split automatically), or leave it out. */
export type PartRole = 'R' | 'L' | 'both' | 'skip'

/** Smallest written value, in beats (a sixteenth). */
const GRID = 0.25
/** Long songs are cut here (at a bar line) to keep the headset smooth. */
export const MAX_NOTES = 4000

const average = (notes: MidiNote[]) => notes.reduce((sum, n) => sum + n.midi, 0) / Math.max(1, notes.length)
const snap = (beats: number) => Math.round(beats / GRID) * GRID

/** Which hand(s) a lone part is for. */
function roleOfSinglePart(part: MidiPart): PartRole {
  const low = Math.min(...part.notes.map((n) => n.midi))
  const high = Math.max(...part.notes.map((n) => n.midi))
  if (low >= 55) return 'R'
  if (high <= 60) return 'L'
  return 'both'
}

/** A sensible starting choice for every part; the player can change it before importing. */
export function suggestRoles(file: MidiFile): Record<string, PartRole> {
  const playable = file.parts.filter((p) => !p.drums)
  const roles: Record<string, PartRole> = Object.fromEntries(file.parts.map((p) => [p.id, 'skip' as PartRole]))
  const isPiano = (p: MidiPart) => p.program < 8

  // Named hands ("Right hand", "RH", "Treble"…) win.
  const words = (p: MidiPart) => p.name.toLowerCase().replace(/[^a-z]+/g, ' ')
  const rights = playable.filter((p) => isPiano(p) && /\b(right|r ?h|treble|upper)\b/.test(words(p)))
  const lefts = playable.filter((p) => isPiano(p) && /\b(left|l ?h|bass|lower)\b/.test(words(p)) && !rights.includes(p))
  if (rights.length && lefts.length) {
    rights.forEach((p) => (roles[p.id] = 'R'))
    lefts.forEach((p) => (roles[p.id] = 'L'))
    return roles
  }

  const pianos = playable.filter(isPiano)
  const candidates = pianos.length ? pianos : playable
  if (candidates.length === 2) {
    const [a, b] = candidates
    const aHigher = average(a.notes) >= average(b.notes)
    roles[a.id] = aHigher ? 'R' : 'L'
    roles[b.id] = aHigher ? 'L' : 'R'
    return roles
  }
  const main = [...candidates].sort((a, b) => b.notes.length - a.notes.length)[0]
  if (main) roles[main.id] = roleOfSinglePart(main)
  return roles
}

interface Placed {
  midi: number
  start: number
  end: number
  hand: Hand
}

/**
 * Splits one part between the hands, moment by moment: each chord is cut where both hands stay
 * closest to where they just were, within reach, and roughly on their own side of middle C.
 */
function splitHands(notes: Placed[]): void {
  let left = 48
  let right = 67
  for (let i = 0; i < notes.length; ) {
    let j = i
    while (j < notes.length && notes[j].start === notes[i].start) j++
    const chord = notes.slice(i, j).sort((a, b) => a.midi - b.midi)
    let bestCut = 0
    let bestCost = Infinity
    for (let cut = 0; cut <= chord.length; cut++) {
      const cost = handCost(chord.slice(0, cut), left, 'L') + handCost(chord.slice(cut), right, 'R')
      if (cost < bestCost) {
        bestCost = cost
        bestCut = cut
      }
    }
    chord.forEach((n, k) => (n.hand = k < bestCut ? 'L' : 'R'))
    const centre = (group: Placed[]) => (group[0].midi + group[group.length - 1].midi) / 2
    if (bestCut > 0) left = left * 0.5 + centre(chord.slice(0, bestCut)) * 0.5
    if (bestCut < chord.length) right = right * 0.5 + centre(chord.slice(bestCut)) * 0.5
    i = j
  }
}

function handCost(group: Placed[], centre: number, hand: Hand): number {
  if (!group.length) return 0
  const low = group[0].midi
  const high = group[group.length - 1].midi
  const wrongSide = hand === 'L' ? Math.max(0, high - 60) : Math.max(0, 60 - low)
  return Math.abs((low + high) / 2 - centre) + Math.max(0, high - low - 12) * 6 + Math.max(0, group.length - 5) * 20 + wrongSide * 0.6
}

/** The key signature with the fewest accidentals, preferring fewer sharps/flats on a tie. */
function guessKey(notes: Placed[]): KeySignature {
  const counts = new Array<number>(12).fill(0)
  notes.forEach((n) => counts[pitchClass(n.midi)]++)
  let best: KeySignature = 'C'
  let bestScore = Infinity
  for (const { key, sharps } of KEY_SIGNATURES) {
    const inKey = inKeyPitchClasses(key)
    const outside = counts.reduce((sum, c, pc) => sum + (inKey.has(pc) ? 0 : c), 0)
    const score = outside + Math.abs(sharps) * 0.01 * Math.max(1, notes.length / 20)
    if (score < bestScore) {
      bestScore = score
      best = key
    }
  }
  return best
}

/** The tempo that covers the most music. */
function mainTempo(file: MidiFile, endBeat: number): { bpm: number; changes: boolean } {
  const tempos = file.tempos.length ? file.tempos : [{ beat: 0, bpm: 120 }]
  const time = new Map<number, number>()
  tempos.forEach((t, i) => {
    const bpm = Math.round(t.bpm)
    const until = tempos[i + 1]?.beat ?? Math.max(endBeat, t.beat)
    time.set(bpm, (time.get(bpm) ?? 0) + Math.max(0, until - t.beat))
  })
  const bpm = [...time.entries()].sort((a, b) => b[1] - a[1])[0][0]
  const used = [...time.entries()].filter(([, beats]) => beats > 0).map(([b]) => b)
  return { bpm: Math.max(20, Math.min(300, bpm)), changes: used.length > 1 && Math.max(...used) > Math.min(...used) * 1.15 }
}

export interface ConvertedSong {
  song: Omit<Song, 'id' | 'title'>
  bars: number
  perHand: Record<Hand, number>
  /** Things the player should know, in plain words. */
  notices: string[]
}

export function songFromMidi(file: MidiFile, roles: Record<string, PartRole>): ConvertedSong {
  const notices: string[] = []
  const chosen = file.parts.filter((p) => (roles[p.id] ?? 'skip') !== 'skip')
  const source = chosen.flatMap((p) => p.notes)
  if (!source.length) throw new MidiFileError('Choose at least one part to play.')

  /* Timing: how well the file fits the grid, then snap to it. */
  const offGrid = (beat: number, grid: number) => Math.abs(beat - Math.round(beat / grid) * grid)
  let triplets = 0
  let loose = 0
  for (const n of source) {
    if (offGrid(n.start, GRID) <= 0.045) continue
    if (offGrid(n.start, 1 / 3) <= 0.03) triplets++
    else loose++
  }
  if (loose > source.length * 0.25) {
    notices.push('This looks like a live recording: its notes don’t line up with the beat. The sheet music may look wrong. A file exported from notation software works best.')
  } else if (triplets > source.length * 0.03) {
    notices.push('This song uses triplets. KeyQuest rounds them to the nearest sixteenth note, so some rhythms will feel slightly uneven.')
  }

  const place = (n: MidiNote, hand: Hand): Placed => {
    const start = snap(n.start)
    return { midi: n.midi, start, end: start + Math.max(GRID, snap(n.dur)), hand }
  }
  const byTime = (a: Placed, b: Placed) => a.start - b.start || a.midi - b.midi
  const both = chosen.filter((p) => roles[p.id] === 'both').flatMap((p) => p.notes.map((n) => place(n, 'R'))).sort(byTime)
  splitHands(both)
  const all = [
    ...both,
    ...chosen.filter((p) => roles[p.id] === 'R').flatMap((p) => p.notes.map((n) => place(n, 'R'))),
    ...chosen.filter((p) => roles[p.id] === 'L').flatMap((p) => p.notes.map((n) => place(n, 'L'))),
  ].sort(byTime)
  let placed = all.filter((n) => n.midi >= PIANO_LOW && n.midi <= PIANO_HIGH)
  if (!placed.length) throw new MidiFileError('None of these notes are on an 88-key piano.')
  if (placed.length < all.length) notices.push('Some notes are outside the piano’s range and were left out.')

  /* One key can't be pressed twice at once: merge doubles, and end a note when its key is played again. */
  const lastByKey = new Map<number, Placed>()
  placed = placed.filter((n) => {
    const last = lastByKey.get(n.midi)
    if (last && last.start === n.start) {
      last.end = Math.max(last.end, n.end)
      return false
    }
    if (last && last.end > n.start) last.end = n.start
    lastByKey.set(n.midi, n)
    return true
  })

  /* Bars. */
  const firstBeat = placed[0].start
  const signature = [...file.timeSignatures].reverse().find((t) => t.beat <= firstBeat + 1e-6) ?? file.timeSignatures[0] ?? { beat: 0, num: 4, den: 4 }
  let beatsPerBar = (signature.num * 4) / signature.den
  // The staff counts in quarter notes, so odd eighth metres (3/8, 7/8) are written two bars at a time.
  while (!Number.isInteger(beatsPerBar)) beatsPerBar *= 2
  if (beatsPerBar !== signature.num || signature.den !== 4) notices.push(`The time signature is ${signature.num}/${signature.den}; it’s shown as ${beatsPerBar}/4.`)
  const lastBeat = Math.max(...placed.map((n) => n.start))
  if (file.timeSignatures.some((t) => t.beat > firstBeat && t.beat <= lastBeat && (t.num !== signature.num || t.den !== signature.den))) {
    notices.push('The time signature changes during the song. KeyQuest keeps the first one, so later bar lines may be off.')
  }

  // Drop empty bars at the start, keeping the notes' place in the bar.
  const origin = signature.beat <= firstBeat ? signature.beat : 0
  const shift = origin + Math.floor((firstBeat - origin) / beatsPerBar) * beatsPerBar
  placed.forEach((n) => {
    n.start -= shift
    n.end -= shift
  })

  /* Notes are often stored a little short; close small gaps so they're written at full length. */
  for (const hand of ['R', 'L'] as Hand[]) {
    const mine = placed.filter((n) => n.hand === hand)
    const onsets = [...new Set(mine.map((n) => n.start))]
    let k = 0
    for (const n of mine) {
      while (k < onsets.length && onsets[k] <= n.start) k++
      // What the note should reach: the next onset after it ends, or the bar line if it's the last.
      let m = k
      while (m < onsets.length && onsets[m] < n.end) m++
      const target = onsets[m] ?? Math.ceil(n.end / beatsPerBar) * beatsPerBar
      const gap = target - n.end
      const length = n.end - n.start
      if (gap > 0 && length >= 2 * GRID && gap <= Math.max(GRID, length * 0.15)) n.end = target
    }
  }

  if (placed.length > MAX_NOTES) {
    const cut = Math.max(beatsPerBar, Math.floor(placed[MAX_NOTES].start / beatsPerBar) * beatsPerBar)
    placed = placed.filter((n) => n.start < cut).slice(0, MAX_NOTES)
    placed.forEach((n) => (n.end = Math.min(n.end, cut)))
    notices.push(`This is a very long song, so only the first ${cut / beatsPerBar} bars were kept.`)
  }

  const tempo = mainTempo(file, lastBeat)
  if (tempo.changes) notices.push(`The tempo changes during the song. KeyQuest uses one steady tempo, ${tempo.bpm} BPM.`)

  const notes: SongNote[] = placed.map((n) => ({ midi: n.midi, start: n.start, dur: n.end - n.start, hand: n.hand }))
  const end = Math.max(...placed.map((n) => n.end))
  return {
    song: {
      bpm: tempo.bpm,
      beatsPerBar,
      notes,
      // Many programs write "C major" when no key was set, so only trust a key with sharps or flats.
      key: file.keySharps ? keyFromSharps(file.keySharps) : guessKey(placed),
    },
    bars: Math.ceil(end / beatsPerBar),
    perHand: { R: notes.filter((n) => n.hand === 'R').length, L: notes.filter((n) => n.hand === 'L').length },
    notices,
  }
}
