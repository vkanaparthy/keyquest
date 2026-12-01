/** MIDI note helpers. MIDI 60 = Middle C (C4); an 88-key piano spans 21 (A0) to 108 (C8). */

export const PIANO_LOW = 21
export const PIANO_HIGH = 108
export const MIDDLE_C = 60

const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const
const ASCII_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const
const BLACK = new Set([1, 3, 6, 8, 10])

export function pitchClass(midi: number): number {
  return ((midi % 12) + 12) % 12
}

export function isBlackKey(midi: number): boolean {
  return BLACK.has(pitchClass(midi))
}

export function octaveOf(midi: number): number {
  return Math.floor(midi / 12) - 1
}

/** "C", "F♯" … (no octave). */
export function letterName(midi: number): string {
  return SHARP_NAMES[pitchClass(midi)]
}

/** "C4", "F♯3" … */
export function noteName(midi: number): string {
  return `${letterName(midi)}${octaveOf(midi)}`
}

/** ASCII form used in prompts to the AI model: "C4", "F#3". */
export function asciiNoteName(midi: number): string {
  return `${ASCII_NAMES[pitchClass(midi)]}${octaveOf(midi)}`
}

const LETTER_TO_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/** Parses "C4", "c#3", "Eb5", "F♯4", "B♭2". Returns null when the text is not a note. */
export function parseNote(text: string): number | null {
  const match = /^\s*([A-Ga-g])\s*([#♯b♭]?)\s*(-?\d)\s*$/.exec(text)
  if (!match) return null
  const [, letter, accidental, octave] = match
  let pc = LETTER_TO_PC[letter.toUpperCase()]
  if (accidental === '#' || accidental === '♯') pc += 1
  if (accidental === 'b' || accidental === '♭') pc -= 1
  const midi = (Number(octave) + 1) * 12 + pc
  return midi >= 0 && midi <= 127 ? midi : null
}

/** Rounds a range outwards so it starts on a C and ends on a B (whole octaves look tidy). */
export function snapRangeToOctaves(low: number, high: number): [number, number] {
  const lo = Math.max(PIANO_LOW, low - pitchClass(low))
  const hi = Math.min(PIANO_HIGH, high + (11 - pitchClass(high)))
  return [lo, hi]
}

/**
 * Range for displaying `notes`: at least `minOctaves` octaves, centred on the music,
 * starting and ending on white keys.
 */
export function displayRange(notes: number[], minOctaves = 2): [number, number] {
  if (notes.length === 0) return [48, 72]
  const min = Math.min(...notes)
  const max = Math.max(...notes)
  const span = Math.max(minOctaves * 12, max - min + 6)
  let lo = Math.round((min + max) / 2 - span / 2)
  let hi = lo + span
  if (isBlackKey(lo)) lo -= 1
  if (isBlackKey(hi)) hi += 1
  lo = Math.max(PIANO_LOW, Math.min(lo, min - 2))
  hi = Math.min(PIANO_HIGH, Math.max(hi, max + 2))
  if (isBlackKey(lo)) lo -= 1
  if (isBlackKey(hi)) hi += 1
  return [lo, hi]
}

const TRIADS: Array<{ intervals: number[]; suffix: string }> = [
  { intervals: [0, 4, 7], suffix: '' },
  { intervals: [0, 3, 7], suffix: 'm' },
  { intervals: [0, 3, 6], suffix: 'dim' },
  { intervals: [0, 4, 8], suffix: 'aug' },
  { intervals: [0, 5, 7], suffix: 'sus4' },
  { intervals: [0, 2, 7], suffix: 'sus2' },
  { intervals: [0, 4, 7, 10], suffix: '7' },
  { intervals: [0, 4, 7, 11], suffix: 'maj7' },
  { intervals: [0, 3, 7, 10], suffix: 'm7' },
]

/** Names a chord from held notes ("C", "Am", "G7"), or null. Used in Free Play. */
export function chordName(midis: number[]): string | null {
  const pcs = [...new Set(midis.map(pitchClass))].sort((a, b) => a - b)
  if (pcs.length < 3) return null
  for (const root of pcs) {
    const rel = pcs.map((pc) => (pc - root + 12) % 12).sort((a, b) => a - b)
    for (const triad of TRIADS) {
      if (triad.intervals.length === rel.length && triad.intervals.every((v, i) => v === rel[i])) {
        return `${SHARP_NAMES[root]}${triad.suffix}`
      }
    }
  }
  return null
}
