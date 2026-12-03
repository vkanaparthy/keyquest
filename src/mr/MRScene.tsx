import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { RoundedBox } from '@react-three/drei'
import { useXR } from '@react-three/xr'
import { CanvasTexture, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, SRGBColorSpace, Vector3 } from 'three'
import { findStep, nextStepId } from '../content/lessons'
import { PlaySession, type PlayResult } from '../engine/playSession'
import { useNoteEvents } from '../hooks'
import { celebrate, click, unlockAudio } from '../services/audio'
import { coachFeedback, type CoachConfig, type CoachReply } from '../services/coach'
import { heldNotes } from '../services/input'
import { PROVIDERS } from '../services/localAiClient'
import { PIANO_HIGH, PIANO_LOW, isBlackKey, noteName, pitchClass } from '../music/theory'
import type { Hand, PlayMode, SongStep } from '../music/types'
import { useAppStore } from '../store/useAppStore'
import { Button3D } from './Button3D'
import { useCardTexture } from './canvasTexture'
import { KEY, frameFromPresses, frameInFrontOf, frameTransform, keyCenterX, keyWidth, type KeyboardFrame } from './keyboardFrame'
import { handTips, headPose, useMRStore } from './mrStore'

/** Decorative meshes ignore pointers (fingers and rays pass straight through them). */
const NO_RAYCAST = () => null

const HAND_COLORS: Record<Hand, string> = { R: '#ff9f43', L: '#4aa8ff' }
const GOOD = '#3ddc97'
const WRONG = '#ff5d6c'
const HELD = '#b79cff'
const METERS_PER_SECOND = 0.15
const WATERFALL_HEIGHT = 0.36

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
    if (left || right) handTips.updated = performance.now()
  })
  return null
}

/** The fingertip that is pressing a key: the lower of the two tracked index fingertips. */
function pressingTip(): Vector3 | null {
  if (performance.now() - handTips.updated > 400) return null
  const tips = [handTips.left, handTips.right].filter((t): t is Vector3 => t !== null)
  if (tips.length === 0) return null
  return tips.reduce((a, b) => (b.y < a.y ? b : a)).clone()
}

/* ------------------------------------------------------------------ */
/* Calibration                                                        */
/* ------------------------------------------------------------------ */

function CalibrationListener() {
  const phase = useMRStore((s) => s.phase)
  const low = useMRStore((s) => s.low)
  const setLow = useMRStore((s) => s.setLow)
  const setFrame = useMRStore((s) => s.setFrame)
  const setNote = useMRStore((s) => s.setCalibrationNote)

  useNoteEvents((event) => {
    if (event.type !== 'on' || phase === 'ready') return
    if (isBlackKey(event.midi)) {
      setNote(`That was ${noteName(event.midi)}, a black key. Please press a white key.`)
      return
    }
    const tip = pressingTip()
    if (!tip) {
      setNote('I can’t see your hands. Put the controllers down so hand tracking takes over, then press the key again.')
      return
    }
    if (phase === 'low') {
      setLow({ position: tip, midi: event.midi })
      return
    }
    if (!low) return
    if (event.midi <= low.midi) {
      setNote(`That key (${noteName(event.midi)}) is not to the right of ${noteName(low.midi)}. Press a key far to the right.`)
      return
    }
    const result = frameFromPresses(low, { position: tip, midi: event.midi })
    if (!result) {
      setNote('Those keys are too close together. Press a white key at least an octave further right.')
      return
    }
    setFrame(
      result.frame,
      result.plausible
        ? `Calibrated: white keys measured ${result.whiteWidthMm} mm wide.`
        : `White keys measured ${result.whiteWidthMm} mm (expected about 23 mm). If the glow doesn’t line up, recalibrate.`,
    )
  })

  return null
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

function KeyGlows({ frame, sessionRef }: OverlayProps) {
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

  useFrame(() => {
    const s = sessionRef.current
    if (!s) return
    const metersPerBeat = METERS_PER_SECOND * s.secPerBeat
    s.song.notes.forEach((note, i) => {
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
      bar.material = j.status === 'hit' ? materials.hit : j.status === 'missed' ? materials.missed : materials[note.hand]
    })
  })

  if (!session) return null
  return (
    <group position={[0, 0, KEY.waterfallZ]}>
      {session.song.notes.map((note, i) => {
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

function KeyboardOverlay({ frame, sessionRef, songRange }: OverlayProps & { songRange: [number, number] | null }) {
  const { position, quaternion } = useMemo(() => frameTransform(frame), [frame])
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
      <KeyGlows frame={frame} sessionRef={sessionRef} />
      {cs.map((m) => (
        <CLabel key={m} midi={m} frame={frame} />
      ))}
      {songRange && (
        <>
          {/* Waterfall backdrop and hit line */}
          <mesh position={[(left + right) / 2, KEY.hitLineY + WATERFALL_HEIGHT / 2, KEY.waterfallZ - 0.006]} raycast={NO_RAYCAST}>
            <planeGeometry args={[right - left, WATERFALL_HEIGHT]} />
            <meshBasicMaterial color="#120f1d" transparent opacity={0.55} depthWrite={false} />
          </mesh>
          <mesh ref={lineRef} position={[(left + right) / 2, KEY.hitLineY, KEY.waterfallZ + 0.004]} raycast={NO_RAYCAST}>
            <planeGeometry args={[right - left, 0.003]} />
            <meshBasicMaterial color="#ffffff" transparent opacity={0.8} depthWrite={false} />
          </mesh>
          <Waterfall frame={frame} sessionRef={sessionRef} />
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
          color={b.primary ? '#ff9f43' : b.active ? '#6a5aa8' : '#2b2647'}
          hoverColor={b.primary ? '#ffb46b' : '#3b3460'}
          textColor={b.primary ? '#2a1600' : '#ffffff'}
          fontSize={fontSize}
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
}: {
  title: string
  status: string
  body: string
  rows: PanelButton[][]
  position: Vector3
  rotationY: number
}) {
  const textHeight = PANEL_H - rows.length * (BTN_H + 0.008) - 0.02
  const texture = useCardTexture(PANEL_W, textHeight, (s) => ({
    padding: s(16),
    header: { text: title, color: '#ffffff', size: s(20), weight: 800 },
    body: { text: body, color: '#e6e1f5', size: s(15), minSize: s(9), weight: 500, lineHeight: 1.3 },
    footer: { text: status, color: '#a39dbd', size: s(11), weight: 600 },
  }))
  return (
    <group position={position} rotation={[-0.15, rotationY, 0]}>
      <RoundedBox args={[PANEL_W, PANEL_H, 0.01]} radius={0.014} smoothness={3}>
        <meshBasicMaterial color="#14121f" transparent opacity={0.94} toneMapped={false} />
      </RoundedBox>
      <mesh position={[0, PANEL_H / 2 - textHeight / 2, 0.006]} raycast={NO_RAYCAST}>
        <planeGeometry args={[PANEL_W, textHeight]} />
        <meshBasicMaterial map={texture} transparent toneMapped={false} depthWrite={false} />
      </mesh>
      {rows.map((row, r) => (
        <ButtonRow key={r} buttons={row} y={-PANEL_H / 2 + 0.012 + BTN_H / 2 + (rows.length - 1 - r) * (BTN_H + 0.008)} />
      ))}
    </group>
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

  const phaseCal = useMRStore((s) => s.phase)
  const frame = useMRStore((s) => s.frame)
  const saved = useMRStore((s) => s.saved)
  const low = useMRStore((s) => s.low)
  const calibrationNote = useMRStore((s) => s.calibrationNote)
  const setFrame = useMRStore((s) => s.setFrame)
  const restartCalibration = useMRStore((s) => s.restartCalibration)
  const nudge = useMRStore((s) => s.nudge)

  const [mode, setMode] = useState<PlayMode>(step?.defaultMode ?? 'wait')
  const [tempo, setTempo] = useState(mode === 'practice' ? 0.7 : 1)
  const [phase, setPhase] = useState<Phase>('idle')
  const [result, setResult] = useState<PlayResult | null>(null)
  const [coach, setCoach] = useState<CoachReply | null>(null)
  const [showNudge, setShowNudge] = useState(false)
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
  useEffect(() => {
    if (!song) return
    sessionRef.current = new PlaySession(song, { mode, tempoScale: effectiveTempo, metronome: mode !== 'wait' })
    setPhase('idle')
    setResult(null)
    setCoach(null)
    force((n) => n + 1)
  }, [song, mode, effectiveTempo])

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
      recordStep(stepId, r.stars, r.accuracy)
      if (r.stars >= 2) celebrate()
      setCoach(null)
      void coachFeedback(r, coachConfig).then(setCoach)
    }
    session.start(performance.now())
    sessionRef.current = session
    setResult(null)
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

  // Where the panel goes: in front of the user while calibrating, beside the song once placed.
  const calibrationAnchor = useRef<{ position: Vector3; rotationY: number } | null>(null)
  if (phaseCal !== 'ready' && !calibrationAnchor.current) {
    const fwd = headPose.forward.clone().setY(0)
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1)
    fwd.normalize()
    const position = headPose.position.clone().addScaledVector(fwd, 0.55).add(new Vector3(0, -0.2, 0))
    calibrationAnchor.current = { position, rotationY: Math.atan2(-fwd.x, -fwd.z) }
  }
  if (phaseCal === 'ready') calibrationAnchor.current = null

  const panelPlacement = useMemo(() => {
    if (!frame) return calibrationAnchor.current ?? { position: new Vector3(0, 1.2, -0.6), rotationY: 0 }
    const { position, quaternion } = frameTransform(frame)
    const lo = songRange ? songRange[0] : 60
    const localX = keyCenterX(frame, lo) - PANEL_W / 2 - 0.06
    const local = new Vector3(localX, 0.2, KEY.waterfallZ + 0.02)
    const world = local.applyQuaternion(quaternion).add(position)
    // Face the player (the keyboard's "toward" direction), turned a little toward the keys.
    const toward = new Vector3(0, 0, 1).applyQuaternion(quaternion)
    return { position: world, rotationY: Math.atan2(toward.x, toward.z) + 0.35 }
  }, [frame, songRange])

  if (!step || !song) {
    return null
  }

  const exitButton: PanelButton = { label: 'Exit', onClick: onExit }
  let title = step.title
  let status = `${PROVIDERS[settings.provider].label} coach · latency ${settings.latencyMs} ms`
  let body = ''
  let rows: PanelButton[][] = []

  if (phaseCal !== 'ready') {
    title = phaseCal === 'low' ? 'Line up with your piano (1 of 2)' : 'Line up with your piano (2 of 2)'
    body =
      phaseCal === 'low'
        ? 'With ONE index finger, press the lowest white key on the far left of your piano. Keep your other hand off the keys. (Hand tracking: put the controllers down.)'
        : `Got ${low ? noteName(low.midi) : 'it'}! Now press the highest white key on the far right with one index finger.`
    if (calibrationNote) body += `\n\n${calibrationNote}`
    status = 'Your piano must be connected to the Mac with KeyQuest open there.'
    rows = [
      [
        ...(saved ? [{ label: 'Use last placement', onClick: () => setFrame(saved, 'Using the placement from last time.') }] : []),
        {
          label: 'Stand-in keyboard',
          onClick: () => setFrame(frameInFrontOf(headPose.position, headPose.forward), 'Stand-in keyboard (not lined up with a real piano).'),
        },
        exitButton,
      ],
    ]
  } else if (phase === 'done' && result) {
    const stars = '★'.repeat(result.stars) + '☆'.repeat(3 - result.stars)
    title = `${stars}  ${result.accuracy}%`
    body = `${result.hits}/${result.total} notes · ${result.wrongPresses} wrong keys${result.mode !== 'wait' && result.avgOffsetMs !== null ? ` · ${result.avgOffsetMs > 0 ? '+' : ''}${result.avgOffsetMs} ms timing` : ''}\n\n${
      coach ? coach.text : kid ? 'Coach Owl is thinking…' : 'Coach is listening back…'
    }`
    const next = nextStepId(stepId)
    const nextEntry = next ? findStep(next) : undefined
    rows = [
      [
        { label: '↻ Again', onClick: start, primary: true },
        ...(nextEntry?.step.kind === 'song' && result.stars >= 2
          ? [{ label: 'Next song →', onClick: () => go({ name: 'mr', stepId: next! }) }]
          : []),
        { label: mode === 'wait' ? 'Try Practice' : mode === 'practice' ? 'Try Perform' : 'Try Wait', onClick: () => setMode(mode === 'wait' ? 'practice' : mode === 'practice' ? 'perform' : 'wait') },
        exitButton,
      ],
    ]
  } else {
    body =
      phase === 'paused'
        ? 'Paused. Press Resume when you’re ready.'
        : phase === 'playing'
          ? `${mode === 'wait' ? 'The music waits for each note.' : 'Keep going, even after a slip!'}`
          : `${kid && step.kidText ? step.kidText : step.text}\n\nOrange = right hand, blue = left hand. Notes fall onto your keys; the number is the finger.`
    if (calibrationNote && phase === 'idle') status = calibrationNote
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
              { label: showNudge ? 'Hide adjust' : 'Adjust overlay', onClick: () => setShowNudge(!showNudge) },
              { label: 'Recalibrate', onClick: restartCalibration },
            ],
            ...(showNudge
              ? [
                  [
                    { label: '◀ 2mm', onClick: () => nudge(0, -0.002) },
                    { label: '2mm ▶', onClick: () => nudge(0, 0.002) },
                    { label: '▲ up', onClick: () => nudge(1, 0.002) },
                    { label: '▼ down', onClick: () => nudge(1, -0.002) },
                    { label: 'Closer', onClick: () => nudge(2, 0.004) },
                    { label: 'Farther', onClick: () => nudge(2, -0.004) },
                  ],
                ]
              : []),
            [{ label: '▶ Start', onClick: start, primary: true }, exitButton],
          ]
        : [[{ label: phase === 'paused' ? '▶ Resume' : '❚❚ Pause', onClick: togglePause, primary: true }, { label: '↻ Restart', onClick: start }, exitButton]]
  }

  return (
    <>
      <Trackers />
      <CalibrationListener />
      <TipMarkers />
      {frame && phaseCal === 'ready' && <KeyboardOverlay frame={frame} sessionRef={sessionRef} songRange={songRange} />}
      <Panel title={title} status={status} body={body} rows={rows} position={panelPlacement.position} rotationY={panelPlacement.rotationY} />
    </>
  )
}
