import { Matrix4, Quaternion, Vector3 } from 'three'
import { PIANO_HIGH, isBlackKey, pitchClass } from '../music/theory'

/**
 * Where the real piano is, in headset (world) coordinates.
 *
 * Local keyboard space used by everything drawn on the piano:
 *   x = along the keys, to the player's right (0 = centre of the reference key)
 *   y = up (0 = top surface of the white keys)
 *   z = toward the player (0 = where the fingertip pressed, about 3 cm behind the front edge)
 */
export interface KeyboardFrame {
  origin: [number, number, number]
  right: [number, number, number]
  /** Width of one white key in meters (a standard piano is about 0.0235 m). */
  whiteWidth: number
  /** MIDI note whose centre is at local x = 0. Always a white key. */
  refMidi: number
  /** Fine adjustment in local meters (x right, y up, z toward player). */
  nudge: [number, number, number]
  /**
   * Fine turn in radians about the vertical axis through the reference (lowest) key, so the
   * left end stays put and the right end swings toward or away from the player.
   */
  yaw?: number
  /** True for the stand-in keyboard (no real piano lined up): virtual keys are drawn. */
  standIn?: boolean
}

/** White keys below this note within its octave: C=0, D=1, E=2, F=3, G=4, A=5, B=6. */
const WHITES_BELOW_PC = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6]

/** Number of white keys below `midi` across the whole MIDI range. */
export function whitesBelow(midi: number): number {
  return Math.floor(midi / 12) * 7 + WHITES_BELOW_PC[pitchClass(midi)]
}

/** White keys from the reference key up to the top of a full piano. */
export function whitesToTop(frame: KeyboardFrame): number {
  return Math.max(7, whitesBelow(PIANO_HIGH) - whitesBelow(frame.refMidi))
}

/** White keys outside this range (meters) aren't a real piano's. */
export const MIN_WHITE_WIDTH = 0.019
export const MAX_WHITE_WIDTH = 0.028

/** Black keys sit a little off-centre between their white neighbours, like on a real piano. */
const BLACK_NUDGE: Record<number, number> = { 1: -0.12, 3: 0.12, 6: -0.14, 8: 0, 10: 0.14 }

/** Key geometry in local keyboard space. */
export const KEY = {
  /** White key: from just in front of the press point to the back. */
  whiteFrontZ: 0.035,
  whiteBackZ: -0.115,
  blackFrontZ: -0.02,
  blackBackZ: -0.115,
  blackTopY: 0.012,
  /** The falling-note "waterfall" stands just behind the keys. */
  waterfallZ: -0.135,
  hitLineY: 0.025,
} as const

export function keyCenterX(frame: KeyboardFrame, midi: number): number {
  const w = frame.whiteWidth
  const ref = whitesBelow(frame.refMidi)
  if (!isBlackKey(midi)) return (whitesBelow(midi) - ref) * w
  // A black key sits on the boundary after the white key below it.
  return (whitesBelow(midi - 1) - ref + 0.5) * w + (BLACK_NUDGE[pitchClass(midi)] ?? 0) * w * 0.55
}

export function keyWidth(frame: KeyboardFrame, midi: number): number {
  return isBlackKey(midi) ? frame.whiteWidth * 0.52 : frame.whiteWidth * 0.86
}

/**
 * Width of a glow, lane or falling note: narrower than the key, so being a few millimetres out
 * (hand tracking and the camera view both are, at times) never spills onto the key beside it.
 */
export function markWidth(frame: KeyboardFrame, midi: number): number {
  return isBlackKey(midi) ? frame.whiteWidth * 0.42 : frame.whiteWidth * 0.58
}

const UP = new Vector3(0, 1, 0)

/** How far (meters, + = right) the overlay must move for `midi`'s key to be centred under a fingertip. */
export function snapOffset(frame: KeyboardFrame, tip: Vector3, midi: number): number {
  return toKeyboard(frame, tip).x - keyCenterX(frame, midi)
}

/** A world position in the keyboard's local space (nudge included). */
export function toKeyboard(frame: KeyboardFrame, point: Vector3): Vector3 {
  const { position, quaternion } = frameTransform(frame)
  return point.clone().sub(position).applyQuaternion(quaternion.invert())
}

/** World position and rotation for the keyboard's local space (nudge included). */
export function frameTransform(frame: KeyboardFrame): { position: Vector3; quaternion: Quaternion } {
  const right = new Vector3(...frame.right).setY(0).normalize()
  if (frame.yaw) right.applyAxisAngle(UP, frame.yaw)
  const toward = new Vector3().crossVectors(right, UP).normalize()
  const quaternion = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right, UP, toward))
  const position = new Vector3(...frame.origin)
    .addScaledVector(right, frame.nudge[0])
    .addScaledVector(UP, frame.nudge[1])
    .addScaledVector(toward, frame.nudge[2])
  return { position, quaternion }
}

/** The index-tip joint sits about this far above the surface the finger pad touches. */
const FINGER_PAD = 0.008
/**
 * Calibration samples the fingertip at its lowest point, with the key pressed down. A piano
 * key's front edge dips about this much, so the resting key surface is this much higher.
 */
const KEY_DIP = 0.009

export interface CalibrationPoint {
  position: Vector3
  midi: number
}

export interface FrameResult {
  frame: KeyboardFrame
  /** Measured white-key width in millimetres, for a sanity check. */
  whiteWidthMm: number
  plausible: boolean
}

/** Builds the keyboard frame from two fingertip presses on white keys, low then high. */
export function frameFromPresses(low: CalibrationPoint, high: CalibrationPoint): FrameResult | null {
  const whites = whitesBelow(high.midi) - whitesBelow(low.midi)
  if (whites < 7) return null
  const horizontal = new Vector3().subVectors(high.position, low.position).setY(0)
  const length = horizontal.length()
  if (length < 0.05) return null
  const whiteWidth = length / whites
  const right = horizontal.normalize()
  const y = (low.position.y + high.position.y) / 2 - FINGER_PAD + KEY_DIP
  const frame: KeyboardFrame = {
    origin: [low.position.x, y, low.position.z],
    right: [right.x, 0, right.z],
    whiteWidth,
    refMidi: low.midi,
    nudge: [0, 0, 0],
  }
  const mm = whiteWidth * 1000
  return { frame, whiteWidthMm: Math.round(mm * 10) / 10, plausible: whiteWidth > MIN_WHITE_WIDTH && whiteWidth < MAX_WHITE_WIDTH }
}

/** Standard white-key pitch: an octave is 164 to 165 mm on nearly every full-size piano. */
const STANDARD_WHITE = 0.0235
const STANDARD_SPREAD = 0.00015
/**
 * Further from standard than this, it's a keyboard with other keys: believe the measurement. Kept
 * wide because one full-size piano has measured anything from 22.9 to 24.4 mm.
 */
const STANDARD_RANGE = 0.0013
/** How far out a fingertip reading can be at the ends, where you reach and turn your head. */
const END_PRESS_ERROR = 0.03

/**
 * Third press, near the middle. Readings at the far ends can be a centimetre or two out, while
 * those in front of you are good to a few millimetres, and the middle is where the music is. So
 * this press decides where the keys are; the ends decide only their direction and width.
 */
export function refineWithMiddle(ends: KeyboardFrame, highMidi: number, middle: CalibrationPoint): { frame: KeyboardFrame; shift: number } {
  const right = new Vector3(...ends.right)
  const shift = snapOffset(ends, middle.position, middle.midi)

  // Average the measured width with the standard one, each trusted by how accurate it is.
  const span = whitesBelow(highMidi) - whitesBelow(ends.refMidi)
  const measuredVar = (END_PRESS_ERROR * Math.SQRT2 / span) ** 2
  const trust = STANDARD_SPREAD ** 2 / (STANDARD_SPREAD ** 2 + measuredVar)
  const standard = Math.abs(ends.whiteWidth - STANDARD_WHITE) < STANDARD_RANGE
  const whiteWidth = standard ? STANDARD_WHITE + (ends.whiteWidth - STANDARD_WHITE) * trust : ends.whiteWidth

  const origin = middle.position.clone().addScaledVector(right, -(whitesBelow(middle.midi) - whitesBelow(ends.refMidi)) * whiteWidth)
  // Fingers land nearer or farther along each key, so depth is shared with the line through the ends.
  const toward = new Vector3().crossVectors(right, UP)
  origin.addScaledVector(toward, -toKeyboard(ends, middle.position).z / 2)
  origin.y = middle.position.y - FINGER_PAD + KEY_DIP
  return { frame: { ...ends, origin: [origin.x, origin.y, origin.z], whiteWidth }, shift }
}

/**
 * A stand-in keyboard placed in front of the user (no calibration). Used to try the
 * scene without a piano, and in the desktop emulator. Middle C is straight ahead.
 */
export function frameInFrontOf(head: Vector3, headForward: Vector3): KeyboardFrame {
  const forward = headForward.clone().setY(0)
  if (forward.lengthSq() < 1e-4) forward.set(0, 0, -1)
  forward.normalize()
  const right = new Vector3(-forward.z, 0, forward.x)
  const whiteWidth = 0.0235
  const centre = head.clone().addScaledVector(forward, 0.45)
  centre.y = head.y - 0.6
  const origin = centre.clone()
  return {
    origin: [origin.x, origin.y, origin.z],
    right: [right.x, 0, right.z],
    whiteWidth,
    refMidi: 60,
    nudge: [0, 0, 0],
    standIn: true,
  }
}
