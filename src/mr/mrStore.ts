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
  setCalibrationNote: (note) => set({ calibrationNote: note }),
}))
