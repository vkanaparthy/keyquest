import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { RoundedBox } from '@react-three/drei'
import { useXR } from '@react-three/xr'
import { CanvasTexture, Color, DoubleSide, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, Quaternion, SRGBColorSpace, Vector3 } from 'three'
import { findStep, nextStepId } from '../content/lessons'
import { newReadingStepId, parseReadingStepId } from '../core/drills/reading'
import { PlaySession, type PlayResult } from '../engine/playSession'
import { useLiveScore } from '../engine/useLiveScore'
import { useInputState, useNoteEvents } from '../hooks'
import { celebrate, click, unlockAudio } from '../services/audio'
import { coachFeedback, type CoachConfig, type CoachReply } from '../services/coach'
import { connectMidi, heldNotes, pianoHelp, pianoReady } from '../services/input'
import { PROVIDERS } from '../services/localAiClient'
import { PIANO_HIGH, PIANO_LOW, isBlackKey, noteName, pitchClass } from '../music/theory'
import type { Hand, PlayMode, Song, SongStep } from '../music/types'
import { GrandStaff, staffFontsReady } from '../notation/staff'
import { marksFor } from '../notation/marks'
import { useAppStore } from '../store/useAppStore'
import { DEFAULT_PANEL_COLORS, useSeason } from '../themes/seasons'
import { Button3D } from './Button3D'
import { SeasonScene } from './SeasonScene'
import { SongPicker } from './SongPicker'
import { useCardTexture } from './canvasTexture'
import { KEY, MAX_WHITE_WIDTH, MIN_WHITE_WIDTH, frameFromPresses, frameInFrontOf, frameTransform, keyCenterX, keyWidth, whitesBelow, type KeyboardFrame } from './keyboardFrame'
import { handTips, headPose, recordTips, tipHistory, useMRStore } from './mrStore'
import { loadAnchorRecord, saveAnchorRecord } from './keyboardAnchor'
import { RELAY_AVAILABLE, type NoteEvent } from '../services/input'

/** Decorative meshes ignore pointers (fingers and rays pass straight through them). */
const NO_RAYCAST = () => null
const ORIGIN = new Vector3(0, 0, 0)

const HAND_COLORS: Record<Hand, string> = { R: '#ff9f43', L: '#4aa8ff' }
const GOOD = '#3ddc97'
const WRONG = '#ff5d6c'
const HELD = '#b79cff'
/** Every key is tinted while lining up, so you can compare the overlay with the real keys. */
const ALIGN_TINT = '#8f6bff'
const METERS_PER_SECOND = 0.15
/** Shorter than before, so the grand staff can float just above the falling notes. */
const WATERFALL_HEIGHT = 0.26

/* ------------------------------------------------------------------ */
/* Trackers                                                           */
/* ------------------------------------------------------------------ */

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
    for (const source of session.inputSources) {
      const hand = source.hand
      if (!hand) continue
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

function CalibrationListener() {
  const phase = useMRStore((s) => s.phase)
  const low = useMRStore((s) => s.low)
  const setLow = useMRStore((s) => s.setLow)
  const calibrated = useMRStore((s) => s.calibrated)
  const setNote = useMRStore((s) => s.setCalibrationNote)
  const restart = useMRStore((s) => s.restartCalibration)

  const startOver = (why: string) => {
    restart()
    setNote(`${why} Let’s start again: press and hold the lowest white key.`)
  }

  useNoteEvents((event) => {
    if (event.type !== 'on' || (phase !== 'low' && phase !== 'high')) return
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
    calibrated(result.frame, `Lined up: white keys measured ${result.whiteWidthMm} mm. Use Adjust overlay for small fixes.`)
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

  useFrame((_state, _delta, xrFrame?: XRFrame) => {
    if (!xrFrame || !refSpace || !session) return
    const st = useMRStore.getState()

    // After calibration: replace the anchor with one at the newly measured lowest key.
    if (st.anchorPending && st.frame && !st.frame.standIn && !saving.current) {
      st.clearAnchorPending()
      const old = anchorRef.current
      anchorRef.current = null // don't let the old anchor move the new overlay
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
    // Only re-render when tracking moved the anchor noticeably (2 mm or ~0.2°).
    const moved = v.origin.distanceTo(new Vector3(...frame.origin))
    const turned = 1 - v.right.dot(new Vector3(...frame.right).normalize())
    if (moved > 0.002 || turned > 6e-6) {
      st.trackFrame({ ...frame, origin: [p.x, p.y, p.z], right: [v.right.x, 0, v.right.z] })
    }
  })

  return null
}

/* ------------------------------------------------------------------ */
/* Keys and waterfall (in keyboard space)                             */
/* ------------------------------------------------------------------ */

function useLabelTexture(text: string, color: string, bg: string | null): CanvasTexture {
  return useMemo(() => {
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

function CLabel({ midi, frame }: { midi: number; frame: KeyboardFrame }) {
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

function KeyGlows({ frame, sessionRef, showAll }: OverlayProps & { showAll: boolean }) {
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
    if (session && session.started && !session.finished) {
      const set = session.upcomingMidis(session.waiting ? 0.01 : 0.6)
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
      if (showAll) {
        color.set(ALIGN_TINT)
        opacity = isBlackKey(midi) ? 0.75 : 0.45
      }
      if (hand) {
        color.set(HAND_COLORS[hand])
        opacity = session?.waiting ? 0.45 + 0.3 * Math.sin(now / 150) : 0.55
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
            <planeGeometry args={[keyWidth(frame, midi), front - back]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} side={DoubleSide} />
          </mesh>
        )
      })}
    </>
  )
}

const STRETCH_BEATS = 8

function Waterfall({ frame, sessionRef }: OverlayProps) {
  const session = sessionRef.current
  const groupRefs = useRef<Array<Group | null>>([])
  const barRefs = useRef<Array<Mesh | null>>([])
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
      const bottom = KEY.hitLineY + (note.start - s.beat) * metersPerBeat
      const height = Math.max(0.006, note.dur * metersPerBeat - 0.004)
      const top = bottom + height
      // Clip to the waterfall area: from the hit line up to its top.
      const visibleBottom = Math.max(bottom, KEY.hitLineY - 0.002)
      const visibleTop = Math.min(top, KEY.hitLineY + WATERFALL_HEIGHT)
      group.visible = visibleTop > visibleBottom + 0.001
      if (!group.visible) return
      group.position.y = visibleBottom
      bar.scale.y = visibleTop - visibleBottom
      bar.position.y = (visibleTop - visibleBottom) / 2
      const j = s.judgements[i]
      if (!j) return
      bar.material = j.status === 'hit' ? materials.hit : j.status === 'missed' ? materials.missed : materials[note.hand]
    })
  })

  if (!session) return null
  return (
    <group position={[0, 0, KEY.waterfallZ]}>
      {visible.map(({ note, i }) => {
        const w = keyWidth(frame, note.midi) * 0.9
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
          </group>
        )
      })}
    </group>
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

  const bottomY = KEY.hitLineY + WATERFALL_HEIGHT + 0.03
  return (
    <group position={[centerX, bottomY + STAFF_H / 2, KEY.waterfallZ - 0.02]} rotation={[STAFF_TILT, 0, 0]}>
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
      <KeyGlows frame={frame} sessionRef={sessionRef} showAll={aligning} />
      {cs.map((m) => (
        <CLabel key={m} midi={m} frame={frame} />
      ))}
      {songRange && (
        <>
          {season && <SeasonScene season={season} centerX={(left + right) / 2} celebrating={celebrating} />}
          {/* Waterfall backdrop and hit line. Darker over scenery, so the notes stay easy to read. */}
          <mesh position={[(left + right) / 2, KEY.hitLineY + WATERFALL_HEIGHT / 2, KEY.waterfallZ - 0.006]} raycast={NO_RAYCAST}>
            <planeGeometry args={[right - left, WATERFALL_HEIGHT]} />
            <meshBasicMaterial color="#120f1d" transparent opacity={season ? 0.88 : 0.55} depthWrite={false} />
          </mesh>
          <mesh ref={lineRef} position={[(left + right) / 2, KEY.hitLineY, KEY.waterfallZ + 0.004]} raycast={NO_RAYCAST}>
            <planeGeometry args={[right - left, 0.003]} />
            <meshBasicMaterial color="#ffffff" transparent opacity={0.8} depthWrite={false} />
          </mesh>
          <Waterfall frame={frame} sessionRef={sessionRef} />
          {song && <StaffBoard song={song} sessionRef={sessionRef} centerX={(left + right) / 2} />}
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

const ALIGN_PANEL_H = 0.42
/** How far one press moves things, in millimetres. */
const ALIGN_STEPS = [1, 2, 5, 20]

/** Beside the song: the main panel on the left, the alignment panel on the right, both turned toward the player. */
function besideSong(frame: KeyboardFrame, songRange: [number, number] | null, side: 'left' | 'right'): { position: Vector3; rotationY: number } {
  const { position, quaternion } = frameTransform(frame)
  const [lo, hi] = songRange ?? [60, 60]
  // Clear both the song's keys and the staff, which is wider than the keys in short songs.
  const centre = (keyCenterX(frame, lo) + keyCenterX(frame, hi)) / 2
  const clear = PANEL_W / 2 + 0.06
  const local =
    side === 'left'
      ? new Vector3(Math.min(keyCenterX(frame, lo), centre - STAFF_W / 2) - clear, 0.2, KEY.waterfallZ + 0.02)
      : new Vector3(Math.max(keyCenterX(frame, hi), centre + STAFF_W / 2) + clear, 0.24, KEY.waterfallZ + 0.02)
  // Face the player (the keyboard's "toward" direction), turned a little toward the keys.
  const toward = new Vector3(0, 0, 1).applyQuaternion(quaternion)
  return {
    position: local.applyQuaternion(quaternion).add(position),
    rotationY: Math.atan2(toward.x, toward.z) + (side === 'left' ? 0.5 : -0.5),
  }
}

/** Fine alignment of the overlay with the real keys. */
function AlignPanel({ frame, songRange, onClose }: { frame: KeyboardFrame; songRange: [number, number] | null; onClose: () => void }) {
  const { adjust, nudge, swingEnd, stretchEnd, restartCalibration } = useMRStore.getState()
  // Both are taken once, on opening: the panel must not move under your finger as the overlay does.
  const [place] = useState(() => besideSong(frame, songRange, 'right'))
  const [before] = useState(() => ({ nudge: frame.nudge, yaw: frame.yaw ?? 0, whiteWidth: frame.whiteWidth }))
  const [step, setStep] = useState(2)
  const m = step / 1000
  const changed = frame.whiteWidth !== before.whiteWidth || (frame.yaw ?? 0) !== before.yaw || frame.nudge.some((n, i) => n !== before.nudge[i])
  return (
    <Panel
      title="Line up the keys"
      body="Match the LEFT end with the arrows, then the RIGHT end with key width and turn."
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
          { label: '− Narrower keys', onClick: () => stretchEnd(-m), disabled: frame.whiteWidth <= MIN_WHITE_WIDTH },
          { label: '+ Wider keys', onClick: () => stretchEnd(m), disabled: frame.whiteWidth >= MAX_WHITE_WIDTH },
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
  const recordStep = useAppStore((s) => s.recordStep)
  const go = useAppStore((s) => s.go)
  const kid = profile?.kind === 'kid'
  const { pianoHeard } = useInputState()

  const phaseCal = useMRStore((s) => s.phase)
  const frame = useMRStore((s) => s.frame)
  const low = useMRStore((s) => s.low)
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
    if (!frame) return { position: new Vector3(0, 1.2, -0.6), rotationY: 0 }
    return besideSong(frame, songRange, 'left')
  }, [frame, songRange])

  if (!step || !song) {
    return null
  }

  const exitButton: PanelButton = { label: 'Exit', onClick: onExit }
  // Not offered while playing, so a stray hand can't open it mid-song.
  const songsButton: PanelButton = { label: '♫ Songs', onClick: () => setPicking(true) }
  let title = step.title
  let status = `${PROVIDERS[settings.provider].label} coach · latency ${settings.latencyMs} ms`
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
    title = phaseCal === 'low' ? 'Line up with your piano (1 of 2)' : 'Line up with your piano (2 of 2)'
    body =
      phaseCal === 'low'
        ? 'With ONE index finger, press and hold the lowest white key on the far left of your piano for a moment. Keep your other hand still and off the keys. (Hand tracking: put the controllers down.)'
        : `Got ${low ? noteName(low.midi) : 'it'}! Now press and hold the highest white key on the far right with one index finger.`
    if (calibrationNote) body += `\n\n${calibrationNote}`
    status = RELAY_AVAILABLE
      ? 'Piano: plugged into the headset, or relayed from your computer (dev).'
      : 'Your piano must be plugged into the headset (USB-C) for calibration.'
    rows = [
      [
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
        ...(nextEntry?.step.kind === 'song' && result.stars >= 2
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
          : `${kid && step.kidText ? step.kidText : step.text}\n\nOrange = right hand, blue = left hand. Notes fall onto your keys${song.notes.some((n) => n.finger) ? '; the number is the finger' : ''}.`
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
              { label: 'Adjust overlay', onClick: () => setAligning(!aligning), active: aligning },
              { label: 'Re-align', onClick: restartCalibration },
            ],
            [{ label: '▶ Start', onClick: start, primary: true }, songsButton, exitButton],
          ]
        : [[{ label: phase === 'paused' ? '▶ Resume' : '❚❚ Pause', onClick: togglePause, primary: true }, { label: '↻ Restart', onClick: start }, ...(phase === 'paused' ? [songsButton] : []), exitButton]]
  }

  return (
    <>
      <Trackers />
      <CalibrationListener />
      <AnchorManager />
      <TipMarkers />
      {frame && phaseCal === 'ready' && <KeyboardOverlay frame={frame} sessionRef={sessionRef} songRange={songRange} song={song} aligning={aligning} celebrating={phase === 'done' && (result?.stars ?? 0) >= 2} />}
      {phaseCal !== 'ready' ? (
        <FollowHead>
          <Panel title={title} status={status} body={body} rows={rows} position={ORIGIN} rotationY={0} />
        </FollowHead>
      ) : picking ? (
        <SongPicker
          currentId={stepId}
          position={panelPlacement.position}
          rotationY={panelPlacement.rotationY}
          onPick={pick}
          onClose={() => setPicking(false)}
        />
      ) : phase === 'playing' ? (
        <PlayingPanel sessionRef={sessionRef} total={song.notes.length} title={title} body={body} rows={rows} position={panelPlacement.position} rotationY={panelPlacement.rotationY} />
      ) : (
        <Panel title={title} status={status} body={body} rows={rows} position={panelPlacement.position} rotationY={panelPlacement.rotationY} />
      )}
      {aligning && frame && phaseCal === 'ready' && <AlignPanel frame={frame} songRange={songRange} onClose={() => setAligning(false)} />}
    </>
  )
}
