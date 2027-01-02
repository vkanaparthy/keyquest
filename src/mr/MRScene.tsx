import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { RoundedBox } from '@react-three/drei'
import { useXR } from '@react-three/xr'
import { BufferGeometry, CanvasTexture, Color, DoubleSide, Float32BufferAttribute, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, Quaternion, SRGBColorSpace, Vector3 } from 'three'
import { findStep, nextStepId } from '../content/lessons'
import { newReadingStepId, parseReadingStepId } from '../core/drills/reading'
import { PlaySession, type PlayResult } from '../engine/playSession'
import { useLiveScore } from '../engine/useLiveScore'
import { useInputState, useNoteEvents } from '../hooks'
import { celebrate, click, unlockAudio } from '../services/audio'
import { AI_AVAILABLE, coachFeedback, type CoachConfig, type CoachReply } from '../services/coach'
import { connectMidi, heldNotes, pianoHelp, pianoReady } from '../services/input'
import { PROVIDERS } from '../services/localAiClient'
import { PIANO_HIGH, PIANO_LOW, isBlackKey, letterName, noteName, pitchClass } from '../music/theory'
import type { Hand, PlayMode, Song, SongStep } from '../music/types'
import { GrandStaff, staffFontsReady } from '../notation/staff'
import { marksFor } from '../notation/marks'
import { UNLOCK_ALL, useAppStore, type SongViewStyle } from '../store/useAppStore'
import { DEFAULT_PANEL_COLORS, useSeason } from '../themes/seasons'
import { Button3D } from './Button3D'
import { SeasonScene } from './SeasonScene'
import { SHEET_HALF_W, SheetPages } from './SheetPages'
import { SongPicker } from './SongPicker'
import { useCardTexture } from './canvasTexture'
import { KEY, MAX_WHITE_WIDTH, MIN_WHITE_WIDTH, frameFromPresses, frameInFrontOf, frameTransform, keyCenterX, keyWidth, markWidth, refineWithMiddle, snapOffset, toKeyboard, whitesBelow, type KeyboardFrame } from './keyboardFrame'
import { handTips, headPose, recordTips, tipHistory, useMRStore } from './mrStore'
import { loadAnchorRecord, saveAnchorRecord } from './keyboardAnchor'
import { RELAY_AVAILABLE, type NoteEvent } from '../services/input'
import { PoseSteadier, headingOf, rightOf } from './steadyPose'
import { DiagRecorder, sendDiag } from './headsetDiag'

/** Decorative meshes ignore pointers (fingers and rays pass straight through them). */
const NO_RAYCAST = () => null
const ORIGIN = new Vector3(0, 0, 0)

const HAND_COLORS: Record<Hand, string> = { R: '#ff9f43', L: '#4aa8ff' }
const GOOD = '#3ddc97'
const WRONG = '#ff5d6c'
const HELD = '#b79cff'
/** Key outlines while lining up: a colour that shows on both white and black keys. */
const ALIGN_COLOR = '#00b8d4'
const METERS_PER_SECOND = 0.15
/** Length of the falling-note track. */
const WATERFALL_HEIGHT = 0.32
/**
 * The track starts right at the back of the keys and leans well back, so it carries on where the
 * keys end. Upright, notes high on it looked shifted by a key or more unless your head was
 * directly in front of them.
 */
const WATERFALL_BASE: [number, number, number] = [0, 0.006, KEY.whiteBackZ - 0.003]
const WATERFALL_LEAN = -Math.PI / 3
/** Bottom edge of the staff in the Both view, clear of the track behind it. */
const STAFF_BOTTOM_Y = 0.3

const SONG_VIEWS: Array<{ id: SongViewStyle; label: string }> = [
  { id: 'falling', label: 'Falling notes' },
  { id: 'both', label: 'Both' },
  { id: 'sheet', label: 'Sheet only' },
]
/** Sheet only, wait mode: how long to look for the key before it lights up. */
const HINT_AFTER_MS = 4000

/* ------------------------------------------------------------------ */
/* Trackers                                                           */
/* ------------------------------------------------------------------ */

const FINGERTIPS = ['thumb-tip', 'index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'] as const
/** Development only: recent positions of all ten fingertips, for the headset log. */
const allTips: Array<{ t: number; tips: Array<Vector3 | null> }> = []

function lowestTips(event: NoteEvent): Array<Vector3 | null> {
  const from = performance.now() - (event.source === 'remote' ? LOOKBACK_REMOTE_MS : LOOKBACK_LOCAL_MS)
  const out = new Array<Vector3 | null>(10).fill(null)
  for (const { t, tips } of allTips) {
    if (t >= from) tips.forEach((p, i) => p && (!out[i] || p.y < out[i].y) && (out[i] = p))
  }
  return out
}

/** Copies head pose and index fingertips into module refs every frame. */
function Trackers() {
  const refSpace = useXR((s) => s.originReferenceSpace)
  const session = useXR((s) => s.session)
  useFrame((state, _delta, frame?: XRFrame) => {
    state.camera.getWorldPosition(headPose.position)
    state.camera.getWorldDirection(headPose.forward)
    if (!frame || !refSpace || !session) return
    let left: Vector3 | null = null
    let right: Vector3 | null = null
    const tips = new Array<Vector3 | null>(10).fill(null)
    for (const source of session.inputSources) {
      const hand = source.hand
      if (!hand) continue
      if (RELAY_AVAILABLE && frame.getJointPose) {
        FINGERTIPS.forEach((name, i) => {
          const space = hand.get(name)
          const p = space && frame.getJointPose!(space, refSpace)?.transform.position
          if (p) tips[i + (source.handedness === 'left' ? 0 : 5)] = new Vector3(p.x, p.y, p.z)
        })
      }
      const joint = hand.get('index-finger-tip')
      if (!joint || !frame.getJointPose) continue
      const pose = frame.getJointPose(joint, refSpace)
      if (!pose) continue
      const p = new Vector3(pose.transform.position.x, pose.transform.position.y, pose.transform.position.z)
      if (source.handedness === 'left') left = p
      else right = p
    }
    handTips.left = left
    handTips.right = right
    const now = performance.now()
    if (RELAY_AVAILABLE) {
      allTips.push({ t: now, tips })
      while (now - allTips[0].t > 800) allTips.shift()
    }
    if (left || right) {
      handTips.updated = now
      recordTips(now, left, right)
    }
  })
  return null
}

/**
 * Where each hand's index fingertip was when the key went down.
 *
 * The note can arrive well after the press: Bluetooth MIDI adds delay, and in development the
 * Wi-Fi relay stamps notes with their arrival time. So look back through the recent tip history
 * (longer for relayed notes) and, for each tracked hand, take its lowest point (the key bottoming
 * out) and how far it travelled down. The caller decides which hand pressed.
 */
const LOOKBACK_LOCAL_MS = 250
const LOOKBACK_REMOTE_MS = 600
const MIN_PRESS_TRAVEL = 0.006

interface PressCandidate {
  position: Vector3
  travel: number
  pressing: boolean
}

function pressCandidates(event: NoteEvent): PressCandidate[] {
  const now = performance.now()
  if (now - handTips.updated > 400) return []
  const remote = event.source === 'remote'
  // Local MIDI timestamps are accurate; relayed ones are the arrival time.
  const end = remote ? now : Math.min(now, event.time + 40)
  const start = end - (remote ? LOOKBACK_REMOTE_MS : LOOKBACK_LOCAL_MS)
  const out: PressCandidate[] = []
  for (const hand of ['left', 'right'] as const) {
    let lowest: Vector3 | null = null
    let highestY = -Infinity
    for (const sample of tipHistory) {
      if (sample.t < start || sample.t > end) continue
      const p = sample[hand]
      if (!p) continue
      if (!lowest || p.y < lowest.y) lowest = p
      if (p.y > highestY) highestY = p.y
    }
    if (!lowest) continue
    const travel = highestY - lowest.y
    out.push({ position: lowest.clone(), travel, pressing: travel >= MIN_PRESS_TRAVEL })
  }
  // Prefer hands that actually moved down; if none did (a slow, held press), keep them all.
  const pressing = out.filter((c) => c.pressing)
  return pressing.length ? pressing : out
}

/** The player's right, flat on the floor, from the current head direction. */
function headRight(): Vector3 {
  const f = headPose.forward
  const r = new Vector3(-f.z, 0, f.x)
  return r.lengthSq() < 1e-6 ? new Vector3(1, 0, 0) : r.normalize()
}

/** Typical white-key width, used to predict where the second press should be. */
const TYPICAL_WHITE_M = 0.0235

/* ------------------------------------------------------------------ */
/* Calibration                                                        */
/* ------------------------------------------------------------------ */

const mmText = (m: number) => (m * 1000).toFixed(2)

function CalibrationListener() {
  const phase = useMRStore((s) => s.phase)
  const low = useMRStore((s) => s.low)
  const ends = useMRStore((s) => s.ends)
  const setLow = useMRStore((s) => s.setLow)
  const setEnds = useMRStore((s) => s.setEnds)
  const calibrated = useMRStore((s) => s.calibrated)
  const setNote = useMRStore((s) => s.setCalibrationNote)
  const restart = useMRStore((s) => s.restartCalibration)

  const startOver = (why: string) => {
    restart()
    setNote(`${why} Let’s start again: press and hold the lowest white key.`)
  }

  useNoteEvents((event) => {
    if (event.type !== 'on' || (phase !== 'low' && phase !== 'high' && phase !== 'middle')) return
    if (isBlackKey(event.midi)) {
      setNote(`That was ${noteName(event.midi)}, a black key. Please press a white key.`)
      return
    }
    const candidates = pressCandidates(event)
    if (candidates.length === 0) {
      setNote('I can’t see your hands. Put the controllers down so hand tracking takes over, then press the key again.')
      return
    }
    const right = headRight()
    if (phase === 'low') {
      // The lowest key is at the far left: take the leftmost pressing fingertip.
      const pick = candidates.reduce((a, b) => (b.position.dot(right) < a.position.dot(right) ? b : a))
      setLow({ position: pick.position, midi: event.midi })
      return
    }
    if (phase === 'middle') {
      if (!ends) return
      const { frame, highMidi } = ends
      const apart = Math.min(whitesBelow(event.midi) - whitesBelow(frame.refMidi), whitesBelow(highMidi) - whitesBelow(event.midi))
      if (apart < 4) {
        setNote(`${noteName(event.midi)} is too near the end. Press a white key in the middle, in front of you.`)
        return
      }
      const offBy = (c: PressCandidate) => Math.abs(snapOffset(frame, c.position, event.midi))
      const pick = candidates.reduce((a, b) => (offBy(b) < offBy(a) ? b : a))
      if (offBy(pick) > MAX_SNAP) {
        setNote(`Your finger looked ${Math.round(offBy(pick) * 1000)} mm away from ${noteName(event.midi)}. Press it again, or start over if this keeps happening.`)
        return
      }
      const refined = refineWithMiddle(frame, highMidi, { position: pick.position, midi: event.midi })
      const mm = Math.round(refined.shift * 1000)
      sendDiag({ kind: 'lined-up', middle: noteName(event.midi), shiftMm: mm, endsWidthMm: mmText(frame.whiteWidth), widthMm: mmText(refined.frame.whiteWidth) })
      calibrated(refined.frame, `Lined up. ${mm === 0 ? 'All three presses agreed.' : `The middle key moved it ${Math.abs(mm)} mm to the ${mm > 0 ? 'right' : 'left'}.`} Use Adjust overlay for small fixes.`)
      return
    }
    if (!low) return
    if (event.midi <= low.midi) {
      setNote(`That key (${noteName(event.midi)}) is not to the right of ${noteName(low.midi)}. Press a key far to the right.`)
      return
    }
    // Take the fingertip whose distance from the first press best matches the expected span.
    const whites = whitesBelow(event.midi) - whitesBelow(low.midi)
    const expected = whites * TYPICAL_WHITE_M
    const flatDistance = (p: Vector3) => Math.hypot(p.x - low.position.x, p.z - low.position.z)
    const pick = candidates.reduce((a, b) =>
      Math.abs(flatDistance(b.position) - expected) < Math.abs(flatDistance(a.position) - expected) ? b : a,
    )
    if (Math.abs(pick.position.y - low.position.y) > 0.04) {
      startOver('The two presses were at very different heights, so hand tracking probably slipped.')
      return
    }
    const result = frameFromPresses(low, { position: pick.position, midi: event.midi })
    if (!result) {
      setNote('Those keys are too close together. Press a white key at least an octave further right.')
      return
    }
    // The keyboard must run left to right as you face it; otherwise a press was mis-read.
    // (Generous: you may be turned toward the right end while pressing it.)
    const facing = new Vector3(...result.frame.right).dot(right)
    if (facing < 0.25) {
      startOver('That came out backwards or at a steep angle.')
      return
    }
    if (!result.plausible) {
      startOver(`White keys measured ${result.whiteWidthMm} mm, but real ones are about 23 mm.`)
      return
    }
    setEnds(result.frame, event.midi)
  })

  return null
}

/**
 * Keeps its children (the calibration panel) in front of the player, facing them. It waits for
 * a real head pose before placing anything, then follows lazily: it stays put while you look at
 * it and glides back in front of you only when it drifts well out of view.
 */
function FollowHead({ children }: { children: React.ReactNode }) {
  const ref = useRef<Group>(null)
  const frames = useRef(0)
  const following = useRef(true)
  const v = useMemo(() => ({ head: new Vector3(), fwd: new Vector3(), target: new Vector3(), to: new Vector3() }), [])
  useFrame((state, delta) => {
    const group = ref.current
    if (!group) return
    frames.current += 1
    // The first frames of a session can still carry the 2D page's camera.
    if (frames.current < 4) return
    state.camera.getWorldPosition(v.head)
    state.camera.getWorldDirection(v.fwd)
    v.fwd.y = 0
    if (v.fwd.lengthSq() < 1e-4) return
    v.fwd.normalize()
    v.target.copy(v.head).addScaledVector(v.fwd, 0.6)
    v.target.y = v.head.y - 0.25
    if (!group.visible) {
      group.position.copy(v.target)
      group.visible = true
    } else {
      v.to.copy(group.position).sub(v.head).setY(0)
      const dist = v.to.length()
      const offAxis = dist > 1e-3 ? v.to.normalize().angleTo(v.fwd) : Math.PI
      if (offAxis > 0.75 || dist < 0.35 || dist > 1.0) following.current = true
      if (following.current) {
        group.position.lerp(v.target, 1 - Math.exp(-delta * 5))
        if (group.position.distanceTo(v.target) < 0.03) following.current = false
      }
    }
    // Always turn to face the player, so the panel can never show its back.
    const yaw = Math.atan2(v.head.x - group.position.x, v.head.z - group.position.z)
    let diff = yaw - group.rotation.y
    diff = Math.atan2(Math.sin(diff), Math.cos(diff))
    group.rotation.set(0, group.rotation.y + diff * (1 - Math.exp(-delta * 8)), 0)
  })
  return (
    <group ref={ref} visible={false}>
      {children}
    </group>
  )
}

function TipMarkers() {
  const phase = useMRStore((s) => s.phase)
  const low = useMRStore((s) => s.low)
  const leftRef = useRef<Mesh>(null)
  const rightRef = useRef<Mesh>(null)
  useFrame(() => {
    for (const [ref, tip] of [
      [leftRef, handTips.left],
      [rightRef, handTips.right],
    ] as const) {
      const mesh = ref.current
      if (!mesh) continue
      mesh.visible = phase !== 'ready' && tip !== null
      if (tip) mesh.position.copy(tip)
    }
  })
  return (
    <>
      <mesh ref={leftRef} raycast={NO_RAYCAST}>
        <sphereGeometry args={[0.006, 16, 16]} />
        <meshBasicMaterial color={HAND_COLORS.L} />
      </mesh>
      <mesh ref={rightRef} raycast={NO_RAYCAST}>
        <sphereGeometry args={[0.006, 16, 16]} />
        <meshBasicMaterial color={HAND_COLORS.R} />
      </mesh>
      {low && phase !== 'ready' && (
        <mesh position={low.position} raycast={NO_RAYCAST}>
          <sphereGeometry args={[0.01, 16, 16]} />
          <meshBasicMaterial color={GOOD} />
        </mesh>
      )}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Anchor: remember where the piano is between sessions               */
/* ------------------------------------------------------------------ */

const RESTORE_TIMEOUT_MS = 6000

/**
 * Saves a persistent anchor after each calibration, restores it at the start of the next session,
 * and keeps the overlay on it while you play (the headset refines an anchor's pose as it tracks).
 * Does nothing where anchors aren't supported (desktop preview, emulator, private browsing).
 */
function AnchorManager() {
  const session = useXR((s) => s.session)
  const refSpace = useXR((s) => s.originReferenceSpace)
  const anchorRef = useRef<XRAnchor | null>(null)
  const saving = useRef(false)
  const restoreTried = useRef(false)
  const steadier = useRef(new PoseSteadier())
  const diag = useRef(new DiagRecorder())
  const v = useMemo(() => ({ q: new Quaternion(), right: new Vector3(), origin: new Vector3() }), [])

  // Start of a session: look for last time's anchor.
  useEffect(() => {
    if (!session || restoreTried.current || useMRStore.getState().phase !== 'restoring') return
    restoreTried.current = true
    const record = loadAnchorRecord()
    const giveUp = (note: string | null) => {
      if (useMRStore.getState().phase === 'restoring') useMRStore.getState().beginCalibration(note)
    }
    if (!record || !session.restorePersistentAnchor) {
      giveUp(null)
      return
    }
    let done = false
    const timer = window.setTimeout(() => {
      done = true
      giveUp('I couldn’t find your piano from last time. Let’s line up again.')
    }, RESTORE_TIMEOUT_MS)
    session
      .restorePersistentAnchor(record.handle)
      .then((anchor) => {
        if (done || useMRStore.getState().phase !== 'restoring') {
          anchor.delete()
          return
        }
        anchorRef.current = anchor // placed on the first frame it's located (below)
      })
      .catch(() => {
        window.clearTimeout(timer)
        done = true
        giveUp('Your saved piano position wasn’t available. Let’s line up again.')
      })
    return () => window.clearTimeout(timer)
  }, [session])

  // Where fingers land compared with the drawn keys, for the development log.
  useNoteEvents((event) => {
    const { frame, phase } = useMRStore.getState()
    if (!RELAY_AVAILABLE || event.type !== 'on' || phase !== 'ready' || !frame || frame.standIn) return
    // [right of the key's centre, above the drawn key surface, toward the player from the press point]
    const from = (p: Vector3) => {
      const local = toKeyboard(frame, p)
      return [local.x - keyCenterX(frame, event.midi), local.y, local.z].map((m) => Math.round(m * 1000))
    }
    sendDiag({
      kind: 'press',
      note: noteName(event.midi),
      source: event.source,
      indexTipOffsetMm: pressCandidates(event).map((c) => from(c.position)),
      // Thumb to little finger, left hand then right: each one's lowest point around the press.
      tipsMm: lowestTips(event).map((p) => p && from(p)),
      headMm: from(headPose.position),
      view: useAppStore.getState().settings.songView,
    })
  })

  useFrame((_state, _delta, xrFrame?: XRFrame) => {
    if (!xrFrame || !refSpace || !session) return
    const st = useMRStore.getState()
    if (RELAY_AVAILABLE) diag.current.frame(performance.now(), st.frame, session.frameRate)

    // After calibration: replace the anchor with one at the newly measured lowest key.
    if (st.anchorPending && st.frame && !st.frame.standIn && !saving.current) {
      st.clearAnchorPending()
      const old = anchorRef.current
      anchorRef.current = null // don't let the old anchor move the new overlay
      steadier.current.reset()
      if (!xrFrame.createAnchor) {
        old?.delete()
        return
      }
      saving.current = true
      const calibratedFrame = st.frame
      const { position, quaternion } = frameTransform({ ...calibratedFrame, nudge: [0, 0, 0], yaw: 0 })
      xrFrame
        .createAnchor(
          new XRRigidTransform(
            { x: position.x, y: position.y, z: position.z },
            { x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w },
          ),
          refSpace,
        )
        .then(async (anchor) => {
          old?.delete()
          anchorRef.current = anchor
          const handle = await anchor.requestPersistentHandle?.().catch(() => undefined)
          if (!handle) return
          // Quest allows 8 persistent anchors per site: drop every older one.
          for (const other of session.persistentAnchors ?? []) {
            if (other !== handle) await session.deletePersistentAnchor?.(other).catch(() => undefined)
          }
          const latest = useMRStore.getState().frame ?? calibratedFrame
          saveAnchorRecord({
            handle,
            whiteWidth: latest.whiteWidth,
            refMidi: latest.refMidi,
            nudge: latest.nudge,
            yaw: latest.yaw ?? 0,
          })
        })
        .catch(() => undefined)
        .finally(() => {
          saving.current = false
        })
      return
    }

    // Follow the anchor.
    const anchor = anchorRef.current
    if (!anchor) return
    let pose: XRPose | undefined
    try {
      pose = xrFrame.getPose(anchor.anchorSpace, refSpace) ?? undefined
    } catch {
      return
    }
    if (!pose) return
    const { position: p, orientation: o } = pose.transform
    v.q.set(o.x, o.y, o.z, o.w)
    v.right.set(1, 0, 0).applyQuaternion(v.q).setY(0)
    if (v.right.lengthSq() < 1e-6) return
    v.right.normalize()
    v.origin.set(p.x, p.y, p.z)

    if (st.phase === 'restoring') {
      const record = loadAnchorRecord()
      if (!record) return
      st.restored({
        origin: [p.x, p.y, p.z],
        right: [v.right.x, 0, v.right.z],
        whiteWidth: record.whiteWidth,
        refMidi: record.refMidi,
        nudge: record.nudge,
        yaw: record.yaw,
      })
      return
    }
    const frame = st.frame
    if (st.phase !== 'ready' || !frame || frame.standIn) return
    if (RELAY_AVAILABLE) diag.current.anchor(v.origin)
    if (st.adjusting) {
      steadier.current.reset()
      return
    }
    const shown = { origin: new Vector3(...frame.origin), heading: headingOf(new Vector3(...frame.right)) }
    const next = steadier.current.update(performance.now(), v.origin, headingOf(v.right), shown)
    if (!next) return
    diag.current.moves++
    st.trackFrame({ ...frame, origin: next.origin.toArray(), right: rightOf(next.heading) })
  })

  return null
}

/* ------------------------------------------------------------------ */
/* Keys and waterfall (in keyboard space)                             */
/* ------------------------------------------------------------------ */

/** A handful of different labels, each used many times. */
const labelTextures = new Map<string, CanvasTexture>()

function useLabelTexture(text: string, color: string, bg: string | null): CanvasTexture {
  return useMemo(() => {
    const id = `${text}|${color}|${bg}`
    const cached = labelTextures.get(id)
    if (cached) return cached
    const canvas = document.createElement('canvas')
    canvas.width = 128
    canvas.height = 128
    const ctx = canvas.getContext('2d')!
    if (bg) {
      ctx.beginPath()
      ctx.arc(64, 64, 60, 0, Math.PI * 2)
      ctx.fillStyle = bg
      ctx.fill()
    }
    ctx.fillStyle = color
    ctx.font = `800 ${text.length > 2 ? 44 : 76}px Roboto, system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 64, 68)
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    labelTextures.set(id, texture)
    return texture
  }, [text, color, bg])
}

function FingerLabel({ finger, position }: { finger: number; position: [number, number, number] }) {
  const texture = useLabelTexture(String(finger), '#1b1630', 'rgba(255,255,255,0.95)')
  return (
    <mesh position={position} raycast={NO_RAYCAST}>
      <planeGeometry args={[0.016, 0.016]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} />
    </mesh>
  )
}

/** The note's letter, on its falling bar. */
function LetterLabel({ midi }: { midi: number }) {
  const texture = useLabelTexture(letterName(midi), '#1b1630', null)
  return (
    <mesh raycast={NO_RAYCAST}>
      <planeGeometry args={[0.018, 0.018]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} />
    </mesh>
  )
}

/** Name of a key, in front of it. */
function KeyName({ midi, frame }: { midi: number; frame: KeyboardFrame }) {
  const texture = useLabelTexture(noteName(midi), midi === 60 ? '#ff9f43' : 'rgba(255,255,255,0.85)', null)
  return (
    <mesh position={[keyCenterX(frame, midi), 0.003, KEY.whiteFrontZ + 0.012]} rotation={[-Math.PI / 2.6, 0, 0]} raycast={NO_RAYCAST}>
      <planeGeometry args={[0.03, 0.03]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} />
    </mesh>
  )
}

interface OverlayProps {
  frame: KeyboardFrame
  sessionRef: React.RefObject<PlaySession | null>
}

/** From this long before its beat, a key lights up fully: play it now. */
const DUE_BEATS = 0.12

/** `guide`: always light the next keys, only when the player is stuck, or never. */
function KeyGlows({ frame, sessionRef, guide }: OverlayProps & { guide: 'always' | 'stuck' | 'never' }) {
  const keys = useMemo(() => {
    const list: number[] = []
    for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) list.push(m)
    return list
  }, [])
  const meshes = useRef<Array<Mesh | null>>([])
  const color = useMemo(() => new Color(), [])

  useFrame(() => {
    const now = performance.now()
    const session = sessionRef.current
    const upcoming = new Map<number, Hand>()
    let due = new Set<number>()
    const guided = guide === 'always' || (guide === 'stuck' && (session?.stuckMs(now) ?? 0) > HINT_AFTER_MS)
    if (session && session.started && !session.finished && guided) {
      const set = session.upcomingMidis(session.waiting ? 0.01 : 0.6)
      due = session.upcomingMidis(DUE_BEATS)
      session.song.notes.forEach((n, i) => {
        if (set.has(n.midi) && session.judgements[i].status === 'pending') upcoming.set(n.midi, n.hand)
      })
    }
    keys.forEach((midi, i) => {
      const mesh = meshes.current[i]
      if (!mesh) return
      const material = mesh.material as MeshBasicMaterial
      const flash = session?.keyFlash.get(midi)
      const flashKind = flash && flash.until > now ? flash.kind : null
      const held = heldNotes.has(midi)
      const hand = upcoming.get(midi)
      let opacity = 0
      if (hand) {
        color.set(HAND_COLORS[hand])
        // Coming next is only a hint. Lit fully, it looked like the key for the note being played.
        opacity = !due.has(midi) ? 0.15 : session?.waiting ? 0.6 + 0.25 * Math.sin(now / 150) : 0.75
      }
      if (held) {
        color.set(flashKind === 'wrong' ? WRONG : flashKind === 'good' ? GOOD : HELD)
        opacity = 0.75
      } else if (flashKind) {
        color.set(flashKind === 'good' ? GOOD : WRONG)
        opacity = 0.7
      }
      material.color.copy(color)
      material.opacity = opacity
      mesh.visible = opacity > 0.01
    })
  })

  return (
    <>
      {keys.map((midi, i) => {
        const black = isBlackKey(midi)
        const front = black ? KEY.blackFrontZ : KEY.whiteFrontZ
        const back = black ? KEY.blackBackZ : KEY.whiteBackZ
        return (
          <mesh
            key={midi}
            ref={(m) => {
              meshes.current[i] = m
            }}
            position={[keyCenterX(frame, midi), (black ? KEY.blackTopY : 0) + 0.002, (front + back) / 2]}
            rotation={[-Math.PI / 2, 0, 0]}
            visible={false}
            raycast={NO_RAYCAST}
          >
            <planeGeometry args={[markWidth(frame, midi), front - back]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} side={DoubleSide} />
          </mesh>
        )
      })}
    </>
  )
}

/**
 * Shown while lining up: the edges of every key, to match with the gaps between the real ones.
 * The fill is light, so the real keys stay visible; C keys are filled a little more, to find your
 * place by. Two meshes for the whole keyboard.
 */
function KeyOutlines({ frame }: { frame: KeyboardFrame }) {
  const [edges, fill] = useMemo(() => {
    const T = 0.0014 // line thickness
    const lines: number[] = []
    const fills: number[] = []
    const rect = (out: number[], x0: number, x1: number, z0: number, z1: number, y: number) =>
      out.push(x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0)
    const half = frame.whiteWidth / 2
    for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) {
      const x = keyCenterX(frame, m)
      if (isBlackKey(m)) {
        const w = keyWidth(frame, m) / 2
        const y = KEY.blackTopY + 0.002
        rect(lines, x - w, x - w + T, KEY.blackBackZ, KEY.blackFrontZ, y)
        rect(lines, x + w - T, x + w, KEY.blackBackZ, KEY.blackFrontZ, y)
        rect(lines, x - w, x + w, KEY.blackFrontZ - T, KEY.blackFrontZ, y)
        continue
      }
      // The gap to the next white key. Beside a black key only its front part can be seen.
      const gapBack = isBlackKey(m + 1) ? KEY.blackFrontZ : KEY.whiteBackZ
      if (m === PIANO_LOW) rect(lines, x - half - T / 2, x - half + T / 2, KEY.whiteBackZ, KEY.whiteFrontZ, 0.002)
      rect(lines, x + half - T / 2, x + half + T / 2, gapBack, KEY.whiteFrontZ, 0.002)
      rect(lines, x - half, x + half, KEY.whiteFrontZ - T, KEY.whiteFrontZ, 0.002)
      if (pitchClass(m) === 0) rect(fills, x - half, x + half, KEY.blackFrontZ, KEY.whiteFrontZ, 0.0015)
    }
    return [lines, fills].map((points) => new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3)))
  }, [frame])
  useEffect(
    () => () => {
      edges.dispose()
      fill.dispose()
    },
    [edges, fill],
  )
  return (
    <>
      <mesh geometry={fill} raycast={NO_RAYCAST} frustumCulled={false}>
        <meshBasicMaterial color={ALIGN_COLOR} transparent opacity={0.22} depthWrite={false} side={DoubleSide} toneMapped={false} />
      </mesh>
      <mesh geometry={edges} raycast={NO_RAYCAST} frustumCulled={false}>
        <meshBasicMaterial color={ALIGN_COLOR} transparent opacity={0.95} depthWrite={false} side={DoubleSide} toneMapped={false} />
      </mesh>
    </>
  )
}

const STRETCH_BEATS = 8

function Waterfall({ frame, sessionRef }: OverlayProps) {
  const session = sessionRef.current
  const groupRefs = useRef<Array<Group | null>>([])
  const barRefs = useRef<Array<Mesh | null>>([])
  const letterRefs = useRef<Array<Group | null>>([])
  const materials = useMemo(
    () => ({
      R: new MeshBasicMaterial({ color: HAND_COLORS.R }),
      L: new MeshBasicMaterial({ color: HAND_COLORS.L }),
      hit: new MeshBasicMaterial({ color: GOOD, transparent: true, opacity: 0.6 }),
      missed: new MeshBasicMaterial({ color: '#6b6680', transparent: true, opacity: 0.5 }),
    }),
    [],
  )

  // Only the notes around the playhead get 3D objects: imported songs can have thousands.
  const [stretch, setStretch] = useState(0)
  const visible = useMemo(() => {
    if (!session) return []
    const from = stretch * STRETCH_BEATS
    const ahead = WATERFALL_HEIGHT / (METERS_PER_SECOND * session.secPerBeat)
    const to = from + STRETCH_BEATS + ahead + 1
    return session.song.notes.map((note, i) => ({ note, i })).filter(({ note }) => note.start < to && note.start + note.dur > from - 1)
  }, [session, stretch])

  useFrame(() => {
    const s = sessionRef.current
    if (!s) return
    const now = Math.floor(s.beat / STRETCH_BEATS)
    if (now !== stretch) setStretch(now)
    const metersPerBeat = METERS_PER_SECOND * s.secPerBeat
    visible.forEach(({ note, i }) => {
      const group = groupRefs.current[i]
      const bar = barRefs.current[i]
      if (!group || !bar) return
      const bottom = (note.start - s.beat) * metersPerBeat
      const height = Math.max(0.006, note.dur * metersPerBeat - 0.004)
      const top = bottom + height
      // Clip to the waterfall area: from the hit line up to its top.
      const visibleBottom = Math.max(bottom, -0.002)
      const visibleTop = Math.min(top, WATERFALL_HEIGHT)
      group.visible = visibleTop > visibleBottom + 0.001
      if (!group.visible) return
      group.position.y = visibleBottom
      bar.scale.y = visibleTop - visibleBottom
      bar.position.y = (visibleTop - visibleBottom) / 2
      const letter = letterRefs.current[i]
      if (letter) letter.visible = visibleTop - visibleBottom > 0.042
      const j = s.judgements[i]
      if (!j) return
      bar.material = j.status === 'hit' ? materials.hit : j.status === 'missed' ? materials.missed : materials[note.hand]
    })
  })

  if (!session) return null
  return (
    <group>
      {visible.map(({ note, i }) => {
        const w = markWidth(frame, note.midi)
        return (
          <group
            key={`${note.midi}-${note.start}-${i}`}
            ref={(g) => {
              groupRefs.current[i] = g
            }}
            position={[keyCenterX(frame, note.midi), 0, 0]}
            visible={false}
          >
            <mesh
              ref={(m) => {
                barRefs.current[i] = m
              }}
              raycast={NO_RAYCAST}
            >
              <boxGeometry args={[w, 1, 0.006]} />
            </mesh>
            {note.finger && <FingerLabel finger={note.finger} position={[0, 0.011, 0.005]} />}
            <group
              ref={(g) => {
                letterRefs.current[i] = g
              }}
              position={[0, 0.03, 0.005]}
              visible={false}
            >
              <LetterLabel midi={note.midi} />
            </group>
          </group>
        )
      })}
    </group>
  )
}

/** The song's keys, with the hand that plays each. */
function songKeys(song: Song): Array<[number, Hand]> {
  return [...new Map(song.notes.map((n) => [n.midi, n.hand]))]
}

/** A faint lane up the track for each key the song uses, to show which key a note belongs to. */
function TrackLanes({ frame, song }: { frame: KeyboardFrame; song: Song }) {
  const keys = useMemo(() => songKeys(song), [song])
  return (
    <>
      {keys.map(([midi, hand]) => (
        <mesh key={midi} position={[keyCenterX(frame, midi), WATERFALL_HEIGHT / 2, -0.004]} raycast={NO_RAYCAST}>
          <planeGeometry args={[markWidth(frame, midi), WATERFALL_HEIGHT]} />
          <meshBasicMaterial color={HAND_COLORS[hand]} transparent opacity={0.16} depthWrite={false} />
        </mesh>
      ))}
    </>
  )
}

/** The same lanes, carried on over the keys themselves, with each key's name. */
function KeyLanes({ frame, song }: { frame: KeyboardFrame; song: Song }) {
  const keys = useMemo(() => songKeys(song), [song])
  return (
    <>
      {/* Every C is already labelled; black keys have no room. */}
      {keys.map(([midi]) => pitchClass(midi) !== 0 && !isBlackKey(midi) && <KeyName key={`name-${midi}`} midi={midi} frame={frame} />)}
      {keys.map(([midi, hand]) => {
        const black = isBlackKey(midi)
        const front = black ? KEY.blackFrontZ : KEY.whiteFrontZ
        const back = black ? KEY.blackBackZ : KEY.whiteBackZ
        return (
          <mesh key={midi} position={[keyCenterX(frame, midi), (black ? KEY.blackTopY : 0) + 0.0015, (front + back) / 2]} rotation={[-Math.PI / 2, 0, 0]} raycast={NO_RAYCAST}>
            <planeGeometry args={[markWidth(frame, midi), front - back]} />
            <meshBasicMaterial color={HAND_COLORS[hand]} transparent opacity={0.14} depthWrite={false} />
          </mesh>
        )
      })}
    </>
  )
}

/** Virtual keys for the stand-in keyboard (when no real piano is lined up). */
function GhostKeys({ frame }: { frame: KeyboardFrame }) {
  const keys = useMemo(() => {
    const list: number[] = []
    for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) list.push(m)
    return list
  }, [])
  return (
    <>
      {keys.map((midi) => {
        const black = isBlackKey(midi)
        const front = black ? KEY.blackFrontZ : KEY.whiteFrontZ
        const back = black ? KEY.blackBackZ : KEY.whiteBackZ
        const height = black ? 0.022 : 0.02
        return (
          <mesh key={midi} position={[keyCenterX(frame, midi), (black ? KEY.blackTopY : 0) - height / 2, (front + back) / 2]} raycast={NO_RAYCAST}>
            <boxGeometry args={[black ? frame.whiteWidth * 0.55 : frame.whiteWidth * 0.94, height, front - back]} />
            <meshBasicMaterial color={black ? '#1d1a26' : '#e9e6de'} transparent opacity={black ? 0.95 : 0.55} />
          </mesh>
        )
      })}
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Grand staff floating above the keys                                */
/* ------------------------------------------------------------------ */

/** Staff panel size in meters, and its texture size: 2 bars at a time so notes stay large. */
const STAFF_W = 0.8
const STAFF_PX_W = 1600
const STAFF_PX_H = 500
const STAFF_H = (STAFF_W * STAFF_PX_H) / STAFF_PX_W
/** Leaned back a little, so it faces a seated player's eyes. */
const STAFF_TILT = -0.2

function StaffBoard({ song, sessionRef, centerX }: { song: Song; sessionRef: React.RefObject<PlaySession | null>; centerX: number }) {
  const staff = useMemo(() => {
    const s = new GrandStaff({ width: STAFF_PX_W, height: STAFF_PX_H, barsPerLine: 2 })
    s.setSong(song)
    return s
  }, [song])
  const texture = useMemo(() => {
    const t = new CanvasTexture(staff.canvas)
    t.colorSpace = SRGBColorSpace
    t.anisotropy = 8
    t.generateMipmaps = true
    t.minFilter = LinearMipmapLinearFilter
    t.magFilter = LinearFilter
    return t
  }, [staff])
  useEffect(() => () => texture.dispose(), [texture])
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let alive = true
    void staffFontsReady().then(() => alive && setReady(true))
    return () => {
      alive = false
    }
  }, [])
  const cursorRef = useRef<Mesh>(null)

  useFrame(() => {
    if (!ready) return
    const session = sessionRef.current && sessionRef.current.song === song ? sessionRef.current : null
    const beat = session ? session.beat : 0
    // Only re-upload the texture when the staff actually changed (new line, a note's colour).
    if (staff.update(beat, marksFor(session, song.notes.length))) texture.needsUpdate = true
    const cursor = cursorRef.current
    if (!cursor) return
    const x = staff.cursorX(beat)
    cursor.visible = x !== null
    if (x === null) return
    const toM = STAFF_W / STAFF_PX_W
    cursor.position.x = (x - STAFF_PX_W / 2) * toM
    const top = staff.staffTopY * toM
    const bottom = staff.staffBottomY * toM
    cursor.position.y = STAFF_H / 2 - (top + bottom) / 2
    cursor.scale.y = bottom - top
  })

  return (
    <group position={[centerX, STAFF_BOTTOM_Y + STAFF_H / 2, KEY.waterfallZ - 0.02]} rotation={[STAFF_TILT, 0, 0]}>
      <mesh raycast={NO_RAYCAST} visible={ready}>
        <planeGeometry args={[STAFF_W, STAFF_H]} />
        <meshBasicMaterial map={texture} transparent toneMapped={false} />
      </mesh>
      <mesh ref={cursorRef} position={[0, 0, 0.002]} raycast={NO_RAYCAST} visible={false}>
        <planeGeometry args={[0.004, 1]} />
        <meshBasicMaterial color="#e64646" transparent opacity={0.8} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  )
}

function KeyboardOverlay({ frame, sessionRef, songRange, song, aligning, celebrating }: OverlayProps & { songRange: [number, number] | null; song: Song | null; aligning: boolean; celebrating: boolean }) {
  const { position, quaternion } = useMemo(() => frameTransform(frame), [frame])
  const season = useSeason()
  const view = useAppStore((s) => s.settings.songView)
  const keyHint = useAppStore((s) => s.settings.keyHint)
  const lineRef = useRef<Mesh>(null)
  const [lo, hi] = songRange ?? [PIANO_LOW, PIANO_HIGH]
  const left = keyCenterX(frame, lo) - frame.whiteWidth
  const right = keyCenterX(frame, hi) + frame.whiteWidth
  const cs = useMemo(() => {
    const list: number[] = []
    for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) if (pitchClass(m) === 0) list.push(m)
    return list
  }, [])

  useFrame(() => {
    const s = sessionRef.current
    if (lineRef.current) {
      const pulse = s?.waiting ? 0.55 + 0.35 * Math.sin(performance.now() / 160) : 0.8
      ;(lineRef.current.material as MeshBasicMaterial).opacity = pulse
    }
  })

  return (
    <group position={position} quaternion={quaternion}>
      {frame.standIn && <GhostKeys frame={frame} />}
      <KeyGlows frame={frame} sessionRef={sessionRef} guide={view !== 'sheet' ? 'always' : keyHint ? 'stuck' : 'never'} />
      {aligning && <KeyOutlines frame={frame} />}
      {cs.map((m) => (
        <KeyName key={m} midi={m} frame={frame} />
      ))}
      {/* The music makes way for the alignment panel, which stands in its place. */}
      {songRange && !aligning && (
        <>
          {season && <SeasonScene season={season} centerX={(left + right) / 2} celebrating={celebrating} />}
          {view === 'sheet' && song && <SheetPages song={song} sessionRef={sessionRef} centerX={(left + right) / 2} />}
        </>
      )}
      {songRange && !aligning && view !== 'sheet' && (
        <>
          {song && <KeyLanes frame={frame} song={song} />}
          <group position={WATERFALL_BASE} rotation={[WATERFALL_LEAN, 0, 0]}>
            {/* Backdrop and hit line. Darker over scenery, so the notes stay easy to read. */}
            <mesh position={[(left + right) / 2, WATERFALL_HEIGHT / 2, -0.006]} raycast={NO_RAYCAST}>
              <planeGeometry args={[right - left, WATERFALL_HEIGHT]} />
              <meshBasicMaterial color="#120f1d" transparent opacity={season ? 0.88 : 0.55} depthWrite={false} />
            </mesh>
            <mesh ref={lineRef} position={[(left + right) / 2, 0, 0.004]} raycast={NO_RAYCAST}>
              <planeGeometry args={[right - left, 0.003]} />
              <meshBasicMaterial color="#ffffff" transparent opacity={0.8} depthWrite={false} />
            </mesh>
            {song && <TrackLanes frame={frame} song={song} />}
            <Waterfall frame={frame} sessionRef={sessionRef} />
          </group>
          {song && view === 'both' && <StaffBoard song={song} sessionRef={sessionRef} centerX={(left + right) / 2} />}
        </>
      )}
    </group>
  )
}

/* ------------------------------------------------------------------ */
/* Panel                                                              */
/* ------------------------------------------------------------------ */

type Phase = 'idle' | 'playing' | 'paused' | 'done'

const PANEL_W = 0.5
const PANEL_H = 0.34
const BTN_H = 0.045

interface PanelButton {
  label: string
  onClick: () => void
  primary?: boolean
  active?: boolean
  disabled?: boolean
}

function ButtonRow({ buttons, y, height = BTN_H, fontSize = 13 }: { buttons: PanelButton[]; y: number; height?: number; fontSize?: number }) {
  const colors = useSeason()?.mr ?? DEFAULT_PANEL_COLORS
  const gap = 0.008
  const width = (PANEL_W - 0.04 - gap * (buttons.length - 1)) / buttons.length
  return (
    <>
      {buttons.map((b, i) => (
        <Button3D
          key={`${b.label}-${i}`}
          label={b.label}
          position={[-PANEL_W / 2 + 0.02 + width / 2 + i * (width + gap), y, 0.008]}
          width={width}
          height={height}
          color={b.primary ? '#ff9f43' : b.active ? colors.active : colors.button}
          hoverColor={b.primary ? '#ffb46b' : b.active ? colors.activeHover : colors.buttonHover}
          textColor={b.primary ? '#2a1600' : '#ffffff'}
          fontSize={fontSize}
          disabledColor="#1d1a2b"
          disabled={b.disabled}
          onClick={b.onClick}
        />
      ))}
    </>
  )
}

function Panel({
  title,
  status,
  body,
  rows,
  position,
  rotationY,
  height = PANEL_H,
}: {
  title: string
  status: string
  body: string
  rows: PanelButton[][]
  position: Vector3
  rotationY: number
  height?: number
}) {
  const colors = useSeason()?.mr ?? DEFAULT_PANEL_COLORS
  const textHeight = height - rows.length * (BTN_H + 0.008) - 0.02
  const texture = useCardTexture(PANEL_W, textHeight, (s) => ({
    padding: s(16),
    header: { text: title, color: '#ffffff', size: s(20), weight: 800 },
    body: { text: body, color: '#e6e1f5', size: s(15), minSize: s(9), weight: 500, lineHeight: 1.3 },
    footer: { text: status, color: '#a39dbd', size: s(11), weight: 600 },
  }))
  return (
    <group position={position} rotation={[-0.15, rotationY, 0]}>
      <RoundedBox args={[PANEL_W, height, 0.01]} radius={0.014} smoothness={3}>
        <meshBasicMaterial color={colors.panel} transparent opacity={0.94} toneMapped={false} />
      </RoundedBox>
      <mesh position={[0, height / 2 - textHeight / 2, 0.006]} raycast={NO_RAYCAST}>
        <planeGeometry args={[PANEL_W, textHeight]} />
        <meshBasicMaterial map={texture} transparent toneMapped={false} depthWrite={false} />
      </mesh>
      {rows.map((row, r) => (
        <ButtonRow key={r} buttons={row} y={-height / 2 + 0.012 + BTN_H / 2 + (rows.length - 1 - r) * (BTN_H + 0.008)} />
      ))}
    </group>
  )
}

/** The panel while a song runs: the score so far, or help when no notes are arriving. */
function PlayingPanel({ sessionRef, total, ...panel }: Omit<React.ComponentProps<typeof Panel>, 'status'> & { sessionRef: React.RefObject<PlaySession | null>; total: number }) {
  const { hits, wrong, missed, silent } = useLiveScore(sessionRef)
  const score = [`✓ ${hits} of ${total}`, `✗ ${wrong} wrong`, ...(missed ? [`${missed} missed`] : [])].join('   ')
  return (
    <Panel
      {...panel}
      title={silent ? 'I can’t hear your piano' : score}
      body={silent ? pianoHelp() : panel.body}
      status={panel.title}
    />
  )
}

/** The idle panel has one more row. Taller upward only, so the lower buttons stay put. */
const TALL_PANEL_H = PANEL_H + 0.055

const ALIGN_PANEL_H = 0.42
/** How far one press moves things, in millimetres. */
const ALIGN_STEPS = [1, 2, 5, 20]
/** A snap further than this (about 3 keys) means the fingertip was misread, or the line-up is no use. */
const MAX_SNAP = 0.07

/** Where the panel goes: left of the song, turned toward the player. */
function besideSong(frame: KeyboardFrame, songRange: [number, number] | null): { position: Vector3; rotationY: number } {
  const { position, quaternion } = frameTransform(frame)
  const [lo, hi] = songRange ?? [60, 60]
  // Clear the song's keys and the staff or pages, which are wider than the keys in short songs.
  // Always the wider of the two, so the panel doesn't move under your finger when the view changes.
  const half = Math.max(STAFF_W / 2, SHEET_HALF_W)
  const centre = (keyCenterX(frame, lo) + keyCenterX(frame, hi)) / 2
  const clear = PANEL_W / 2 + 0.06
  const local = new Vector3(Math.min(keyCenterX(frame, lo), centre - half) - clear, 0.2, KEY.waterfallZ + 0.02)
  // Face the player (the keyboard's "toward" direction), turned a little toward the keys.
  const toward = new Vector3(0, 0, 1).applyQuaternion(quaternion)
  return {
    position: local.applyQuaternion(quaternion).add(position),
    rotationY: Math.atan2(toward.x, toward.z) + 0.5,
  }
}

/** Where the alignment panels go: standing right behind the keys, in the middle of the song's range. */
function aboveKeys(frame: KeyboardFrame, songRange: [number, number] | null, height: number): { position: Vector3; rotationY: number } {
  const { position, quaternion } = frameTransform(frame)
  const [lo, hi] = songRange ?? [60, 60]
  const toward = new Vector3(0, 0, 1).applyQuaternion(quaternion)
  return {
    position: new Vector3((keyCenterX(frame, lo) + keyCenterX(frame, hi)) / 2, 0.06 + height / 2, KEY.waterfallZ - 0.02).applyQuaternion(quaternion).add(position),
    rotationY: Math.atan2(toward.x, toward.z),
  }
}

/** Fine alignment of the overlay with the real keys. */
function AlignPanel({ frame, songRange, onClose }: { frame: KeyboardFrame; songRange: [number, number] | null; onClose: () => void }) {
  const { adjust, nudge, swingEnd, stretchEnd, restartCalibration } = useMRStore.getState()
  // Both are taken once, on opening: the panel must not move under your finger as the overlay does.
  const [place] = useState(() => aboveKeys(frame, songRange, ALIGN_PANEL_H))
  const [before] = useState(() => ({ nudge: frame.nudge, yaw: frame.yaw ?? 0, whiteWidth: frame.whiteWidth }))
  const [step, setStep] = useState(2)
  const m = step / 1000
  useEffect(() => {
    useMRStore.getState().setAdjusting(true)
    return () => useMRStore.getState().setAdjusting(false)
  }, [])
  const [snapping, setSnapping] = useState(false)
  const [snapNote, setSnapNote] = useState<string | null>(null)
  useNoteEvents((event) => {
    if (!snapping || event.type !== 'on') return
    const offsets = pressCandidates(event).map((c) => snapOffset(frame, c.position, event.midi))
    if (offsets.length === 0) {
      setSnapNote('I can’t see your hands. Put the controllers down, then press the key again.')
      return
    }
    const dx = offsets.reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a))
    const mm = Math.round(Math.abs(dx) * 1000)
    if (Math.abs(dx) > MAX_SNAP) {
      setSnapNote(`Your finger looked ${mm} mm away from ${noteName(event.midi)}. Try again, or press Re-align.`)
      return
    }
    nudge(0, dx)
    setSnapping(false)
    setSnapNote(mm === 0 ? `${noteName(event.midi)} was already lined up.` : `Lined up with ${noteName(event.midi)}: moved ${mm} mm to the ${dx > 0 ? 'right' : 'left'}.`)
  })
  const changed = frame.whiteWidth !== before.whiteWidth || (frame.yaw ?? 0) !== before.yaw || frame.nudge.some((n, i) => n !== before.nudge[i])
  return (
    <Panel
      title="Line up the keys"
      body={
        snapping
          ? `Press one white key near the middle of your piano with your index finger, in the centre of the key.${snapNote ? `\n${snapNote}` : ''}`
          : (snapNote ?? 'Match the blue lines to the gaps between your keys. Start with Snap to a key, then use the arrows. If only the right end is off, use Narrower, Wider or Turn.')
      }
      status={`Each press moves ${step} mm · keys ${(frame.whiteWidth * 1000).toFixed(2)} mm wide`}
      position={place.position}
      rotationY={place.rotationY}
      height={ALIGN_PANEL_H}
      rows={[
        [
          { label: '◀ Left', onClick: () => nudge(0, -m) },
          { label: 'Right ▶', onClick: () => nudge(0, m) },
          { label: 'Closer', onClick: () => nudge(2, m) },
          { label: 'Farther', onClick: () => nudge(2, -m) },
        ],
        [
          { label: '▲ Up', onClick: () => nudge(1, m) },
          { label: '▼ Down', onClick: () => nudge(1, -m) },
          { label: '↺ Turn', onClick: () => swingEnd(m) },
          { label: '↻ Turn', onClick: () => swingEnd(-m) },
        ],
        [
          {
            label: snapping ? 'Cancel snap' : 'Snap to a key',
            active: snapping,
            onClick: () => {
              setSnapNote(null)
              setSnapping(!snapping)
            },
          },
          { label: '− Narrower', onClick: () => stretchEnd(-m), disabled: frame.whiteWidth <= MIN_WHITE_WIDTH },
          { label: '+ Wider', onClick: () => stretchEnd(m), disabled: frame.whiteWidth >= MAX_WHITE_WIDTH },
        ],
        ALIGN_STEPS.map((mm) => ({ label: `${mm} mm`, onClick: () => setStep(mm), active: mm === step })),
        [
          { label: 'Undo all', onClick: () => adjust(before), disabled: !changed },
          { label: 'Re-align', onClick: restartCalibration },
          { label: 'Done', onClick: onClose, primary: true },
        ],
      ]}
    />
  )
}

/* ------------------------------------------------------------------ */
/* Scene                                                              */
/* ------------------------------------------------------------------ */

export interface MRSceneProps {
  stepId: string
  /** Desktop preview: skip calibration and use a stand-in keyboard. */
  preview?: boolean
  onExit: () => void
}

export function MRScene({ stepId, preview = false, onExit }: MRSceneProps) {
  const entry = findStep(stepId)
  const step = entry?.step.kind === 'song' ? (entry.step as SongStep) : null
  const settings = useAppStore((s) => s.settings)
  const profile = useAppStore((s) => s.profiles.find((p) => p.id === s.activeProfileId) ?? null)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const recordStep = useAppStore((s) => s.recordStep)
  const go = useAppStore((s) => s.go)
  const kid = profile?.kind === 'kid'
  const { pianoHeard } = useInputState()

  const phaseCal = useMRStore((s) => s.phase)
  const frame = useMRStore((s) => s.frame)
  const low = useMRStore((s) => s.low)
  const previous = useMRStore((s) => s.previous)
  const calibrationNote = useMRStore((s) => s.calibrationNote)
  const setFrame = useMRStore((s) => s.setFrame)
  const restartCalibration = useMRStore((s) => s.restartCalibration)

  const [mode, setMode] = useState<PlayMode>(step?.defaultMode ?? 'wait')
  const [tempo, setTempo] = useState(mode === 'practice' ? 0.7 : 1)
  const [phase, setPhase] = useState<Phase>('idle')
  const [result, setResult] = useState<PlayResult | null>(null)
  const [coach, setCoach] = useState<CoachReply | null>(null)
  const [aligning, setAligning] = useState(false)
  const [picking, setPicking] = useState(false)
  const sessionRef = useRef<PlaySession | null>(null)
  const [, force] = useState(0)

  const song = step?.song ?? null
  const songRange = useMemo<[number, number] | null>(() => {
    if (!song) return null
    const midis = song.notes.map((n) => n.midi)
    return [Math.min(...midis), Math.max(...midis)]
  }, [song])
  const effectiveTempo = mode === 'perform' ? 1 : tempo

  // Desktop preview: place a stand-in keyboard right away.
  useEffect(() => {
    if (preview && !useMRStore.getState().frame) {
      setFrame(frameInFrontOf(new Vector3(0, 1.2, 0), new Vector3(0, 0, -1)), 'Desktop preview: stand-in keyboard.')
    }
  }, [preview, setFrame])

  // A fresh, unstarted session shows the first notes waiting above the keys.
  const reset = useCallback(() => {
    if (!song) return
    sessionRef.current = new PlaySession(song, { mode, tempoScale: effectiveTempo, metronome: mode !== 'wait' })
    setPhase('idle')
    setResult(null)
    setCoach(null)
    force((n) => n + 1)
  }, [song, mode, effectiveTempo])
  useEffect(reset, [reset])

  /** From the picker: load the piece, ready to start, with its first bars on the staff. */
  const pick = (id: string) => {
    setPicking(false)
    setAligning(false)
    if (id === stepId) return reset()
    const picked = findStep(id)?.step
    if (picked?.kind !== 'song') return
    setMode(picked.defaultMode)
    setTempo(picked.defaultMode === 'practice' ? 0.7 : 1)
    go({ name: 'mr', stepId: id })
  }

  const coachConfig: CoachConfig = useMemo(
    () => ({ provider: settings.provider, model: settings.models[settings.provider], kind: profile?.kind ?? 'adult', name: profile?.name ?? 'friend' }),
    [settings.provider, settings.models, profile?.kind, profile?.name],
  )

  const start = () => {
    if (!song) return
    unlockAudio()
    const session = new PlaySession(song, { mode, tempoScale: effectiveTempo, metronome: mode !== 'wait' })
    session.onTick = (_b, accent) => click(accent)
    session.onFinish = (r) => {
      setResult(r)
      setPhase('done')
      setCoach(null)
      // Nothing arrived from the piano: that's a connection problem, not a bad run.
      if (r.keysHeard === 0) return
      recordStep(stepId, r.stars, r.accuracy)
      if (r.stars >= 2) celebrate()
      void coachFeedback(r, coachConfig).then(setCoach)
    }
    session.start(performance.now())
    sessionRef.current = session
    setResult(null)
    setAligning(false)
    setPhase('playing')
  }

  const togglePause = () => {
    const s = sessionRef.current
    if (!s) return
    if (phase === 'playing') {
      s.pause()
      setPhase('paused')
    } else if (phase === 'paused') {
      s.resume(performance.now())
      setPhase('playing')
    }
  }

  useFrame(() => {
    if (phase === 'playing') sessionRef.current?.update(performance.now())
  })

  useNoteEvents((event) => {
    const s = sessionRef.current
    if (!s || phase !== 'playing' || phaseCal !== 'ready') return
    const time = event.time - settings.latencyMs
    if (event.type === 'on') s.noteOn(event.midi, time)
    else s.noteOff(event.midi, time)
  })

  // Where the panel goes once the keyboard is placed: beside the song, facing the player.
  // (While calibrating it follows the player instead: see FollowHead.)
  const panelPlacement = useMemo(() => {
    const place = frame ? besideSong(frame, songRange) : { position: new Vector3(0, 1.2, -0.6), rotationY: 0 }
    return { ...place, tall: place.position.clone().add(new Vector3(0, (TALL_PANEL_H - PANEL_H) / 2, 0)) }
  }, [frame, songRange])

  // Re-aligning: the piano is about where it was, so the steps appear there. Unless that's nowhere
  // near the player; then the panel follows them, as it does the first time.
  const realignPlace = useMemo(() => {
    if (!previous) return null
    const place = aboveKeys(previous, songRange, PANEL_H)
    return Math.hypot(place.position.x - headPose.position.x, place.position.z - headPose.position.z) < 1.2 ? place : null
  }, [previous, songRange])

  if (!step || !song) {
    return null
  }

  const exitButton: PanelButton = { label: 'Exit', onClick: onExit }
  // Not offered while playing, so a stray hand can't open it mid-song.
  const songsButton: PanelButton = { label: '♫ Songs', onClick: () => setPicking(true) }
  const sheetOnly = settings.songView === 'sheet'
  const viewRow: PanelButton[] = [
    ...SONG_VIEWS.map(({ id, label }) => ({ label, onClick: () => updateSettings({ songView: id }), active: settings.songView === id })),
    ...(sheetOnly && mode === 'wait' ? [{ label: `Key hint: ${settings.keyHint ? 'on' : 'off'}`, onClick: () => updateSettings({ keyHint: !settings.keyHint }) }] : []),
  ]
  let title = step.title
  let status = `${AI_AVAILABLE ? `${PROVIDERS[settings.provider].label} coach · ` : ''}latency ${settings.latencyMs} ms`
  let body = ''
  let rows: PanelButton[][] = []

  if (phaseCal === 'restoring') {
    title = 'Finding your piano…'
    body = 'Looking for where you lined up last time. This takes a moment; look toward your piano.'
    status = 'Saved position from your last session.'
    rows = [
      [
        { label: 'Line up again', onClick: () => restartCalibration() },
        {
          label: 'Stand-in keyboard',
          onClick: () => setFrame(frameInFrontOf(headPose.position, headPose.forward), 'Stand-in keyboard (not lined up with a real piano).'),
        },
        exitButton,
      ],
    ]
  } else if (phaseCal !== 'ready') {
    title = `Line up with your piano (${phaseCal === 'low' ? 1 : phaseCal === 'high' ? 2 : 3} of 3)`
    body =
      phaseCal === 'low'
        ? 'With ONE index finger, press and hold the lowest white key on the far left of your piano for a moment. Keep your other hand still and off the keys. (Hand tracking: put the controllers down.)'
        : phaseCal === 'high'
          ? `Got ${low ? noteName(low.midi) : 'it'}! Now press and hold the highest white key on the far right with one index finger.`
          : 'Last one: sit as you do when you play, and press middle C with one index finger, in the centre of the key. This one sets the exact position, so take your time.'
    if (calibrationNote) body += `\n\n${calibrationNote}`
    status = RELAY_AVAILABLE
      ? 'Piano: plugged into the headset, or relayed from your computer (dev).'
      : 'Your piano must be plugged into the headset (USB-C) for calibration.'
    rows = [
      [
        ...(phaseCal === 'low' ? [] : [{ label: '↻ Start over', onClick: restartCalibration }]),
        {
          label: 'Stand-in keyboard',
          onClick: () => setFrame(frameInFrontOf(headPose.position, headPose.forward), 'Stand-in keyboard (not lined up with a real piano).'),
        },
        exitButton,
      ],
    ]
  } else if (phase === 'done' && result && result.keysHeard === 0) {
    title = 'I didn’t hear any notes'
    body = `This run wasn’t scored.\n\n${pianoHelp()}`
    rows = [[{ label: '↻ Again', onClick: start, primary: true }, { label: 'Reconnect piano', onClick: () => void connectMidi() }], [songsButton, exitButton]]
  } else if (phase === 'done' && result) {
    const stars = '★'.repeat(result.stars) + '☆'.repeat(3 - result.stars)
    title = `${stars}  ${result.accuracy}%`
    body = `${result.hits}/${result.total} notes · ${result.wrongPresses} wrong keys${result.mode !== 'wait' && result.avgOffsetMs !== null ? ` · ${result.avgOffsetMs > 0 ? '+' : ''}${result.avgOffsetMs} ms timing` : ''}\n\n${
      coach ? coach.text : kid ? 'Coach Owl is thinking…' : 'Coach is listening back…'
    }`
    const next = nextStepId(stepId)
    const nextEntry = next ? findStep(next) : undefined
    const drill = parseReadingStepId(stepId)
    rows = [
      [
        { label: '↻ Again', onClick: start, primary: true },
        ...(drill ? [{ label: 'New drill →', onClick: () => go({ name: 'mr', stepId: newReadingStepId(drill.level) }) }] : []),
        ...(nextEntry?.step.kind === 'song' && (result.stars >= 2 || UNLOCK_ALL)
          ? [{ label: 'Next song →', onClick: () => go({ name: 'mr', stepId: next! }) }]
          : []),
        { label: mode === 'wait' ? 'Try Practice' : mode === 'practice' ? 'Try Perform' : 'Try Wait', onClick: () => setMode(mode === 'wait' ? 'practice' : mode === 'practice' ? 'perform' : 'wait') },
      ],
      [songsButton, exitButton],
    ]
  } else {
    body =
      phase === 'paused'
        ? 'Paused. Press Resume when you’re ready.'
        : phase === 'playing'
          ? `${mode === 'wait' ? 'The music waits for each note.' : 'Keep going, even after a slip!'}`
          : `${kid && step.kidText ? step.kidText : step.text}\n\n${
              sheetOnly
                ? 'Read from the page: the upper staff is your right hand, the lower staff your left.'
                : `Orange = right hand, blue = left hand. Notes fall onto your keys${song.notes.some((n) => n.finger) ? '; the number is the finger' : ''}.`
            }`
    if (calibrationNote && phase === 'idle') status = calibrationNote
    if (phase === 'idle' && !pianoHeard && !preview) {
      body = `Press any key on your piano to check it’s connected.${pianoReady() ? '' : ` ${pianoHelp()}`}${frame?.standIn ? ' (The stand-in keys are only a picture: touching them doesn’t play.)' : ''}`
    }
    rows =
      phase === 'idle'
        ? [
            (['wait', 'practice', 'perform'] as PlayMode[]).map((m) => ({
              label: m === 'wait' ? 'Wait' : m === 'practice' ? 'Practice' : 'Perform',
              onClick: () => {
                setMode(m)
                setTempo(m === 'practice' ? 0.7 : 1)
              },
              active: mode === m,
            })),
            [
              { label: mode === 'perform' ? '100%' : `Speed ${Math.round(effectiveTempo * 100)}%`, onClick: () => setTempo(tempo >= 1 ? 0.5 : Math.round((tempo + 0.1) * 10) / 10), disabled: mode === 'perform' },
              { label: 'Adjust overlay', onClick: () => setAligning(true) },
              { label: 'Re-align', onClick: restartCalibration },
            ],
            viewRow,
            [{ label: '▶ Start', onClick: start, primary: true }, songsButton, exitButton],
          ]
        : [...(phase === 'paused' ? [viewRow] : []), [{ label: phase === 'paused' ? '▶ Resume' : '❚❚ Pause', onClick: togglePause, primary: true }, { label: '↻ Restart', onClick: start }, ...(phase === 'paused' ? [songsButton] : []), exitButton]]
  }

  return (
    <>
      <Trackers />
      <CalibrationListener />
      <AnchorManager />
      <TipMarkers />
      {frame && phaseCal === 'ready' && <KeyboardOverlay frame={frame} sessionRef={sessionRef} songRange={songRange} song={song} aligning={aligning} celebrating={phase === 'done' && (result?.stars ?? 0) >= 2} />}
      {phaseCal !== 'ready' ? (
        realignPlace ? (
          <Panel title={title} status={status} body={body} rows={rows} position={realignPlace.position} rotationY={realignPlace.rotationY} />
        ) : (
          <FollowHead>
            <Panel title={title} status={status} body={body} rows={rows} position={ORIGIN} rotationY={0} />
          </FollowHead>
        )
      ) : picking ? (
        <SongPicker
          currentId={stepId}
          position={panelPlacement.position}
          rotationY={panelPlacement.rotationY}
          onPick={pick}
          onClose={() => setPicking(false)}
        />
      ) : aligning && frame ? (
        <AlignPanel frame={frame} songRange={songRange} onClose={() => setAligning(false)} />
      ) : phase === 'playing' ? (
        <PlayingPanel sessionRef={sessionRef} total={song.notes.length} title={title} body={body} rows={rows} position={panelPlacement.position} rotationY={panelPlacement.rotationY} />
      ) : (
        <Panel title={title} status={status} body={body} rows={rows} height={phase === 'idle' ? TALL_PANEL_H : PANEL_H} position={phase === 'idle' ? panelPlacement.tall : panelPlacement.position} rotationY={panelPlacement.rotationY} />
      )}
    </>
  )
}
