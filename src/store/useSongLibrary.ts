import { create } from 'zustand'
import type { KeySignature, Song, SongStep, Unit } from '../music/types'

/**
 * Songs the player imported from MIDI files. They're saved on this device under their own
 * localStorage key, so the app's main data stays small, and are shared by all its players.
 */

export const IMPORT_PREFIX = 'import:'
const STORAGE_KEY = 'keyquest-songs-v1'

export const MY_SONGS_UNIT: Unit = {
  id: 'my-songs',
  number: 0,
  title: 'My songs',
  kidTitle: 'My songs',
  emoji: '🎵',
  summary: 'Songs you added from MIDI files.',
  steps: [],
}

/** Compact saved form: each note is [key, start, length, 1 for the right hand or 0]. */
interface SavedSong {
  id: string
  title: string
  bpm: number
  beatsPerBar: number
  key?: KeySignature
  notes: Array<[number, number, number, number]>
}

function toStep(saved: SavedSong): SongStep {
  const song: Song = {
    id: saved.id,
    title: saved.title,
    bpm: saved.bpm,
    beatsPerBar: saved.beatsPerBar,
    key: saved.key,
    notes: saved.notes.map(([midi, start, dur, right]) => ({ midi, start, dur, hand: right ? 'R' : 'L' })),
  }
  return {
    id: saved.id,
    kind: 'song',
    title: saved.title,
    text: 'One of your own songs. Start in Wait mode, and slow it down if it’s tricky.',
    kidText: 'Your very own song! In Wait mode the music waits for you.',
    song,
    defaultMode: 'wait',
  }
}

function toSaved(step: SongStep): SavedSong {
  const { song } = step
  return {
    id: step.id,
    title: step.title,
    bpm: song.bpm,
    beatsPerBar: song.beatsPerBar,
    key: song.key,
    notes: song.notes.map((n) => [n.midi, n.start, n.dur, n.hand === 'R' ? 1 : 0]),
  }
}

function load(): SongStep[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const list: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? (list as SavedSong[]).filter((s) => s.id && s.notes?.length).map(toStep) : []
  } catch {
    return []
  }
}

interface SongLibrary {
  songs: SongStep[]
  /** Saves a song and returns its step id. Throws if the browser has no room left. */
  add: (title: string, song: Omit<Song, 'id' | 'title'>) => string
  remove: (id: string) => void
}

export const useSongLibrary = create<SongLibrary>()((set, get) => {
  const save = (songs: SongStep[]) => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(songs.map(toSaved)))
    set({ songs })
  }
  return {
    songs: load(),
    add: (title, song) => {
      const id = `${IMPORT_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
      const name = title.trim() || 'My song'
      save([...get().songs, toStep(toSaved({ id, kind: 'song', title: name, text: '', defaultMode: 'wait', song: { ...song, id, title: name } }))])
      return id
    },
    remove: (id) => save(get().songs.filter((s) => s.id !== id)),
  }
})

export function isImported(stepId: string): boolean {
  return stepId.startsWith(IMPORT_PREFIX)
}

export function importedEntry(stepId: string): { unit: Unit; step: SongStep; index: number } | undefined {
  if (!isImported(stepId)) return undefined
  const { songs } = useSongLibrary.getState()
  const index = songs.findIndex((s) => s.id === stepId)
  return index >= 0 ? { unit: MY_SONGS_UNIT, step: songs[index], index } : undefined
}
