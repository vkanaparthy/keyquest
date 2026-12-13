/**
 * Small seeded random number generator (mulberry32). The same seed always gives the same
 * sequence, so a generated drill can be rebuilt from its seed (for review, sharing, or tests).
 */
export type Rng = () => number

export function makeRng(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A fresh seed for a new drill. */
export function newSeed(): number {
  return Math.floor(Math.random() * 2 ** 31)
}

export function pick<T>(rng: Rng, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]
}

/** Picks one item with probability proportional to its weight. */
export function pickWeighted<T>(rng: Rng, items: ReadonlyArray<{ item: T; weight: number }>): T {
  const total = items.reduce((sum, x) => sum + Math.max(0, x.weight), 0)
  let r = rng() * total
  for (const x of items) {
    r -= Math.max(0, x.weight)
    if (r <= 0) return x.item
  }
  return items[items.length - 1].item
}
