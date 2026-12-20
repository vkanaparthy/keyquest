/**
 * Remembers where the piano is between sessions with a WebXR persistent anchor.
 *
 * The headset's coordinate system changes every session, so saving raw positions doesn't work.
 * Instead, after calibration an anchor is created at the lowest key (oriented along the keys) and
 * the headset keeps it locked to that spot in the room. Its persistent handle (a string) is saved
 * here, together with the parts of the keyboard frame that are not a position: key width,
 * reference key, and the Adjust overlay nudges. Next session the anchor is restored from the
 * handle and the overlay is rebuilt on it.
 *
 * Meta Quest Browser allows 8 persistent anchors per site; they are lost when site data is
 * cleared, and don't persist in private browsing.
 */

import type { KeyboardFrame } from './keyboardFrame'

const STORAGE_KEY = 'keyquest-mr-anchor-v1'

export interface AnchorRecord {
  handle: string
  whiteWidth: number
  refMidi: number
  nudge: [number, number, number]
  yaw: number
}

export function loadAnchorRecord(): AnchorRecord | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const rec = JSON.parse(raw) as Partial<AnchorRecord>
    if (typeof rec.handle !== 'string' || typeof rec.whiteWidth !== 'number' || typeof rec.refMidi !== 'number') return null
    return {
      handle: rec.handle,
      whiteWidth: rec.whiteWidth,
      refMidi: rec.refMidi,
      nudge: Array.isArray(rec.nudge) && rec.nudge.length === 3 ? (rec.nudge as [number, number, number]) : [0, 0, 0],
      yaw: typeof rec.yaw === 'number' ? rec.yaw : 0,
    }
  } catch {
    return null
  }
}

export function saveAnchorRecord(record: AnchorRecord): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(record))
  } catch {
    // storage unavailable: the placement just won't be remembered
  }
}

/** Keeps the saved nudges in step with Adjust overlay, without touching the anchor itself. */
export function updateAnchorParams(frame: KeyboardFrame): void {
  if (frame.standIn) return
  const rec = loadAnchorRecord()
  if (!rec) return
  saveAnchorRecord({ ...rec, whiteWidth: frame.whiteWidth, refMidi: frame.refMidi, nudge: frame.nudge, yaw: frame.yaw ?? 0 })
}

export function hasAnchorRecord(): boolean {
  return loadAnchorRecord() !== null
}
