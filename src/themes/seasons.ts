import { useActiveProfile } from '../store/useAppStore'

/**
 * Seasonal themes: background colours and scenery only. The note colours (orange right hand,
 * blue left hand, green correct, red wrong) never change, because they carry meaning.
 */

export type SeasonId = 'valentine' | 'easter' | 'memorial' | 'july4' | 'halloween' | 'veterans' | 'christmas' | 'newyear'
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
  /** First and last day used by Auto, for the season that starts in `year`. */
  dates: (year: number) => [Date, Date]
  /** Drifting pieces: snow (or petals) falls, sparkles twinkle in place. */
  drift: 'snow' | 'sparkle' | 'none'
  driftColor: string
  /** After a well-played song. Empty: no fireworks in mixed reality, or no confetti on the page. */
  burstColors: string[]
  confetti: string[]
  /** Sky behind the scene in mixed reality, top then bottom. */
  sky: [string, string]
  mr: PanelColors
}

export const DEFAULT_PANEL_COLORS: PanelColors = {
  panel: '#14121f',
  button: '#2b2647',
  buttonHover: '#3b3460',
  active: '#6a5aa8',
  activeHover: '#7a6abb',
}

const NIGHT: [string, string] = ['rgba(10, 14, 36, 0.35)', 'rgba(22, 32, 62, 0.9)']

/** Fixed dates; an end before the start runs into the next year. Months count from 1. */
const between = (m1: number, d1: number, m2: number, d2: number) => (year: number): [Date, Date] => {
  const wraps = m2 * 100 + d2 < m1 * 100 + d1
  return [new Date(year, m1 - 1, d1), new Date(wraps ? year + 1 : year, m2 - 1, d2)]
}

/** Western Easter Sunday (the anonymous Gregorian method). */
export function easterSunday(year: number): Date {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30
  const e = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - d - (c % 4)) % 7
  const f = d + e - 7 * Math.floor((a + 11 * d + 22 * e) / 451) + 114
  return new Date(year, Math.floor(f / 31) - 1, (f % 31) + 1)
}

/** US Memorial Day: the last Monday of May. */
export function memorialDay(year: number): Date {
  const last = new Date(year, 4, 31)
  return new Date(year, 4, 31 - ((last.getDay() + 6) % 7))
}

const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

/** In calendar order. Their dates never overlap. */
export const SEASONS: Season[] = [
  {
    id: 'valentine',
    name: 'Valentine’s Day',
    emoji: '💝',
    dates: between(2, 7, 2, 14),
    drift: 'snow',
    driftColor: '#ffb3c8',
    burstColors: ['#ff9dbb', '#ffe3ec', '#e8a6ff'],
    confetti: ['💖', '💕', '🌹', '✨', '💝', '💌'],
    sky: ['rgba(44, 14, 44, 0.35)', 'rgba(92, 34, 70, 0.9)'],
    mr: { panel: '#2a1022', button: '#4a1f3c', buttonHover: '#5e2a4d', active: '#a13a68', activeHover: '#b5487a' },
  },
  {
    id: 'easter',
    name: 'Easter',
    emoji: '🐣',
    // Palm Sunday to Easter Monday.
    dates: (year) => [addDays(easterSunday(year), -7), addDays(easterSunday(year), 1)],
    drift: 'snow',
    driftColor: '#ffe1f0',
    burstColors: ['#ffd9ec', '#fff3b8', '#cdeccf'],
    confetti: ['🐣', '🌷', '🥚', '🐰', '🌼', '✨'],
    sky: ['rgba(38, 44, 84, 0.35)', 'rgba(128, 104, 142, 0.9)'],
    mr: { panel: '#1b2238', button: '#313b5c', buttonHover: '#3e4a72', active: '#76589a', activeHover: '#8768ad' },
  },
  {
    // A day of remembrance: a quiet scene, and nothing that celebrates.
    id: 'memorial',
    name: 'Memorial Day',
    emoji: '🌺',
    // The long weekend, Friday to Monday.
    dates: (year) => [addDays(memorialDay(year), -3), memorialDay(year)],
    drift: 'none',
    driftColor: '#ffffff',
    burstColors: [],
    confetti: [],
    sky: ['rgba(20, 28, 52, 0.35)', 'rgba(112, 84, 92, 0.9)'],
    mr: { panel: '#121a2b', button: '#25324c', buttonHover: '#31415f', active: '#7a3440', activeHover: '#8e404d' },
  },
  {
    id: 'july4',
    name: '4th of July',
    emoji: '🎇',
    dates: between(7, 1, 7, 5),
    drift: 'sparkle',
    driftColor: '#ffffff',
    burstColors: ['#ff6b78', '#ffffff', '#8fb4ff'],
    confetti: ['🎇', '⭐', '🎆', '✨', '🎉', '🌟'],
    sky: NIGHT,
    mr: { panel: '#0d1733', button: '#20305c', buttonHover: '#2c3f76', active: '#9c2f40', activeHover: '#b23b4d' },
  },
  {
    id: 'halloween',
    name: 'Halloween',
    emoji: '🎃',
    dates: between(10, 17, 10, 31),
    drift: 'sparkle',
    driftColor: '#d9b3ff',
    burstColors: ['#c58bff', '#ffd08a', '#b5f0a0'],
    confetti: ['🎃', '👻', '🦇', '🍬', '🕸️', '✨'],
    sky: ['rgba(16, 8, 32, 0.35)', 'rgba(56, 28, 82, 0.9)'],
    mr: { panel: '#190f29', button: '#33204f', buttonHover: '#432b66', active: '#9a4b1c', activeHover: '#b05a26' },
  },
  {
    id: 'veterans',
    name: 'Veterans Day',
    emoji: '🎖️',
    dates: between(11, 8, 11, 11),
    drift: 'none',
    driftColor: '#ffffff',
    burstColors: [],
    confetti: ['⭐'],
    sky: ['rgba(14, 24, 56, 0.35)', 'rgba(72, 82, 122, 0.9)'],
    mr: { panel: '#101b30', button: '#243654', buttonHover: '#304668', active: '#80642c', activeHover: '#957638' },
  },
  {
    id: 'christmas',
    name: 'Christmas',
    emoji: '🎄',
    dates: between(12, 1, 12, 26),
    drift: 'snow',
    driftColor: '#ffffff',
    burstColors: ['#ffffff', '#ffe9b0', '#cfe8ff'],
    confetti: ['❄️', '⭐', '🎄', '✨', '🎁', '🔔'],
    sky: NIGHT,
    mr: { panel: '#0d1f1c', button: '#1d3d36', buttonHover: '#295249', active: '#8c3346', activeHover: '#a33f54' },
  },
  {
    id: 'newyear',
    name: 'New Year',
    emoji: '🎆',
    dates: between(12, 27, 1, 6),
    drift: 'sparkle',
    driftColor: '#ffe08a',
    burstColors: ['#ffd166', '#fff3cf', '#c9a7ff'],
    confetti: ['🎆', '✨', '🥳', '⭐', '🎉', '🕛'],
    sky: NIGHT,
    mr: { panel: '#0f1230', button: '#262b5c', buttonHover: '#343a78', active: '#7d6423', activeHover: '#94782e' },
  },
]

function inRange(date: Date, season: Season): boolean {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  // Last year's season may still be running (New Year in January).
  return [day.getFullYear(), day.getFullYear() - 1].some((year) => {
    const [first, last] = season.dates(year)
    return day >= first && day <= last
  })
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
