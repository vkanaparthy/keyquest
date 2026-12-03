import { useEffect, useRef, useState } from 'react'
import { useNoteEvents } from '../hooks'
import { audioTime, click, unlockAudio } from '../services/audio'
import { useAppStore } from '../store/useAppStore'

/**
 * Measures the delay of this setup: from a metronome click being played to a key press
 * arriving in the app. That includes Bluetooth/USB MIDI delay, audio output delay and the
 * player's natural tendency. Scoring subtracts it so "on the beat" really means on the beat.
 *
 * The clicks are scheduled exactly like the song metronome (emitted on the beat), so the
 * measured offset matches what happens while playing a song.
 */

const BPM = 90
const COUNT_IN = 4
const TAPS = 12
const MIN_GOOD_TAPS = 6

type Phase = 'idle' | 'running' | 'done'

interface Outcome {
  latencyMs: number
  spreadMs: number
  used: number
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function LatencyCalibration() {
  const latencyMs = useAppStore((s) => s.settings.latencyMs)
  const calibratedAt = useAppStore((s) => s.settings.latencyCalibratedAt)
  const updateSettings = useAppStore((s) => s.updateSettings)

  const [phase, setPhase] = useState<Phase>('idle')
  const [beat, setBeat] = useState(-1)
  const [offsets, setOffsets] = useState<Array<number | null>>([])
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [error, setError] = useState<string | null>(null)
  const beatTimes = useRef<number[]>([])
  const timer = useRef<number | null>(null)

  const interval = 60000 / BPM

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearInterval(timer.current)
    },
    [],
  )

  const finish = (taps: Array<number | null>) => {
    if (timer.current !== null) window.clearInterval(timer.current)
    timer.current = null
    const valid = taps.filter((t): t is number => t !== null)
    setPhase('done')
    setBeat(-1)
    if (valid.length < MIN_GOOD_TAPS) {
      setOutcome(null)
      setError(`Only ${valid.length} taps were caught. Tap once on every click after the count-in, then try again.`)
      return
    }
    const m = median(valid)
    const spread = median(valid.map((v) => Math.abs(v - m)))
    setError(null)
    setOutcome({ latencyMs: Math.round(m), spreadMs: Math.round(spread), used: valid.length })
  }

  const start = () => {
    unlockAudio()
    setError(null)
    setOutcome(null)
    const startAt = performance.now() + 700
    const total = COUNT_IN + TAPS
    const times = Array.from({ length: total }, (_, i) => startAt + i * interval)
    beatTimes.current = times
    // Schedule every click on the audio clock so they are perfectly even.
    const nowAudio = audioTime()
    const nowPerf = performance.now()
    times.forEach((t, i) => click(i % 4 === 0, nowAudio + (t - nowPerf) / 1000))
    const taps: Array<number | null> = Array.from({ length: TAPS }, () => null)
    setOffsets(taps)
    setPhase('running')
    timer.current = window.setInterval(() => {
      const now = performance.now()
      const current = Math.floor((now - startAt + interval * 0.15) / interval)
      setBeat(current)
      if (now > times[total - 1] + interval * 0.6) finish(offsetsRef.current)
    }, 30)
  }

  const offsetsRef = useRef<Array<number | null>>([])
  offsetsRef.current = offsets

  useNoteEvents((event) => {
    if (event.type !== 'on' || phase !== 'running') return
    const times = beatTimes.current
    let best = -1
    let bestDiff = Infinity
    times.forEach((t, i) => {
      const diff = event.time - t
      if (i >= COUNT_IN && Math.abs(diff) < Math.abs(bestDiff) && Math.abs(diff) < interval * 0.45) {
        best = i
        bestDiff = diff
      }
    })
    if (best < 0) return
    setOffsets((list) => {
      const next = [...list]
      if (next[best - COUNT_IN] === null) next[best - COUNT_IN] = bestDiff
      return next
    })
  })

  const save = (value: number) => {
    const clamped = Math.max(-50, Math.min(300, Math.round(value)))
    updateSettings({ latencyMs: clamped, latencyCalibratedAt: Date.now() })
  }

  return (
    <div className="calibration">
      <p className="muted small">
        Bluetooth MIDI and audio add a small delay, so you can seem “late” even when you’re right on time. Tap any piano key along
        with the clicks: after a 4-click count-in, tap on the next {TAPS} clicks.
      </p>

      <div className="beat-track" aria-hidden>
        {Array.from({ length: COUNT_IN + TAPS }, (_, i) => {
          const tap = i >= COUNT_IN ? offsets[i - COUNT_IN] : undefined
          const cls = [
            'beat',
            i < COUNT_IN ? 'count' : '',
            phase === 'running' && i === beat ? 'now' : '',
            tap !== undefined && tap !== null ? 'tapped' : '',
          ].join(' ')
          return (
            <span key={i} className={cls} title={tap != null ? `${Math.round(tap)} ms` : undefined}>
              {i < COUNT_IN ? COUNT_IN - i : tap != null ? `${tap > 0 ? '+' : ''}${Math.round(tap)}` : ''}
            </span>
          )
        })}
      </div>

      {phase === 'running' && <p className="calib-status">{beat < COUNT_IN ? 'Get ready… listen to the count-in' : 'Tap with each click!'}</p>}

      {phase === 'done' && outcome && (
        <div className="calib-result">
          <p>
            Your setup adds about <strong>{outcome.latencyMs} ms</strong> (from {outcome.used} taps, ±{outcome.spreadMs} ms).
          </p>
          {outcome.spreadMs > 60 && <p className="error small">Your taps were quite uneven. Try once more for a better measurement.</p>}
          <div className="row">
            <button type="button" className="primary" onClick={() => save(outcome.latencyMs)}>
              Use {outcome.latencyMs} ms
            </button>
            <button type="button" className="ghost" onClick={start}>
              Try again
            </button>
          </div>
        </div>
      )}
      {error && <p className="error small">{error}</p>}

      <div className="row">
        {phase !== 'running' && !outcome && (
          <button type="button" className="primary" onClick={start}>
            {calibratedAt ? 'Calibrate again' : 'Start calibration'}
          </button>
        )}
        <label className="field inline grow">
          <span>
            Current correction: <strong>{latencyMs} ms</strong>
            {calibratedAt ? ` · calibrated ${new Date(calibratedAt).toLocaleDateString()}` : ' · not calibrated yet'}
          </span>
          <input
            type="range"
            min={-50}
            max={300}
            step={5}
            value={latencyMs}
            onChange={(e) => updateSettings({ latencyMs: Number(e.target.value) })}
            aria-label="Latency correction in milliseconds"
          />
        </label>
      </div>
    </div>
  )
}
