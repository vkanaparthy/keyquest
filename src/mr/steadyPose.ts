import { Vector3 } from 'three'

/** Averaging time for the tracked pose. */
const SMOOTH_MS = 5000
/** The overlay only moves once the averaged pose is this far from where it's drawn. */
const MOVE_M = 0.0025
const TURN_RAD = 0.003
/** A change this big isn't noise (the view was recentred, or tracking recovered)... */
const JUMP_M = 0.03
const JUMP_RAD = 0.05
/** ...if it lasts this long. */
const JUMP_MS = 300

export interface SteadyPose {
  origin: Vector3
  /** Heading of the keyboard's right-hand direction, in radians. */
  heading: number
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

export const headingOf = (right: Vector3) => Math.atan2(-right.z, right.x)
export const rightOf = (heading: number): [number, number, number] => [Math.cos(heading), 0, -Math.sin(heading)]

/**
 * Holds the overlay still on the piano. The headset keeps re-estimating where an anchor is, and
 * the estimate trembles by a few millimetres; following it directly makes the overlay shake. This
 * averages the estimates and reports a new pose only when the piano's position really changed.
 */
export class PoseSteadier {
  private mean: SteadyPose | null = null
  private last = 0
  private jumpSince: number | null = null

  reset(): void {
    this.mean = null
    this.jumpSince = null
  }

  /** Feeds one estimate; returns the pose to draw at, or null to leave the overlay where it is. */
  update(now: number, origin: Vector3, heading: number, shown: SteadyPose): SteadyPose | null {
    if (!this.mean) {
      this.mean = { origin: shown.origin.clone(), heading: shown.heading }
      this.last = now
    }
    const mean = this.mean
    const away = origin.distanceTo(mean.origin) > JUMP_M || Math.abs(wrap(heading - mean.heading)) > JUMP_RAD
    if (away) {
      this.jumpSince ??= now
      this.last = now
      if (now - this.jumpSince < JUMP_MS) return null
      this.jumpSince = null
      this.mean = { origin: origin.clone(), heading }
      return { origin: origin.clone(), heading }
    }
    this.jumpSince = null
    const k = 1 - Math.exp(-Math.min(100, now - this.last) / SMOOTH_MS)
    this.last = now
    mean.origin.lerp(origin, k)
    mean.heading = wrap(mean.heading + wrap(heading - mean.heading) * k)
    if (mean.origin.distanceTo(shown.origin) < MOVE_M && Math.abs(wrap(mean.heading - shown.heading)) < TURN_RAD) return null
    return { origin: mean.origin.clone(), heading: mean.heading }
  }
}
