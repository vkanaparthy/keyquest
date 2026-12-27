import type { Vector3 } from 'three'
import { RELAY_AVAILABLE } from '../services/input'
import type { KeyboardFrame } from './keyboardFrame'

/**
 * Development only: sends a few numbers from the headset to the dev server, which writes them to
 * headset.log, so a shaking or misplaced overlay can be measured. Shipped builds send nothing.
 */
export function sendDiag(data: Record<string, unknown>): void {
  if (RELAY_AVAILABLE) import.meta.hot?.send('keyquest:diag', data)
}

const REPORT_MS = 5000
const mm = (m: number) => Math.round(m * 10000) / 10

/** Sums up frame rate, anchor wobble and overlay moves every few seconds. */
export class DiagRecorder {
  /** Times the overlay was moved to follow the anchor. */
  moves = 0
  private since = 0
  private last = 0
  private frames = 0
  private slow = 0
  private min: number[] | null = null
  private max: number[] | null = null

  anchor(p: Vector3): void {
    const a = p.toArray()
    this.min = this.min ? this.min.map((v, i) => Math.min(v, a[i])) : a
    this.max = this.max ? this.max.map((v, i) => Math.max(v, a[i])) : a
  }

  frame(now: number, frame: KeyboardFrame | null, targetRate?: number): void {
    if (now - this.last > 1000) this.restart(now) // first frame, or the headset was off
    else {
      this.frames++
      if (now - this.last > 1500 / (targetRate ?? 72)) this.slow++
    }
    this.last = now
    if (now - this.since < REPORT_MS) return
    const { min, max } = this
    sendDiag({
      kind: 'steady',
      fps: Math.round((this.frames * 1000) / (now - this.since)),
      targetFps: targetRate ?? null,
      slowFrames: this.slow,
      anchorWobbleMm: min && max ? max.map((v, i) => mm(v - min[i])) : null,
      overlayMoves: this.moves,
      whiteWidthMm: frame ? Math.round(frame.whiteWidth * 1e5) / 100 : null,
      nudgeMm: frame ? frame.nudge.map(mm) : null,
      yawDeg: frame ? Math.round(((frame.yaw ?? 0) * 18000) / Math.PI) / 100 : null,
      standIn: frame?.standIn ?? false,
    })
    this.restart(now)
  }

  private restart(now: number): void {
    this.since = now
    this.last = now
    this.frames = 0
    this.slow = 0
    this.moves = 0
    this.min = null
    this.max = null
  }
}
