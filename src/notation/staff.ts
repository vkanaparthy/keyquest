/**
 * Grand staff renderer (treble + bass) for KeyQuest, drawn with VexFlow into a 2D canvas.
 *
 * The same canvas is shown on the 2D page and used as a texture on a floating panel in mixed
 * reality. It shows one line of bars at a time (the line that holds the playhead), turning the
 * page when the music reaches the next line. Drawing happens only when something visible
 * changes (the line, or a note's colour). The playhead is not drawn into the canvas: callers
 * get its x position from cursorX() and draw it on top (a DOM element in 2D, a mesh in MR),
 * so the texture doesn't have to be re-uploaded every frame on the headset.
 *
 * Right-hand notes go on the treble staff, left-hand notes on the bass staff.
 */

import {
  Annotation,
  AnnotationVerticalJustify,
  Accidental,
  Beam,
  CanvasContext,
  Dot,
  Formatter,
  Stave,
  StaveConnector,
  StaveNote,
  Voice,
} from 'vexflow/bravura'
import type { Hand, Song, SongNote } from '../music/types'

export type KeySignature = 'C' | 'G' | 'F'

/** How a note is coloured: by result, or as "play this next" in its hand's colour. */
export type NoteMark = 'pending' | 'next' | 'hit' | 'missed'

export interface StaffOptions {
  /** Canvas size in pixels. */
  width: number
  height: number
  barsPerLine?: number
  /** Show finger numbers above (right hand) and below (left hand) the notes. */
  fingers?: boolean
  /** Background; null for transparent. */
  paper?: string | null
}

const INK = '#1b1a22'
const HIT = '#1f9d63'
const MISSED = '#c4392f'
const HAND_INK: Record<Hand, string> = { R: '#e0761a', L: '#1f7fd6' }

/** Logical layout units (VexFlow's own); the canvas is scaled to fit. */
const LOGICAL_HEIGHT = 275
const TREBLE_Y = 40
const BASS_Y = 135
const MARGIN_X = 14

const DURATION_CODES: Array<[number, string, boolean]> = [
  // beats, VexFlow code, dotted
  [4, 'w', false],
  [3, 'h', true],
  [2, 'h', false],
  [1.5, 'q', true],
  [1, 'q', false],
  [0.75, '8', true],
  [0.5, '8', false],
  [0.25, '16', false],
]

/** Largest written value that fits in `beats`. */
function fitDuration(beats: number): [number, string, boolean] {
  for (const d of DURATION_CODES) if (d[0] <= beats + 1e-6) return d
  return DURATION_CODES[DURATION_CODES.length - 1]
}

const SHARP_SPELLING = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b']
const FLAT_SPELLING = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b']
const KEY_ACCIDENTALS: Record<KeySignature, Record<string, string>> = { C: {}, G: { f: '#' }, F: { b: 'b' } }

/** VexFlow key ("f#/4") and the accidental to print, if the key signature doesn't cover it. */
function spell(midi: number, key: KeySignature): { vfKey: string; accidental: string | null } {
  const names = key === 'F' ? FLAT_SPELLING : SHARP_SPELLING
  const name = names[((midi % 12) + 12) % 12]
  const octave = Math.floor(midi / 12) - 1
  const letter = name[0]
  const acc = name.slice(1)
  const inKey = KEY_ACCIDENTALS[key][letter] ?? ''
  return { vfKey: `${name}/${octave}`, accidental: acc === inKey ? null : acc || 'n' }
}

interface Group {
  start: number
  dur: number
  notes: Array<{ note: SongNote; index: number }>
}

export class GrandStaff {
  readonly canvas: HTMLCanvasElement
  private readonly ctx2d: CanvasRenderingContext2D
  private readonly opts: Required<StaffOptions>
  private song: Song | null = null
  private key: KeySignature = 'C'
  private totalBars = 1
  private signature = ''
  /** Playhead anchor points for the drawn line: [beat, x in canvas px], sorted by beat. */
  private points: Array<[number, number]> = []
  private scale = 1

  constructor(options: StaffOptions) {
    this.opts = { barsPerLine: 4, fingers: true, paper: '#fbfaf6', ...options }
    this.canvas = document.createElement('canvas')
    this.canvas.width = this.opts.width
    this.canvas.height = this.opts.height
    const ctx = this.canvas.getContext('2d')
    if (!ctx) throw new Error('2D canvas is not available')
    this.ctx2d = ctx
    this.scale = this.opts.height / LOGICAL_HEIGHT
  }

  setSong(song: Song, key: KeySignature = song.key ?? 'C'): void {
    this.song = song
    this.key = key
    const end = Math.max(song.beatsPerBar, ...song.notes.map((n) => n.start + n.dur))
    this.totalBars = Math.max(1, Math.ceil(end / song.beatsPerBar - 1e-6))
    this.signature = ''
  }

  setFingers(show: boolean): void {
    if (this.opts.fingers === show) return
    this.opts.fingers = show
    this.signature = ''
  }

  /** The line (0-based) that holds `beat`. */
  lineFor(beat: number): number {
    if (!this.song) return 0
    const bar = Math.min(this.totalBars - 1, Math.max(0, Math.floor(beat / this.song.beatsPerBar)))
    return Math.floor(bar / this.opts.barsPerLine)
  }

  /**
   * Redraws if the visible line or any visible note's mark changed. Returns true when it drew,
   * so callers know to refresh a texture.
   */
  update(beat: number, marks: NoteMark[]): boolean {
    if (!this.song) return false
    const line = this.lineFor(beat)
    const { firstBar, lastBar } = this.lineBars(line)
    const bpb = this.song.beatsPerBar
    const visible = this.song.notes
      .map((n, i) => (n.start >= firstBar * bpb && n.start < (lastBar + 1) * bpb ? marks[i] ?? 'pending' : ''))
      .join('')
    const signature = `${line}|${this.opts.fingers}|${visible}`
    if (signature === this.signature) return false
    this.signature = signature
    this.draw(line, marks)
    return true
  }

  /** Playhead x in canvas pixels for `beat`, or null if the beat isn't on the drawn line. */
  cursorX(beat: number): number | null {
    const pts = this.points
    if (pts.length < 2 || beat < pts[0][0] - 1 || beat > pts[pts.length - 1][0]) return null
    if (beat <= pts[0][0]) return pts[0][1]
    for (let i = 1; i < pts.length; i++) {
      if (beat <= pts[i][0]) {
        const [b0, x0] = pts[i - 1]
        const [b1, x1] = pts[i]
        return b1 === b0 ? x1 : x0 + ((beat - b0) / (b1 - b0)) * (x1 - x0)
      }
    }
    return pts[pts.length - 1][1]
  }

  /** Vertical extent of the staves in canvas pixels (for sizing a playhead). */
  get staffTopY(): number {
    return (TREBLE_Y + 5) * this.scale
  }

  get staffBottomY(): number {
    return (BASS_Y + 75) * this.scale
  }

  private lineBars(line: number): { firstBar: number; lastBar: number } {
    const firstBar = line * this.opts.barsPerLine
    return { firstBar, lastBar: Math.min(this.totalBars - 1, firstBar + this.opts.barsPerLine - 1) }
  }

  private draw(line: number, marks: NoteMark[]): void {
    const song = this.song!
    const c = this.ctx2d
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, this.canvas.width, this.canvas.height)
    if (this.opts.paper) {
      c.fillStyle = this.opts.paper
      const r = 18
      c.beginPath()
      c.roundRect(0, 0, this.canvas.width, this.canvas.height, r)
      c.fill()
    }
    const ctx = new CanvasContext(c)
    ctx.scale(this.scale, this.scale)
    ctx.setFillStyle(INK)
    ctx.setStrokeStyle(INK)

    const logicalWidth = this.canvas.width / this.scale
    const { firstBar, lastBar } = this.lineBars(line)
    const bars = this.opts.barsPerLine
    const firstExtra = line === 0 ? (this.key === 'C' ? 78 : 92) : 40
    const barWidth = (logicalWidth - 2 * MARGIN_X - firstExtra) / bars
    const bpb = song.beatsPerBar
    this.points = []

    let x = MARGIN_X
    for (let bar = firstBar; bar <= lastBar; bar++) {
      const first = bar === firstBar
      const width = barWidth + (first ? firstExtra : 0)
      const treble = new Stave(x, TREBLE_Y, width)
      const bass = new Stave(x, BASS_Y, width)
      if (first) {
        treble.addClef('treble').addKeySignature(this.key)
        bass.addClef('bass').addKeySignature(this.key)
        if (line === 0) {
          treble.addTimeSignature(`${bpb}/4`)
          bass.addTimeSignature(`${bpb}/4`)
        }
      }
      if (bar === this.totalBars - 1) {
        treble.setEndBarType(3) // final double bar (BarlineType.END)
        bass.setEndBarType(3)
      }
      treble.setContext(ctx).draw()
      bass.setContext(ctx).draw()
      if (first) {
        new StaveConnector(treble, bass).setType('brace').setContext(ctx).draw()
        new StaveConnector(treble, bass).setType('singleLeft').setContext(ctx).draw()
      }
      new StaveConnector(treble, bass).setType('singleRight').setContext(ctx).draw()

      const barStart = bar * bpb
      const tv = this.voiceFor('R', 'treble', barStart, bpb, marks)
      const bv = this.voiceFor('L', 'bass', barStart, bpb, marks)
      const noteArea = treble.getNoteEndX() - treble.getNoteStartX() - 12
      new Formatter().joinVoices([tv.voice]).joinVoices([bv.voice]).format([tv.voice, bv.voice], noteArea)
      tv.voice.draw(ctx, treble)
      bv.voice.draw(ctx, bass)
      for (const beam of [...tv.beams, ...bv.beams]) beam.setContext(ctx).draw()

      // Playhead anchors: bar start, every note/rest onset, bar end.
      const startX = treble.getNoteStartX()
      this.points.push([barStart, startX * this.scale])
      for (const v of [tv, bv]) {
        for (const { beat, note } of v.onsets) {
          this.points.push([beat, (note.getAbsoluteX() + note.getGlyphWidth() / 2) * this.scale])
        }
      }
      this.points.push([barStart + bpb, (treble.getX() + treble.getWidth() - 4) * this.scale])
      x += width
    }
    // Keep the curve monotonic: for equal beats keep the right-most x, then sort.
    const byBeat = new Map<number, number>()
    for (const [b, px] of this.points) byBeat.set(b, Math.max(byBeat.get(b) ?? -Infinity, px))
    this.points = [...byBeat.entries()].sort((a, b) => a[0] - b[0])
    for (let i = 1; i < this.points.length; i++) {
      if (this.points[i][1] < this.points[i - 1][1]) this.points[i][1] = this.points[i - 1][1]
    }
  }

  /** Builds one staff's voice for one bar, filling gaps with rests. */
  private voiceFor(
    hand: Hand,
    clef: 'treble' | 'bass',
    barStart: number,
    bpb: number,
    marks: NoteMark[],
  ): { voice: Voice; beams: Beam[]; onsets: Array<{ beat: number; note: StaveNote }> } {
    const song = this.song!
    const barEnd = barStart + bpb
    // Group this hand's notes in the bar by start time (chords).
    const groups: Group[] = []
    song.notes.forEach((note, index) => {
      if (note.hand !== hand || note.start < barStart - 1e-6 || note.start >= barEnd - 1e-6) return
      const g = groups.find((x) => Math.abs(x.start - note.start) < 1e-6)
      if (g) {
        g.notes.push({ note, index })
        g.dur = Math.min(g.dur, note.dur)
      } else groups.push({ start: note.start, dur: note.dur, notes: [{ note, index }] })
    })
    groups.sort((a, b) => a.start - b.start)

    const restKey = clef === 'treble' ? 'b/4' : 'd/3'
    const tickables: StaveNote[] = []
    const onsets: Array<{ beat: number; note: StaveNote }> = []
    const addRests = (from: number, to: number) => {
      let t = from
      if (to - from >= bpb - 1e-6 && Math.abs(from - barStart) < 1e-6) {
        // A whole bar's rest hangs from the 4th line, centred in the bar. It's not a playhead
        // anchor: the playhead moves evenly through an empty bar.
        const rest = new StaveNote({ keys: [clef === 'treble' ? 'd/5' : 'f/3'], duration: 'wr', clef, alignCenter: true })
        tickables.push(rest)
        return
      }
      while (to - t > 1e-6) {
        const [beats, code, dotted] = fitDuration(to - t)
        const rest = new StaveNote({ keys: [restKey], duration: `${code}r`, clef })
        if (dotted) Dot.buildAndAttach([rest], { all: true })
        tickables.push(rest)
        onsets.push({ beat: t, note: rest })
        t += beats
      }
    }

    let t = barStart
    for (const g of groups) {
      if (g.start > t + 1e-6) addRests(t, g.start)
      const [beats, code, dotted] = fitDuration(Math.min(g.dur, barEnd - g.start))
      const sorted = [...g.notes].sort((a, b) => a.note.midi - b.note.midi)
      const spelled = sorted.map((n) => spell(n.note.midi, this.key))
      const staveNote = new StaveNote({ keys: spelled.map((s) => s.vfKey), duration: code, clef, autoStem: true })
      spelled.forEach((s, i) => {
        if (s.accidental) staveNote.addModifier(new Accidental(s.accidental), i)
      })
      if (dotted) Dot.buildAndAttach([staveNote], { all: true })
      if (this.opts.fingers) {
        const fingers = sorted.map((n) => n.note.finger).filter((f): f is number => typeof f === 'number')
        if (fingers.length) {
          const text = (hand === 'R' ? [...fingers].reverse() : fingers).join('\n')
          const annotation = new Annotation(text).setVerticalJustification(
            hand === 'R' ? AnnotationVerticalJustify.TOP : AnnotationVerticalJustify.BOTTOM,
          )
          annotation.setFont('Academico', 13, 'bold')
          staveNote.addModifier(annotation, 0)
        }
      }
      // Colour: worst result in the chord wins (missed > next > hit > pending).
      const groupMarks = sorted.map((n) => marks[n.index] ?? 'pending')
      const colour = groupMarks.includes('missed')
        ? MISSED
        : groupMarks.includes('next')
          ? HAND_INK[hand]
          : groupMarks.every((m) => m === 'hit')
            ? HIT
            : INK
      staveNote.setStyle({ fillStyle: colour, strokeStyle: colour })
      staveNote.setLedgerLineStyle({ fillStyle: INK, strokeStyle: INK })
      tickables.push(staveNote)
      onsets.push({ beat: g.start, note: staveNote })
      t = g.start + beats
    }
    if (t < barEnd - 1e-6) addRests(t, barEnd)

    const voice = new Voice({ numBeats: bpb, beatValue: 4 }).setMode(Voice.Mode.SOFT)
    voice.addTickables(tickables)
    const beams = Beam.generateBeams(tickables.filter((n) => !n.isRest()))
    return { voice, beams, onsets }
  }
}

/** Resolves once the music font is ready (it ships inside the bundle, so this is quick). */
export async function staffFontsReady(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return
  await Promise.allSettled([document.fonts.load('30px Bravura'), document.fonts.load('bold 13px Academico')])
}
