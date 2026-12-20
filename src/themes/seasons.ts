import { useActiveProfile } from '../store/useAppStore'

/**
 * Seasonal themes: background colours and scenery only. The note colours (orange right hand,
 * blue left hand, green correct, red wrong) never change, because they carry meaning.
 */

export type SeasonId = 'christmas' | 'newyear'
/** What a player picked. 'auto' follows the calendar; 'none' is the normal look. */
export type SeasonChoice = SeasonId | 'auto' | 'none'

export interface PanelColors {
  panel: string
  button: string
  buttonHover: string
  active: string
  activeHover: string
}

export interface Season {
  id: SeasonId
  name: string
  emoji: string
  /** Inclusive [month, day] range used by Auto. May run over the end of the year. */
  from: [number, number]
  to: [number, number]
  /** Drifting pieces: snow falls, sparkles twinkle in place. */
  drift: 'snow' | 'sparkle'
  driftColor: string
  burstColors: string[]
  confetti: string[]
  mr: PanelColors
}

export const DEFAULT_PANEL_COLORS: PanelColors = {
  panel: '#14121f',
  button: '#2b2647',
  buttonHover: '#3b3460',
  active: '#6a5aa8',
  activeHover: '#7a6abb',
}

export const SEASONS: Season[] = [
  {
    id: 'christmas',
    name: 'Christmas',
    emoji: '🎄',
    from: [12, 1],
    to: [12, 26],
    drift: 'snow',
    driftColor: '#ffffff',
    burstColors: ['#ffffff', '#ffe9b0', '#cfe8ff'],
    confetti: ['❄️', '⭐', '🎄', '✨', '🎁', '🔔'],
    mr: { panel: '#0d1f1c', button: '#1d3d36', buttonHover: '#295249', active: '#8c3346', activeHover: '#a33f54' },
  },
  {
    id: 'newyear',
    name: 'New Year',
    emoji: '🎆',
    from: [12, 27],
    to: [1, 6],
    drift: 'sparkle',
    driftColor: '#ffe08a',
    burstColors: ['#ffd166', '#fff3cf', '#c9a7ff'],
    confetti: ['🎆', '✨', '🥳', '⭐', '🎉', '🕛'],
    mr: { panel: '#0f1230', button: '#262b5c', buttonHover: '#343a78', active: '#7d6423', activeHover: '#94782e' },
  },
]

function inRange(date: Date, { from, to }: Season): boolean {
  const key = (m: number, d: number) => m * 100 + d
  const now = key(date.getMonth() + 1, date.getDate())
  const a = key(...from)
  const b = key(...to)
  return a <= b ? now >= a && now <= b : now >= a || now <= b
}

export function seasonForDate(date: Date): Season | null {
  return SEASONS.find((s) => inRange(date, s)) ?? null
}

export function resolveSeason(choice: SeasonChoice | undefined, date = new Date()): Season | null {
  if (choice === 'auto') return seasonForDate(date)
  return SEASONS.find((s) => s.id === choice) ?? null
}

/** The active player's theme right now, or null for the normal look. */
export function useSeason(): Season | null {
  return resolveSeason(useActiveProfile()?.season)
}

export function reducedMotion(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Small repeatable random numbers, so scenery looks the same every time it's drawn. */
export function seededRandom(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 16807) % 2147483647
    return (s - 1) / 2147483646
  }
}
