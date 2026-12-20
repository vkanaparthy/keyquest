/**
 * Small Web Audio engine: metronome clicks, a soft piano-like synth for the computer
 * keyboard / on-screen keys, and "Listen" playback of a song. Notes played on the real
 * piano are not re-synthesized: the NUVOLA-GX makes its own (much nicer) sound.
 */

import type { Song } from '../music/types'

let ctx: AudioContext | null = null
let master: GainNode | null = null

export const audioSettings = { metronomeVolume: 0.6, synthVolume: 0.7 }

function ensureContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  if (!ctx) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return null
    ctx = new Ctor({ latencyHint: 'interactive' })
    master = ctx.createGain()
    master.gain.value = 0.9
    master.connect(ctx.destination)
  }
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

/** Call from any click/keypress so the browser allows sound. */
export function unlockAudio(): void {
  ensureContext()
}

export function audioTime(): number {
  return ensureContext()?.currentTime ?? 0
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

/** Metronome tick. `when` is an AudioContext time (defaults to now). */
export function click(accent: boolean, when?: number): void {
  const c = ensureContext()
  if (!c || !master || audioSettings.metronomeVolume <= 0) return
  const t = when ?? c.currentTime
  const osc = c.createOscillator()
  const gain = c.createGain()
  osc.type = 'square'
  osc.frequency.value = accent ? 1760 : 1175
  const peak = 0.22 * audioSettings.metronomeVolume * (accent ? 1 : 0.65)
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(peak, t + 0.002)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05)
  osc.connect(gain).connect(master)
  osc.start(t)
  osc.stop(t + 0.06)
}

interface Voice {
  stop: (when?: number) => void
}

/** Starts a soft piano-ish tone. Call `stop()` on the result to release it. */
function startVoice(midi: number, velocity: number, when?: number): Voice | null {
  const c = ensureContext()
  if (!c || !master || audioSettings.synthVolume <= 0) return null
  const t = when ?? c.currentTime
  const freq = midiToFreq(midi)
  const out = c.createGain()
  const filter = c.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(Math.min(9000, freq * 7), t)
  filter.frequency.exponentialRampToValueAtTime(Math.min(4000, freq * 3), t + 0.6)

  const level = (0.12 + 0.18 * (velocity / 127)) * audioSettings.synthVolume
  out.gain.setValueAtTime(0.0001, t)
  out.gain.exponentialRampToValueAtTime(level, t + 0.006)
  // Piano-like decay while held.
  out.gain.exponentialRampToValueAtTime(level * 0.35, t + 0.9)
  out.gain.exponentialRampToValueAtTime(level * 0.12, t + 4)

  const partials: Array<[OscillatorType, number, number]> = [
    ['triangle', 1, 1],
    ['sine', 2, 0.35],
    ['sine', 3, 0.12],
  ]
  const oscs = partials.map(([type, ratio, amp]) => {
    const osc = c.createOscillator()
    const g = c.createGain()
    osc.type = type
    osc.frequency.value = freq * ratio
    g.gain.value = amp
    osc.connect(g).connect(filter)
    osc.start(t)
    return osc
  })
  filter.connect(out).connect(master)

  let stopped = false
  return {
    stop: (stopWhen?: number) => {
      if (stopped) return
      stopped = true
      const s = Math.max(stopWhen ?? c.currentTime, t + 0.02)
      out.gain.cancelScheduledValues(s)
      out.gain.setTargetAtTime(0.0001, s, 0.08)
      oscs.forEach((osc) => osc.stop(s + 0.6))
    },
  }
}

const liveVoices = new Map<number, Voice>()

export function synthNoteOn(midi: number, velocity = 90): void {
  liveVoices.get(midi)?.stop()
  const voice = startVoice(midi, velocity)
  if (voice) liveVoices.set(midi, voice)
}

export function synthNoteOff(midi: number): void {
  liveVoices.get(midi)?.stop()
  liveVoices.delete(midi)
}

const PLAY_AHEAD_S = 0.4

let playbackStop: (() => void) | null = null

/**
 * Plays a song through the synth. `onBeat` is called with the current beat (for a moving
 * cursor); the returned promise resolves when playback finishes or is stopped.
 */
export function playSong(song: Song, tempoScale: number, onBeat?: (beat: number) => void): Promise<void> {
  stopSongPlayback()
  const c = ensureContext()
  if (!c) return Promise.resolve()
  const secPerBeat = 60 / (song.bpm * tempoScale)
  const t0 = c.currentTime + 0.15
  const voices: Voice[] = []
  // Notes are started a moment ahead rather than all at once: long songs have thousands.
  let next = 0
  const schedule = () => {
    while (next < song.notes.length && t0 + song.notes[next].start * secPerBeat < c.currentTime + PLAY_AHEAD_S) {
      const note = song.notes[next++]
      const voice = startVoice(note.midi, 80, t0 + note.start * secPerBeat)
      if (!voice) continue
      voice.stop(t0 + (note.start + note.dur) * secPerBeat - 0.03)
      voices.push(voice)
    }
  }
  schedule()
  const endBeat = Math.max(0, ...song.notes.map((n) => n.start + n.dur))
  return new Promise((resolve) => {
    let raf = 0
    const tick = () => {
      schedule()
      const beat = (c.currentTime - t0) / secPerBeat
      onBeat?.(beat)
      if (beat >= endBeat + 0.25) {
        playbackStop = null
        resolve()
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    playbackStop = () => {
      cancelAnimationFrame(raf)
      voices.forEach((v) => v.stop())
      playbackStop = null
      resolve()
    }
  })
}

export function stopSongPlayback(): void {
  playbackStop?.()
}

export function isSongPlaying(): boolean {
  return playbackStop !== null
}

/** A short happy arpeggio for finishing a step. */
export function celebrate(): void {
  const c = ensureContext()
  if (!c) return
  const t = c.currentTime + 0.02
  ;[72, 76, 79, 84].forEach((midi, i) => {
    const v = startVoice(midi, 70, t + i * 0.09)
    v?.stop(t + i * 0.09 + 0.35)
  })
}

/** A gentle low "bonk" for a wrong key in the games (not used while playing songs). */
export function wrongTone(): void {
  const c = ensureContext()
  if (!c || !master) return
  const t = c.currentTime
  const osc = c.createOscillator()
  const g = c.createGain()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(220, t)
  osc.frequency.exponentialRampToValueAtTime(140, t + 0.18)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(0.12 * audioSettings.synthVolume, t + 0.01)
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22)
  osc.connect(g).connect(master)
  osc.start(t)
  osc.stop(t + 0.25)
}
