import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { ALL_STEPS, STARS_TO_UNLOCK, requiredBefore } from '../content/lessons'
import { progressKeyFor } from '../core/drills/reading'
import { isImported } from './useSongLibrary'
import type { SeasonChoice } from '../themes/seasons'
import { isProvider, type Provider } from '../services/localAiClient'

export type ProfileKind = 'kid' | 'adult'

export interface Profile {
  id: string
  name: string
  kind: ProfileKind
  avatar: string
  createdAt: number
  /** Seasonal look; missing means the plain one. */
  season?: SeasonChoice
}

export interface StepProgress {
  stars: number
  bestAccuracy: number
  plays: number
  lastPlayed: number
}

export interface StreakInfo {
  /** yyyy-mm-dd in local time */
  lastDay: string | null
  days: number
  best: number
}

export type Screen =
  | { name: 'profiles' }
  | { name: 'map' }
  | { name: 'step'; stepId: string }
  | { name: 'settings' }
  | { name: 'free' }
  | { name: 'mr'; stepId: string }

/** What stands behind the keys in mixed reality: falling notes, falling notes and staff, or full pages. */
export type SongViewStyle = 'falling' | 'both' | 'sheet'

export interface Settings {
  provider: Provider
  models: Record<Provider, string>
  midiDeviceId: string | null
  metronomeVolume: number
  synthVolume: number
  showNoteNames: boolean
  /** Synth for MIDI input too (off: the piano makes its own sound). */
  echoMidi: boolean
  /** Measured delay (ms) between a metronome click and a key press landing in the app. */
  latencyMs: number
  /** When the latency was last calibrated (epoch ms), or null if never. */
  latencyCalibratedAt: number | null
  /** Relay this device's piano to the headset (or other open KeyQuest pages). */
  shareMidi: boolean
  songView: SongViewStyle
  /** Sheet only, wait mode: light the next key after a few seconds without it. */
  keyHint: boolean
}

export const AVATARS = ['🦊', '🐼', '🦁', '🐸', '🐙', '🦄', '🐧', '🐢', '🎩', '🌟', '🎸', '🚀']

interface AppState {
  profiles: Profile[]
  activeProfileId: string | null
  progress: Record<string, Record<string, StepProgress>>
  streaks: Record<string, StreakInfo>
  settings: Settings
  screen: Screen

  go: (screen: Screen) => void
  addProfile: (name: string, kind: ProfileKind, avatar: string) => void
  removeProfile: (id: string) => void
  selectProfile: (id: string) => void
  /** Sets the active player's seasonal look. */
  setSeason: (season: SeasonChoice) => void
  resetProgress: (profileId: string) => void
  recordStep: (stepId: string, stars: number, accuracy: number) => void
  updateSettings: (patch: Partial<Settings>) => void
  setModel: (provider: Provider, model: string) => void
}

function makeId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

export function localDay(date = new Date()): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function dayBefore(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  return localDay(new Date(y, m - 1, d - 1))
}

function envProvider(): Provider {
  const value = (import.meta.env.VITE_AI_PROVIDER ?? 'muse').toLowerCase()
  return isProvider(value) ? value : 'muse'
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      profiles: [],
      activeProfileId: null,
      progress: {},
      streaks: {},
      settings: {
        provider: envProvider(),
        models: {
          muse: import.meta.env.VITE_MUSE_MODEL || 'glimmer',
          ollama: import.meta.env.VITE_OLLAMA_MODEL || 'llama3.2',
        },
        midiDeviceId: null,
        metronomeVolume: 0.6,
        synthVolume: 0.7,
        showNoteNames: true,
        echoMidi: false,
        latencyMs: 0,
        latencyCalibratedAt: null,
        shareMidi: true,
        songView: 'both',
        keyHint: true,
      },
      screen: { name: 'profiles' },

      go: (screen) => set({ screen }),

      addProfile: (name, kind, avatar) => {
        const profile: Profile = { id: makeId(), name: name.trim() || 'Player', kind, avatar, createdAt: Date.now() }
        set({ profiles: [...get().profiles, profile], activeProfileId: profile.id, screen: { name: 'map' } })
      },

      removeProfile: (id) => {
        const { progress, streaks } = get()
        const nextProgress = { ...progress }
        const nextStreaks = { ...streaks }
        delete nextProgress[id]
        delete nextStreaks[id]
        set({
          profiles: get().profiles.filter((p) => p.id !== id),
          progress: nextProgress,
          streaks: nextStreaks,
          activeProfileId: get().activeProfileId === id ? null : get().activeProfileId,
          screen: { name: 'profiles' },
        })
      },

      selectProfile: (id) => set({ activeProfileId: id, screen: { name: 'map' } }),

      setSeason: (season) => set({ profiles: get().profiles.map((p) => (p.id === get().activeProfileId ? { ...p, season } : p)) }),

      resetProgress: (profileId) => {
        set({
          progress: { ...get().progress, [profileId]: {} },
          streaks: { ...get().streaks, [profileId]: { lastDay: null, days: 0, best: 0 } },
        })
      },

      recordStep: (stepIdOrDrill, stars, accuracy) => {
        const id = get().activeProfileId
        if (!id) return
        // Generated drills are recorded under their level, e.g. "reading:R3".
        const stepId = progressKeyFor(stepIdOrDrill)
        const mine = get().progress[id] ?? {}
        const prev = mine[stepId]
        const entry: StepProgress = {
          stars: Math.max(prev?.stars ?? 0, stars),
          bestAccuracy: Math.max(prev?.bestAccuracy ?? 0, accuracy),
          plays: (prev?.plays ?? 0) + 1,
          lastPlayed: Date.now(),
        }
        const today = localDay()
        const streak = get().streaks[id] ?? { lastDay: null, days: 0, best: 0 }
        let days = streak.days
        if (streak.lastDay !== today) days = streak.lastDay === dayBefore(today) ? streak.days + 1 : 1
        set({
          progress: { ...get().progress, [id]: { ...mine, [stepId]: entry } },
          streaks: { ...get().streaks, [id]: { lastDay: today, days, best: Math.max(streak.best, days) } },
        })
      },

      updateSettings: (patch) => set({ settings: { ...get().settings, ...patch } }),

      setModel: (provider, model) =>
        set({ settings: { ...get().settings, models: { ...get().settings.models, [provider]: model } } }),
    }),
    {
      name: 'keyquest-v1',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        profiles: s.profiles,
        activeProfileId: s.activeProfileId,
        progress: s.progress,
        streaks: s.streaks,
        settings: s.settings,
      }),
      // Keep new settings' defaults when loading data saved by an older version.
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<AppState>
        return { ...current, ...saved, settings: { ...current.settings, ...(saved.settings ?? {}) } }
      },
      onRehydrateStorage: () => (state) => {
        // Start on the lesson map when a player is already selected.
        if (state?.activeProfileId && state.profiles.some((p) => p.id === state.activeProfileId)) {
          state.screen = { name: 'map' }
        }
      },
    },
  ),
)

/* ------------------------------------------------------------------ */
/* Selectors                                                          */
/* ------------------------------------------------------------------ */

export function useActiveProfile(): Profile | null {
  return useAppStore((s) => s.profiles.find((p) => p.id === s.activeProfileId) ?? null)
}

const EMPTY_PROGRESS: Record<string, StepProgress> = {}

export function useMyProgress(): Record<string, StepProgress> {
  return useAppStore((s) => (s.activeProfileId ? (s.progress[s.activeProfileId] ?? EMPTY_PROGRESS) : EMPTY_PROGRESS))
}

/**
 * TESTING: opens every step under `npm run dev` and in `npm run build:test`. The normal build
 * always locks steps as usual.
 * Set to false to see the locks.
 */
export const UNLOCK_ALL = import.meta.env.DEV || import.meta.env.VITE_UNLOCK_ALL === 'true'

/** Every step can be opened when testing; otherwise only those the player has reached. */
export function isUnlocked(stepId: string, progress: Record<string, StepProgress>): boolean {
  return UNLOCK_ALL || isReached(stepId, progress)
}

/** A step is reached when it is the first step, or the required step before it has enough stars. */
export function isReached(stepId: string, progress: Record<string, StepProgress>): boolean {
  const before = requiredBefore(stepId)
  return !before || (progress[before.id]?.stars ?? 0) >= STARS_TO_UNLOCK
}

/** The next step to play: the first unlocked step without enough stars. */
export function nextUpStepId(progress: Record<string, StepProgress>): string {
  const passed = (i: number) => (progress[ALL_STEPS[i]?.step.id]?.stars ?? 0) >= STARS_TO_UNLOCK
  // Optional practice is suggested when you reach it, but doesn't call you back once you've moved on.
  const entry = ALL_STEPS.find(({ step }, i) => !passed(i) && !(step.kind === 'song' && step.optional && passed(i + 1)))
  return (entry ?? ALL_STEPS[ALL_STEPS.length - 1]).step.id
}

export function totalStars(progress: Record<string, StepProgress>): number {
  // Your own songs keep their stars, but don't count towards the course.
  return Object.entries(progress).reduce((sum, [id, p]) => sum + (isImported(id) ? 0 : p.stars), 0)
}
