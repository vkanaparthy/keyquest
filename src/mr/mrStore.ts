import { create } from 'zustand'
import { Vector3 } from 'three'
import { MAX_WHITE_WIDTH, MIN_WHITE_WIDTH, whitesToTop, type CalibrationPoint, type KeyboardFrame } from './keyboardFrame'
import { hasAnchorRecord, updateAnchorParams } from './keyboardAnchor'

/** restoring: looking for the anchor saved last time; low/high/middle: the three calibration presses. */
export type CalibrationPhase = 'restoring' | 'low' | 'high' | 'middle' | 'ready'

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
  /** The keyboard as measured from the two end presses, waiting for the middle one. */
  ends: { frame: KeyboardFrame; highMidi: number } | null
  frame: KeyboardFrame | null
  /** While re-aligning: where the piano was a moment ago, so the instructions can appear there. */
  previous: KeyboardFrame | null
  /** Last frame from a previous session (valid only if the headset origin didn't move). */
  saved: KeyboardFrame | null
  calibrationNote: string | null
  /** Set after a successful calibration: AnchorManager creates and saves an anchor for it. */
  anchorPending: boolean
  /** New XR session: restore last time's anchor if there is one, otherwise calibrate. */
  startSession: () => void
  /** Go to calibration step 1, with an optional message. */
  beginCalibration: (note: string | null) => void
  /** Calibration succeeded: place the overlay and ask for an anchor to be saved. */
  calibrated: (frame: KeyboardFrame, note: string) => void
  /** The saved anchor was found: place the overlay on it. */
  restored: (frame: KeyboardFrame) => void
  /** The anchor's pose was refined by tracking (no save, no phase change). */
  trackFrame: (frame: KeyboardFrame) => void
  clearAnchorPending: () => void
  /** True while Adjust overlay is open: tracking must not move the overlay under the adjustments. */
  adjusting: boolean
  setAdjusting: (on: boolean) => void
  setLow: (point: CalibrationPoint) => void
  setEnds: (frame: KeyboardFrame, highMidi: number) => void
  setFrame: (frame: KeyboardFrame, note?: string | null) => void
  restartCalibration: () => void
  nudge: (axis: 0 | 1 | 2, meters: number) => void
  /** Changes the fine adjustments and remembers them for next time. */
  adjust: (change: Partial<Pick<KeyboardFrame, 'nudge' | 'yaw' | 'whiteWidth'>>) => void
  /** Turns the overlay about the reference key, moving the right end this far (+ = away from the player). */
  swingEnd: (meters: number) => void
  /** Widens (+) or narrows every key, moving the right end this far; the reference key stays put. */
  stretchEnd: (meters: number) => void
  setCalibrationNote: (note: string | null) => void
}

export const useMRStore = create<MRState>()((set, get) => ({
  phase: 'low',
  low: null,
  ends: null,
  frame: null,
  previous: null,
  saved: loadSaved(),
  calibrationNote: null,
  anchorPending: false,
  startSession: () =>
    set({ phase: hasAnchorRecord() ? 'restoring' : 'low', low: null, ends: null, frame: null, previous: null, calibrationNote: null, anchorPending: false }),
  beginCalibration: (note) => set({ phase: 'low', low: null, ends: null, frame: null, previous: null, calibrationNote: note, anchorPending: false }),
  calibrated: (frame, note) => {
    get().setFrame(frame, note)
    set({ anchorPending: true })
  },
  restored: (frame) =>
    set({ frame, phase: 'ready', low: null, calibrationNote: 'Found your piano from last time. If the glow is off, press Re-align.' }),
  trackFrame: (frame) => set({ frame }),
  clearAnchorPending: () => set({ anchorPending: false }),
  adjusting: false,
  setAdjusting: (on) => {
    const { frame, phase } = get()
    // Afterwards, anchor the piano again where the overlay was just matched to it. The old anchor
    // may have drifted meanwhile, and following it again would undo the adjustment.
    if (!on && phase === 'ready' && frame && !frame.standIn) set({ adjusting: false, anchorPending: true })
    else set({ adjusting: on })
  },
  setLow: (point) => set({ low: point, phase: 'high', calibrationNote: null }),
  // The panel can now stand by the piano for the last step.
  setEnds: (frame, highMidi) => set({ ends: { frame, highMidi }, previous: frame, phase: 'middle', calibrationNote: null }),
  setFrame: (frame, note = null) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(frame))
    } catch {
      // storage unavailable: calibration still works for this session
    }
    set({ frame, saved: frame, phase: 'ready', calibrationNote: note })
  },
  restartCalibration: () => set({ phase: 'low', low: null, ends: null, previous: get().frame ?? get().previous, frame: null, calibrationNote: null, anchorPending: false }),
  adjust: (change) => {
    const frame = get().frame
    if (!frame) return
    const next = { ...frame, ...change }
    get().setFrame(next, get().calibrationNote)
    updateAnchorParams(next)
  },
  nudge: (axis, meters) => {
    const frame = get().frame
    if (!frame) return
    const nudge = [...frame.nudge] as [number, number, number]
    nudge[axis] = Math.round((nudge[axis] + meters) * 1000) / 1000
    get().adjust({ nudge })
  },
  swingEnd: (meters) => {
    const frame = get().frame
    if (!frame) return
    const yaw = (frame.yaw ?? 0) + meters / (whitesToTop(frame) * frame.whiteWidth)
    get().adjust({ yaw: Math.round(yaw * 1e5) / 1e5 })
  },
  stretchEnd: (meters) => {
    const frame = get().frame
    if (!frame) return
    const width = frame.whiteWidth + meters / whitesToTop(frame)
    get().adjust({ whiteWidth: Math.min(MAX_WHITE_WIDTH, Math.max(MIN_WHITE_WIDTH, width)) })
  },
  setCalibrationNote: (note) => set({ calibrationNote: note }),
}))
