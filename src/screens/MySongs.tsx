import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Stars } from '../components/Chrome'
import { MidiFileError, parseMidiFile, type MidiFile } from '../core/midi/midiFile'
import { songFromMidi, suggestRoles, type ConvertedSong, type PartRole } from '../core/midi/songFromMidi'
import { useAppStore, useMyProgress } from '../store/useAppStore'
import { useSongLibrary } from '../store/useSongLibrary'

const MAX_FILE_BYTES = 5 * 1024 * 1024

const ROLE_LABELS: Array<{ role: PartRole; label: string }> = [
  { role: 'R', label: 'Right hand' },
  { role: 'L', label: 'Left hand' },
  { role: 'both', label: 'Both hands (split for me)' },
  { role: 'skip', label: 'Leave out' },
]

/** Android file pickers (Quest Browser's too) often don't know .mid files and would grey them out. */
const ACCEPT = /Android|OculusBrowser/i.test(navigator.userAgent) ? undefined : '.mid,.midi,audio/midi,audio/x-midi'

interface Draft {
  file: MidiFile
  title: string
  roles: Record<string, PartRole>
}

function titleFromName(name: string): string {
  return name.replace(/\.(midi?|rmi|kar)$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 60) || 'My song'
}

/** The "My songs" part of the lesson map: imported songs, and importing a new one. */
export function MySongs() {
  const songs = useSongLibrary((s) => s.songs)
  const remove = useSongLibrary((s) => s.remove)
  const progress = useMyProgress()
  const go = useAppStore((s) => s.go)
  const inputRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [deleting, setDeleting] = useState<string | null>(null)

  const open = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setDraft(null)
    try {
      if (file.size > MAX_FILE_BYTES) throw new MidiFileError('That file is too big to be a song. MIDI files are usually well under 1 MB.')
      const midi = parseMidiFile(await file.arrayBuffer())
      setDraft({ file: midi, title: titleFromName(file.name), roles: suggestRoles(midi) })
    } catch (e) {
      setError(e instanceof MidiFileError ? e.message : 'This file couldn’t be read. It may be damaged.')
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    void open(e.dataTransfer.files[0])
  }

  return (
    <section
      className={`unit my-songs ${dragging ? 'dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={onDrop}
    >
      <div className="unit-head">
        <span className="unit-emoji">🎵</span>
        <div>
          <h2>My songs</h2>
          <p className="muted small">Add a song from a MIDI file (.mid). Songs stay on this device.</p>
        </div>
        <button type="button" onClick={() => inputRef.current?.click()}>
          ＋ Import MIDI
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          hidden
          aria-label="MIDI file"
          onChange={(e) => {
            void open(e.target.files?.[0])
            e.target.value = '' // so the same file can be chosen again
          }}
        />
      </div>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {draft && <ImportCard key={draft.title} draft={draft} onClose={() => setDraft(null)} />}

      {songs.length > 0 && (
        <div className="step-row">
          {songs.map((step) => (
            <div key={step.id} className="my-song">
              <button type="button" className="step-tile" onClick={() => go({ name: 'step', stepId: step.id })}>
                <span className="step-icon">🎵</span>
                <span className="step-title">{step.title}</span>
                <span className="muted small">{step.song.bpm} BPM</span>
                <Stars count={progress[step.id]?.stars ?? 0} size="sm" />
              </button>
              <button
                type="button"
                className={`ghost delete-song ${deleting === step.id ? 'danger' : ''}`}
                aria-label={deleting === step.id ? `Really delete ${step.title}?` : `Delete ${step.title}`}
                onBlur={() => setDeleting(null)}
                onClick={() => {
                  if (deleting !== step.id) return setDeleting(step.id)
                  setDeleting(null)
                  remove(step.id)
                }}
              >
                {deleting === step.id ? 'Delete?' : '✕'}
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function ImportCard({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { file } = draft
  const add = useSongLibrary((s) => s.add)
  const go = useAppStore((s) => s.go)
  const [title, setTitle] = useState(draft.title)
  const [roles, setRoles] = useState(draft.roles)
  const [saveError, setSaveError] = useState<string | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)

  // Braces matter: newer browsers return a promise here, which React would take for a clean-up function.
  useEffect(() => {
    cardRef.current?.scrollIntoView({ block: 'nearest' })
  }, [])

  const converted = useMemo<{ song: ConvertedSong | null; problem: string | null }>(() => {
    try {
      return { song: songFromMidi(file, roles), problem: null }
    } catch (e) {
      return { song: null, problem: e instanceof MidiFileError ? e.message : 'These parts couldn’t be turned into a song.' }
    }
  }, [file, roles])

  const save = (play: boolean) => {
    if (!converted.song) return
    try {
      const id = add(title, converted.song.song)
      if (play) go({ name: 'step', stepId: id })
      else onClose()
    } catch {
      setSaveError('There’s no room left to save this song. Delete a song you no longer play, then try again.')
    }
  }

  const result = converted.song
  const parts = file.parts.filter((p) => !p.drums)

  return (
    <div className="card import-card" ref={cardRef}>
      <label className="field">
        Song name
        <input value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} />
      </label>

      <div className="import-parts">
        {parts.map((part) => (
          <label key={part.id} className="field inline">
            <span>
              <strong>{part.name}</strong> · {part.notes.length} notes
            </span>
            <select value={roles[part.id]} onChange={(e) => setRoles({ ...roles, [part.id]: e.target.value as PartRole })}>
              {ROLE_LABELS.map((r) => (
                <option key={r.role} value={r.role}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>

      {result ? (
        <>
          <div className="row">
            <span className="chip">{result.bars} bars</span>
            <span className="chip">{result.song.bpm} BPM</span>
            <span className="chip">{result.song.beatsPerBar}/4</span>
            {result.perHand.R > 0 && <span className="chip">Right hand: {result.perHand.R}</span>}
            {result.perHand.L > 0 && <span className="chip">Left hand: {result.perHand.L}</span>}
          </div>
          {result.notices.map((n) => (
            <p key={n} className="muted small">
              {n}
            </p>
          ))}
        </>
      ) : (
        <p className="error small">{converted.problem}</p>
      )}
      {saveError && (
        <p className="error small" role="alert">
          {saveError}
        </p>
      )}

      <div className="row end">
        <button type="button" className="ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" disabled={!result} onClick={() => save(false)}>
          Save
        </button>
        <button type="button" className="primary" disabled={!result} onClick={() => save(true)}>
          Save and play
        </button>
      </div>
    </div>
  )
}
