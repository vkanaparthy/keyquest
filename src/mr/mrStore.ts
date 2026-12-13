import { create } from 'zustand'
import { Vector3 } from 'three'
import type { CalibrationPoint, KeyboardFrame } from './keyboardFrame'

export type CalibrationPhase = 'low' | 'high' | 'ready'

/** Latest fingertip positions from hand tracking (world space), written every XR frame. */
export const handTips: { left: Vector3 | null; right: Vector3 | null; updated: number } = {
  left: null,
  right: null,
  updated: 0,
}

/** One frame of fingertip tracking, kept for a short while (see tipHistory). */
export interface TipSample {
  t: number
  left: Vector3 | null
  right: Vector3 | null
}

/**
 * The last ~0.8 s of fingertip samples, oldest first. A key press reaches the app some time
 * after the finger hit the key (Bluetooth MIDI, and the Wi-Fi relay in development), so
 * calibration looks back through this history for the moment the finger bottomed out
 * instead of using wherever the finger is when the note arrives.
 */
export const tipHistory: TipSample[] = []
const TIP_HISTORY_MS = 800

export function recordTips(t: number, left: Vector3 | null, right: Vector3 | null): void {
  tipHistory.push({ t, left, right })
  while (tipHistory.length > 0 && t - tipHistory[0].t > TIP_HISTORY_MS) tipHistory.shift()
}

/** The user's head in world space, written every frame. */
export const headPose = { position: new Vector3(0, 1.6, 0), forward: new Vector3(0, 0, -1) }

const STORAGE_KEY = 'keyquest-mr-frame'

function loadSaved(): KeyboardFrame | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as KeyboardFrame) : null
  } catch {
    return null
  }
}

interface MRState {
  phase: CalibrationPhase
  low: CalibrationPoint | null
  frame: KeyboardFrame | null
  /** Last frame from a previous session (valid only if the headset origin didn't move). */
  saved: KeyboardFrame | null
  calibrationNote: string | null
  setLow: (point: CalibrationPoint) => void
  setFrame: (frame: KeyboardFrame, note?: string | null) => void
  restartCalibration: () => void
  nudge: (axis: 0 | 1 | 2, meters: number) => void
  /** Turns the overlay about the lowest key (radians, + swings the right end away). */
  turn: (radians: number) => void
  setCalibrationNote: (note: string | null) => void
}

export const useMRStore = create<MRState>()((set, get) => ({
  phase: 'low',
  low: null,
  frame: null,
  saved: loadSaved(),
  calibrationNote: null,
  setLow: (point) => set({ low: point, phase: 'high', calibrationNote: null }),
  setFrame: (frame, note = null) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(frame))
    } catch {
      // storage unavailable: calibration still works for this session
    }
    set({ frame, saved: frame, phase: 'ready', calibrationNote: note })
  },
  restartCalibration: () => set({ phase: 'low', low: null, frame: null, calibrationNote: null }),
  nudge: (axis, meters) => {
    const frame = get().frame
    if (!frame) return
    const nudge = [...frame.nudge] as [number, number, number]
    nudge[axis] = Math.round((nudge[axis] + meters) * 1000) / 1000
    get().setFrame({ ...frame, nudge }, get().calibrationNote)
  },
  turn: (radians) => {
    const frame = get().frame
    if (!frame) return
    const yaw = Math.round(((frame.yaw ?? 0) + radians) * 10000) / 10000
    get().setFrame({ ...frame, yaw }, get().calibrationNote)
  },
  setCalibrationNote: (note) => set({ calibrationNote: note }),
}))
