import type { KeySignature } from './types'

/** Every major key signature, with its number of sharps (positive) or flats (negative). */
export const KEY_SIGNATURES: Array<{ key: KeySignature; sharps: number }> = [
  { key: 'C', sharps: 0 },
  { key: 'G', sharps: 1 },
  { key: 'F', sharps: -1 },
  { key: 'D', sharps: 2 },
  { key: 'Bb', sharps: -2 },
  { key: 'A', sharps: 3 },
  { key: 'Eb', sharps: -3 },
  { key: 'E', sharps: 4 },
  { key: 'Ab', sharps: -4 },
  { key: 'B', sharps: 5 },
  { key: 'Db', sharps: -5 },
  { key: 'F#', sharps: 6 },
  { key: 'Gb', sharps: -6 },
  { key: 'C#', sharps: 7 },
  { key: 'Cb', sharps: -7 },
]

const SHARP_ORDER = ['f', 'c', 'g', 'd', 'a', 'e', 'b']
const NATURAL: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }

export function sharpsIn(key: KeySignature): number {
  return KEY_SIGNATURES.find((k) => k.key === key)?.sharps ?? 0
}

export function keyFromSharps(sharps: number): KeySignature {
  return KEY_SIGNATURES.find((k) => k.sharps === sharps)?.key ?? 'C'
}

/** The key's scale: pitch class (0 = C) -> note name ("f#", "bb", "c"). */
export function scaleSpelling(key: KeySignature): Map<number, string> {
  const sharps = sharpsIn(key)
  const altered = sharps >= 0 ? SHARP_ORDER.slice(0, sharps) : SHARP_ORDER.slice(7 + sharps)
  return new Map(
    Object.entries(NATURAL).map(([letter, pc]) => {
      if (!altered.includes(letter)) return [pc, letter]
      return sharps > 0 ? [(pc + 1) % 12, `${letter}#`] : [(pc + 11) % 12, `${letter}b`]
    }),
  )
}

export function inKeyPitchClasses(key: KeySignature): Set<number> {
  return new Set(scaleSpelling(key).keys())
}
