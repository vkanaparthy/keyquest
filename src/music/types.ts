export type Hand = 'L' | 'R'

export interface SongNote {
  midi: number
  /** Start, in beats from the beginning of the song. */
  start: number
  /** Length in beats (1 = quarter note in 4/4). */
  dur: number
  hand: Hand
  /** 1 = thumb … 5 = little finger. */
  finger?: number
}

/** Major key signatures (a minor key uses its relative major's). */
export type KeySignature = 'C' | 'G' | 'D' | 'A' | 'E' | 'B' | 'F#' | 'C#' | 'F' | 'Bb' | 'Eb' | 'Ab' | 'Db' | 'Gb' | 'Cb'

export interface Song {
  id: string
  title: string
  bpm: number
  beatsPerBar: number
  notes: SongNote[]
  /** Key signature for the staff (default C). */
  key?: KeySignature
}

export type PlayMode = 'wait' | 'practice' | 'perform'

interface StepBase {
  id: string
  title: string
  /** Short adult-oriented instructions. */
  text: string
  /** Friendlier wording for kid profiles (falls back to `text`). */
  kidText?: string
}

export interface IntroStep extends StepBase {
  kind: 'intro'
  /** Paragraphs shown under the keyboard. */
  points: string[]
  kidPoints?: string[]
  range: [number, number]
  /** Keys lit up on the keyboard, with an optional label drawn on each. */
  highlight: Array<{ midi: number; label?: string; hand?: Hand }>
}

export interface KeyRound {
  prompt: string
  kidPrompt?: string
  midi: number
  /** 'pitchClass' accepts that letter in any octave; 'exact' needs that exact key. */
  accept: 'pitchClass' | 'exact'
}

export interface FindKeyStep extends StepBase {
  kind: 'findKey'
  range: [number, number]
  rounds: KeyRound[]
}

export interface FingerStep extends StepBase {
  kind: 'finger'
  hand: Hand
  /** Key under each finger: index 0 = finger 1 (thumb) … index 4 = finger 5. */
  position: [number, number, number, number, number]
  /** Finger numbers to play, in order. */
  sequence: number[]
  range: [number, number]
}

export interface SongStep extends StepBase {
  kind: 'song'
  song: Song
  defaultMode: PlayMode
  /** Metronome on by default in timed modes. */
  metronome?: boolean
  /** Extra practice: the steps after it open without it. */
  optional?: boolean
}

export type Step = IntroStep | FindKeyStep | FingerStep | SongStep

export interface Unit {
  id: string
  number: number
  title: string
  kidTitle: string
  emoji: string
  summary: string
  steps: Step[]
}
