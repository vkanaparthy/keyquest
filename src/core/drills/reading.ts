/**
 * Reading track: generated sight-reading drills (see docs/LESSON-PLAN.md, section 4.3).
 *
 * Each level is a spec (which notes, which moves between them, which rhythms, one hand or
 * alternating hands, which key). generateReadingDrill() turns a level and a seed into a short
 * piece in the ordinary Song format, so scoring, the piano roll and mixed reality work unchanged.
 * The same level + seed always gives the same drill.
 *
 * Teaching approach: landmark notes first (middle C, treble G, bass F), then reading by interval
 * (steps, skips, 4ths and 5ths) inside five-finger positions, as most current methods do.
 */

import { makeRng, newSeed, pickWeighted, type Rng } from '../rng'
import type { Hand, Song, SongNote } from '../../music/types'

/** Five keys under fingers, lowest first. */
type Five = [number, number, number, number, number]

interface HandPosition {
  keys: Five
  /** Index (0–4) of the key note in `keys`: drills start and end there. */
  tonic: number
}

interface Position {
  name: string
  key: 'C' | 'G'
  R: HandPosition
  L: HandPosition
}

const C_POSITION: Position = {
  name: 'C position',
  key: 'C',
  R: { keys: [60, 62, 64, 65, 67], tonic: 0 }, // C4–G4, thumb on middle C
  L: { keys: [48, 50, 52, 53, 55], tonic: 0 }, // C3–G3, little finger on C3
}

const G_POSITION: Position = {
  name: 'G position',
  key: 'G',
  R: { keys: [67, 69, 71, 72, 74], tonic: 0 }, // G4–D5
  L: { keys: [43, 45, 47, 48, 50], tonic: 0 }, // G2–D3
}

const MIDDLE_C_POSITION: Position = {
  name: 'Middle C position',
  key: 'C',
  R: { keys: [60, 62, 64, 65, 67], tonic: 0 }, // both thumbs share middle C
  L: { keys: [53, 55, 57, 59, 60], tonic: 4 }, // F3–C4
}

/** Rhythm cells. Beats in 4/4; `notes` is how many notes the cell plays (0 = rest). */
type CellId = 'w' | 'dh' | 'h' | 'q' | 'rq' | 'ee'
const CELLS: Record<CellId, { beats: number; durs: number[]; rest?: boolean }> = {
  w: { beats: 4, durs: [4] },
  dh: { beats: 3, durs: [3] },
  h: { beats: 2, durs: [2] },
  q: { beats: 1, durs: [1] },
  rq: { beats: 1, durs: [1], rest: true },
  ee: { beats: 1, durs: [0.5, 0.5] },
}
const CELL_WEIGHT: Record<CellId, number> = { w: 0.5, dh: 0.7, h: 2, q: 4, rq: 0.6, ee: 1.2 }

export type ReadingLevelId = 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6'

export interface ReadingLevel {
  id: ReadingLevelId
  title: string
  /** One line for the level list. */
  summary: string
  /** Shown above the drill. */
  instructions: string
  positions: Position[]
  /** Keys (indices into the position) each hand may use; default all five. */
  allowed?: Partial<Record<Hand, number[]>>
  /** Largest move between consecutive notes, in position steps (1 = 2nd, 2 = 3rd, 4 = 5th). */
  maxMove: number
  /** A drill must contain at least one move this big (e.g. a 4th), if set. */
  requireMove?: number
  hands: 'single' | 'alternating'
  cells: CellId[]
  bars: number
  bpm: number
}

export const READING_LEVELS: ReadingLevel[] = [
  {
    id: 'R1',
    title: 'Landmark notes',
    summary: 'Middle C, treble G and bass F: the three notes to find instantly.',
    instructions: 'Find each landmark fast: middle C and treble G (right hand), bass F and low C (left hand).',
    positions: [C_POSITION],
    allowed: { R: [0, 4], L: [0, 3] },
    maxMove: 4,
    hands: 'single',
    cells: ['q', 'h'],
    bars: 4,
    bpm: 66,
  },
  {
    id: 'R2',
    title: 'Steps',
    summary: 'Notes moving to the next line or space: one key up or down.',
    instructions: 'Line to space, space to line: each note is the next key up or down.',
    positions: [C_POSITION],
    maxMove: 1,
    hands: 'single',
    cells: ['q', 'h', 'w'],
    bars: 4,
    bpm: 72,
  },
  {
    id: 'R3',
    title: 'Skips',
    summary: 'Line to line or space to space: skip one key. Rests appear.',
    instructions: 'Line to line or space to space is a skip: miss out one key. Count the rests.',
    positions: [C_POSITION],
    maxMove: 2,
    hands: 'single',
    cells: ['q', 'h', 'w', 'rq'],
    bars: 4,
    bpm: 72,
  },
  {
    id: 'R4',
    title: 'Both hands, C position',
    summary: 'Right and left hand take turns, two bars each. Dotted half notes.',
    instructions: 'The hands take turns every two bars. Get the next hand ready while the other plays.',
    positions: [C_POSITION],
    maxMove: 2,
    hands: 'alternating',
    cells: ['q', 'h', 'dh', 'w', 'rq'],
    bars: 8,
    bpm: 76,
  },
  {
    id: 'R5',
    title: '4ths and 5ths',
    summary: 'Bigger jumps across the hand: thumb to ring finger and thumb to little finger.',
    instructions: 'Watch for big gaps on the staff: a 4th or a 5th jumps across your hand.',
    positions: [C_POSITION],
    maxMove: 4,
    requireMove: 3,
    hands: 'alternating',
    cells: ['q', 'h', 'dh', 'w', 'rq'],
    bars: 8,
    bpm: 76,
  },
  {
    id: 'R6',
    title: 'New positions',
    summary: 'G position and middle C position, with eighth notes.',
    instructions: 'New hand positions: check where your thumbs go before you start. Pairs of eighth notes are twice as fast.',
    positions: [G_POSITION, MIDDLE_C_POSITION],
    maxMove: 4,
    hands: 'alternating',
    cells: ['q', 'h', 'dh', 'w', 'rq', 'ee'],
    bars: 8,
    bpm: 80,
  },
]

export function readingLevel(id: string): ReadingLevel | undefined {
  return READING_LEVELS.find((l) => l.id === id)
}

export interface ReadingDrill {
  song: Song
  level: ReadingLevel
  seed: number
  key: 'C' | 'G'
  positionName: string
}

/** Step ids for drills look like "reading:R3:12345" (level and seed). */
export const READING_PREFIX = 'reading:'

export function readingStepId(level: ReadingLevelId, seed: number): string {
  return `${READING_PREFIX}${level}:${seed}`
}

export function parseReadingStepId(stepId: string): { level: ReadingLevelId; seed: number } | null {
  const m = /^reading:(R\d+):(\d+)$/.exec(stepId)
  if (!m || !readingLevel(m[1])) return null
  return { level: m[1] as ReadingLevelId, seed: Number(m[2]) }
}

/* ------------------------------------------------------------------ */
/* Generation                                                         */
/* ------------------------------------------------------------------ */

/** Fills one 4/4 bar with rhythm cells. */
function barRhythm(rng: Rng, cells: CellId[], allowRest: boolean): CellId[] {
  const out: CellId[] = []
  let left = 4
  while (left > 0) {
    const options = cells
      .filter((c) => CELLS[c].beats <= left && (allowRest || !CELLS[c].rest))
      // no rest first in a bar, and never two rests in a row
      .filter((c) => !(CELLS[c].rest && (out.length === 0 || CELLS[out[out.length - 1]].rest)))
    const cell = pickWeighted(rng, options.map((c) => ({ item: c, weight: CELL_WEIGHT[c] })))
    out.push(cell)
    left -= CELLS[cell].beats
  }
  return out
}

/** The last bar of a phrase ends on a long note. */
function closingBar(rng: Rng, cells: CellId[]): CellId[] {
  const all: CellId[][] = [['w'], ['q', 'q', 'h'], ['h', 'h'], ['q', 'dh']]
  const endings = all.filter((e) => e.every((c) => cells.includes(c)))
  return endings.length ? pickWeighted(rng, endings.map((e) => ({ item: e, weight: 1 }))) : ['q', 'q', 'h']
}

interface Walker {
  hand: Hand
  pos: HandPosition
  allowed: number[]
  index: number
}

/**
 * Chooses the next position index. Small moves are likelier than big ones, repeats are rare,
 * and with `stepsLeft` notes left it always stays close enough to get home to the tonic.
 */
function nextIndex(rng: Rng, w: Walker, maxMove: number, stepsLeft: number, favourMove?: number): number {
  const target = w.pos.tonic
  const options = w.allowed.filter((i) => {
    const move = Math.abs(i - w.index)
    if (move > maxMove) return false
    return Math.abs(i - target) <= maxMove * stepsLeft
  })
  const weighted = options.map((i) => {
    const move = Math.abs(i - w.index)
    let weight = move === 0 ? 0.15 : 1 / move
    if (favourMove && move >= favourMove) weight += 1.5
    return { item: i, weight }
  })
  return weighted.length ? pickWeighted(rng, weighted) : target
}

function fingerFor(hand: Hand, index: number): number {
  // Right hand: thumb on the lowest key. Left hand: little finger on the lowest key.
  return hand === 'R' ? index + 1 : 5 - index
}

function buildOnce(level: ReadingLevel, rng: Rng): { notes: SongNote[]; position: Position; maxMoveUsed: number } {
  const position = level.positions[Math.floor(rng() * level.positions.length)]
  const walkers: Record<Hand, Walker> = {
    R: { hand: 'R', pos: position.R, allowed: level.allowed?.R ?? [0, 1, 2, 3, 4], index: position.R.tonic },
    L: { hand: 'L', pos: position.L, allowed: level.allowed?.L ?? [0, 1, 2, 3, 4], index: position.L.tonic },
  }
  // Landmark levels may not include the tonic: start on the first allowed key instead.
  for (const w of Object.values(walkers)) if (!w.allowed.includes(w.index)) w.index = w.allowed[0]

  // Which hand plays each bar.
  const singleHand: Hand = rng() < 0.5 ? 'R' : 'L'
  const handForBar = (bar: number): Hand => (level.hands === 'single' ? singleHand : Math.floor(bar / 2) % 2 === 0 ? 'R' : 'L')

  // Rhythm for every bar; a phrase (one hand's turn, or the whole drill) ends on a long note.
  const bars: CellId[][] = []
  for (let b = 0; b < level.bars; b++) {
    const lastOfDrill = b === level.bars - 1
    const lastOfTurn = level.hands === 'alternating' && b % 2 === 1
    bars.push(lastOfDrill || lastOfTurn ? closingBar(rng, level.cells) : barRhythm(rng, level.cells, b > 0))
  }

  // Count each hand's remaining notes so the walk can steer home in time.
  const notesInBar = bars.map((cells) => cells.reduce((n, c) => n + (CELLS[c].rest ? 0 : CELLS[c].durs.length), 0))
  const remaining: Record<Hand, number> = { R: 0, L: 0 }
  bars.forEach((_, b) => (remaining[handForBar(b)] += notesInBar[b]))

  const notes: SongNote[] = []
  const started: Record<Hand, boolean> = { R: false, L: false }
  let maxMoveUsed = 0
  let beat = 0
  bars.forEach((cells, b) => {
    const hand = handForBar(b)
    const w = walkers[hand]
    for (const id of cells) {
      const cell = CELLS[id]
      if (cell.rest) {
        beat += cell.beats
        continue
      }
      for (const dur of cell.durs) {
        remaining[hand] -= 1
        if (started[hand]) {
          const isLast = remaining[hand] === 0
          const next = isLast
            ? w.allowed.includes(w.pos.tonic)
              ? w.pos.tonic
              : w.allowed[0]
            : nextIndex(rng, w, level.maxMove, remaining[hand], level.requireMove)
          maxMoveUsed = Math.max(maxMoveUsed, Math.abs(next - w.index))
          w.index = next
        }
        started[hand] = true
        notes.push({ midi: w.pos.keys[w.index], start: beat, dur, hand, finger: fingerFor(hand, w.index) })
        beat += dur
      }
    }
  })
  return { notes, position, maxMoveUsed }
}

/** Builds a drill for a level. Deterministic: the same level and seed give the same drill. */
export function generateReadingDrill(levelId: ReadingLevelId, seed: number): ReadingDrill {
  const level = readingLevel(levelId)
  if (!level) throw new Error(`Unknown reading level ${levelId}`)
  const rng = makeRng(seed)
  let built = buildOnce(level, rng)
  // Levels that teach a bigger move must actually contain one.
  for (let tries = 0; level.requireMove && built.maxMoveUsed < level.requireMove && tries < 30; tries++) {
    built = buildOnce(level, rng)
  }
  const song: Song = {
    id: readingStepId(levelId, seed),
    title: `${level.id} · ${level.title}`,
    bpm: level.bpm,
    beatsPerBar: 4,
    notes: built.notes.sort((a, b) => a.start - b.start || a.midi - b.midi),
    key: built.position.key,
  }
  return { song, level, seed, key: built.position.key, positionName: built.position.name }
}

/* ------------------------------------------------------------------ */
/* Progress                                                           */
/* ------------------------------------------------------------------ */

/** Progress is kept per level ("reading:R3"), not per generated drill. */
export function readingProgressKey(level: ReadingLevelId): string {
  return `${READING_PREFIX}${level}`
}

/** Where a step's stars are stored: the level for reading drills, the step itself otherwise. */
export function progressKeyFor(stepId: string): string {
  const parsed = parseReadingStepId(stepId)
  return parsed ? readingProgressKey(parsed.level) : stepId
}

/** R1 is always open; each next level opens at 2 stars on the one before. */
export function isReadingLevelUnlocked(level: ReadingLevelId, progress: Record<string, { stars: number } | undefined>): boolean {
  const i = READING_LEVELS.findIndex((l) => l.id === level)
  if (i <= 0) return true
  return (progress[readingProgressKey(READING_LEVELS[i - 1].id)]?.stars ?? 0) >= 2
}

/** A fresh drill for a level (a new seed each time). */
export function newReadingStepId(level: ReadingLevelId): string {
  return readingStepId(level, newSeed())
}
