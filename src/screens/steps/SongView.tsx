import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { KeyboardCanvas } from '../../components/KeyboardCanvas'
import { PlaySession, type PlayResult } from '../../engine/playSession'
import { useLiveScore } from '../../engine/useLiveScore'
import { useNoteEvents } from '../../hooks'
import { celebrate, click, isSongPlaying, playSong, stopSongPlayback, unlockAudio } from '../../services/audio'
import type { CoachConfig } from '../../services/coach'
import { pianoHelp } from '../../services/input'
import { displayRange } from '../../music/theory'
import type { PlayMode, Song, SongStep } from '../../music/types'
import { ResultsPanel } from './ResultsPanel'
import { useAppStore } from '../../store/useAppStore'

// The staff (notation library + music font, ~1 MB) loads on first use.
const StaffPanel = lazy(() => import('../../notation/StaffPanel'))

interface Props {
  step: SongStep
  kid: boolean
  showNoteNames: boolean
  coach: CoachConfig
  onComplete: (stars: number, accuracy: number) => void
  onNext: (() => void) | null
  nextUnlocked: boolean
  nextLabel?: string
}

type Phase = 'idle' | 'playing' | 'paused' | 'listening' | 'done'

const MODES: Array<{ id: PlayMode; label: string; kidLabel: string; hint: string }> = [
  { id: 'wait', label: 'Wait', kidLabel: '🐢 Wait', hint: 'The music waits for each note.' },
  { id: 'practice', label: 'Practice', kidLabel: '🐇 Practice', hint: 'The roll keeps moving, slower.' },
  { id: 'perform', label: 'Perform', kidLabel: '🚀 Perform', hint: 'Full speed, up to 3 stars.' },
]

function defaultTempo(mode: PlayMode): number {
  return mode === 'practice' ? 0.7 : 1
}

/** The score so far while a song runs, or help when no notes are arriving. */
function LiveScoreChips({ sessionRef, total }: { sessionRef: React.RefObject<PlaySession | null>; total: number }) {
  const { hits, wrong, missed, silent } = useLiveScore(sessionRef)
  return (
    <div className="stat-chips live-score">
      <span className="chip good">
        ✓ {hits}/{total}
      </span>
      <span className={`chip ${wrong ? 'bad' : ''}`}>✗ {wrong} wrong</span>
      {missed > 0 && <span className="chip">{missed} missed</span>}
      {silent && (
        <span className="chip bad" role="status">
          I can’t hear any notes. {pianoHelp()}
        </span>
      )}
    </div>
  )
}

export function SongView({ step, kid, showNoteNames, coach, onComplete, onNext, nextUnlocked, nextLabel }: Props) {
  const [exercise, setExercise] = useState<{ song: Song; note?: string } | null>(null)
  const song = exercise?.song ?? step.song
  const [mode, setMode] = useState<PlayMode>(step.defaultMode)
  const [tempo, setTempo] = useState(defaultTempo(step.defaultMode))
  const [metronome, setMetronome] = useState(step.metronome ?? step.defaultMode !== 'wait')
  const [phase, setPhase] = useState<Phase>('idle')
  const [result, setResult] = useState<PlayResult | null>(null)
  const sessionRef = useRef<PlaySession | null>(null)
  const [, forceRender] = useState(0)
  const latencyMs = useAppStore((s) => s.settings.latencyMs)
  const latencyCalibrated = useAppStore((s) => s.settings.latencyCalibratedAt !== null)
  const go = useAppStore((s) => s.go)

  const range = useMemo(() => displayRange(song.notes.map((n) => n.midi)), [song])
  const effectiveTempo = mode === 'perform' ? 1 : tempo

  /** A fresh, not-yet-started session shows the first notes waiting above the keys. */
  const prepare = useCallback(() => {
    stopSongPlayback()
    sessionRef.current = new PlaySession(song, { mode, tempoScale: effectiveTempo, metronome: metronome && mode !== 'wait' })
    setPhase('idle')
    setResult(null)
    forceRender((n) => n + 1)
  }, [song, mode, effectiveTempo, metronome])

  useEffect(() => {
    prepare()
  }, [prepare])

  useEffect(() => () => stopSongPlayback(), [])

  const start = useCallback(() => {
    unlockAudio()
    stopSongPlayback()
    const session = new PlaySession(song, { mode, tempoScale: effectiveTempo, metronome: metronome && mode !== 'wait' })
    session.onTick = (_beat, accent) => click(accent)
    session.onFinish = (r) => {
      setResult(r)
      setPhase('done')
      if (!exercise && r.keysHeard > 0) onComplete(r.stars, r.accuracy)
      if (r.stars >= 2) celebrate()
    }
    session.start(performance.now())
    sessionRef.current = session
    setResult(null)
    setPhase('playing')
  }, [song, mode, effectiveTempo, metronome, exercise, onComplete])

  const togglePause = useCallback(() => {
    const session = sessionRef.current
    if (!session) return
    if (phase === 'playing') {
      session.pause()
      setPhase('paused')
    } else if (phase === 'paused') {
      session.resume(performance.now())
      setPhase('playing')
    }
  }, [phase])

  const listen = () => {
    if (isSongPlaying()) {
      prepare()
      return
    }
    unlockAudio()
    const preview = new PlaySession(song, { mode: 'practice', tempoScale: effectiveTempo, metronome: false })
    sessionRef.current = preview
    setPhase('listening')
    void playSong(song, effectiveTempo, (beat) => {
      preview.beat = beat
    }).then(() => {
      if (sessionRef.current === preview) prepare()
    })
  }

  // Keyboard shortcuts: Space = start / pause, R = restart.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      if (e.code === 'Space') {
        e.preventDefault()
        if (phase === 'idle' || phase === 'done') start()
        else togglePause()
      } else if (e.code === 'KeyR' && e.shiftKey) {
        start()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [phase, start, togglePause])

  useNoteEvents((event) => {
    const session = sessionRef.current
    if (!session || phase !== 'playing') return
    // Remove the measured delay of this setup (Bluetooth MIDI, audio output) before judging timing.
    const time = event.time - latencyMs
    if (event.type === 'on') session.noteOn(event.midi, time)
    else session.noteOff(event.midi, time)
  })

  const onFrame = useCallback((now: number) => {
    sessionRef.current?.update(now)
  }, [])

  const switchMode = (next: PlayMode) => {
    setMode(next)
    setTempo(defaultTempo(next))
    setMetronome(next !== 'wait' ? true : false)
  }

  const busy = phase === 'playing' || phase === 'paused' || phase === 'listening'
  const modeInfo = MODES.find((m) => m.id === mode)!

  return (
    <div className="step-view song">
      {exercise ? (
        <div className="exercise-banner">
          <span>
            🎯 <strong>{song.title}</strong>
            {exercise.note ? <span className="muted small"> · {exercise.note}</span> : <span className="muted small"> · written by your coach</span>}
          </span>
          <button type="button" className="ghost" onClick={() => setExercise(null)}>
            Back to {step.song.title}
          </button>
        </div>
      ) : (
        <p className="lead">{kid && step.kidText ? step.kidText : step.text}</p>
      )}

      <div className="controls">
        <div className="segmented" role="radiogroup" aria-label="Mode">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={mode === m.id}
              className={mode === m.id ? 'active' : ''}
              disabled={busy}
              onClick={() => switchMode(m.id)}
              title={m.hint}
            >
              {kid ? m.kidLabel : m.label}
            </button>
          ))}
        </div>
        <label className={`tempo ${mode === 'perform' ? 'disabled' : ''}`}>
          <span>{mode === 'wait' ? 'Scroll speed' : 'Tempo'}</span>
          <input
            type="range"
            min={0.5}
            max={1}
            step={0.05}
            value={effectiveTempo}
            disabled={busy || mode === 'perform'}
            onChange={(e) => setTempo(Number(e.target.value))}
          />
          <span className="tempo-value">
            {Math.round(effectiveTempo * 100)}% · {Math.round(song.bpm * effectiveTempo)} BPM
          </span>
        </label>
        {mode !== 'wait' && (
          <label className="toggle">
            <input type="checkbox" checked={metronome} disabled={busy} onChange={(e) => setMetronome(e.target.checked)} />
            Metronome
          </label>
        )}
        <div className="spacer" />
        {!exercise && (
          <button type="button" className="ghost" disabled={busy} onClick={() => go({ name: 'mr', stepId: step.id })} title="Play with notes falling onto your real piano (Meta Quest)">
            🥽 Mixed reality
          </button>
        )}
        <button type="button" className="ghost" onClick={listen} disabled={phase === 'playing' || phase === 'paused'}>
          {phase === 'listening' ? '■ Stop' : '♪ Listen'}
        </button>
        {phase === 'idle' || phase === 'done' || phase === 'listening' ? (
          <button type="button" className="primary" onClick={start}>
            ▶ {phase === 'done' ? 'Play again' : 'Start'}
          </button>
        ) : (
          <>
            <button type="button" className="ghost" onClick={togglePause}>
              {phase === 'paused' ? '▶ Resume' : '❚❚ Pause'}
            </button>
            <button type="button" className="ghost" onClick={start}>
              ↻ Restart
            </button>
          </>
        )}
      </div>

      <Suspense fallback={<div className="staff-panel staff-loading" />}>
        <StaffPanel song={song} sessionRef={sessionRef} />
      </Suspense>

      {(phase === 'playing' || phase === 'paused') && <LiveScoreChips sessionRef={sessionRef} total={song.notes.length} />}

      <div className="roll-wrap">
        <KeyboardCanvas range={range} session={sessionRef.current} onFrame={onFrame} kid={kid} showNoteNames={showNoteNames} className="keyboard-canvas roll" />
        {phase === 'idle' && (
          <div className="roll-overlay">
            <p>
              <strong>{modeInfo.hint}</strong>
            </p>
            <p className="muted">
              Orange = right hand, blue = left hand.{song.notes.some((n) => n.finger) ? ' The number is the finger to use.' : ''} Press <kbd>Space</kbd> or Start.
            </p>
            {mode !== 'wait' && !latencyCalibrated && (
              <p className="muted small calibrate-hint">
                Timing feels off? <button type="button" className="link" onClick={() => go({ name: 'settings' })}>Calibrate your piano’s delay</button> in Settings (30 seconds).
              </p>
            )}
          </div>
        )}
        {phase === 'paused' && (
          <div className="roll-overlay">
            <p>
              <strong>Paused</strong>
            </p>
            <p className="muted">
              Press <kbd>Space</kbd> to continue.
            </p>
          </div>
        )}
        {phase === 'done' && result && (
          <div className="roll-overlay results-overlay">
            <ResultsPanel
              result={result}
              song={song}
              coach={coach}
              kid={kid}
              isExercise={Boolean(exercise)}
              onRetry={start}
              onNext={onNext}
              nextUnlocked={nextUnlocked}
              nextLabel={nextLabel}
              onSwitchMode={(m) => switchMode(m)}
              onExercise={(s, note) => {
                setExercise({ song: s, note })
                switchMode('wait')
              }}
            />
          </div>
        )}
      </div>
    </div>
  )
}
