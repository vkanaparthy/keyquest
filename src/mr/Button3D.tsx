import { useRef, useState } from 'react'
import { RoundedBox } from '@react-three/drei'
import type { ThreeEvent } from '@react-three/fiber'
import { Vector3, type Group } from 'three'
import { useCardTexture } from './canvasTexture'

type Vec3 = [number, number, number]

export interface Button3DProps {
  label: string
  onClick: () => void
  position?: Vec3
  width: number
  height: number
  depth?: number
  color: string
  hoverColor?: string
  disabledColor?: string
  textColor: string
  /** Font size in px at 1000 px/m (e.g. 15 ≈ 1.5 cm tall glyphs). */
  fontSize?: number
  fontWeight?: number
  disabled?: boolean
}

/** The pointer library reads this off the object; its JSX types don't list it. */
const IGNORE_POINTERS = { pointerEvents: 'none' }

/** Shaky tracking at the surface must not press twice. */
const REPOKE_MS = 200
/**
 * How far behind a button's middle (m) a poke may be first seen. Further back, the finger went
 * through and is on its way out: it must not press again, or press a button that just appeared.
 */
const BEHIND_M = 0.01

/**
 * A pressable 3D button: a rounded slab plus a canvas-texture label. Works with mouse
 * clicks on desktop and with controller rays, hand rays and finger pokes in XR.
 *
 * It doesn't use the library's click event, which is dropped when a press lasts over 0.3 s or
 * ends on a different mesh: slow pinches and pokes then did nothing. In XR the button acts as
 * soon as it is pinched or touched; a mouse acts on release, so a drag can still be abandoned.
 */
export function Button3D({
  label,
  onClick,
  position = [0, 0, 0],
  width,
  height,
  depth = 0.012,
  color,
  hoverColor,
  disabledColor = '#8a8f99',
  textColor,
  fontSize = 15,
  fontWeight = 600,
  disabled = false,
}: Button3DProps) {
  const [hovered, setHovered] = useState(false)
  const [pressed, setPressed] = useState(false)

  /** The mouse pointer that went down on this button and hasn't left it. */
  const heldBy = useRef<number | null>(null)
  /** When a finger last left this button. */
  const pokeEnded = useRef(-Infinity)
  /**
   * Whether a finger is on this button. When a poke makes its button vanish, the library reports
   * that finger lifting on the next button it nears; that must not count as a poke of this one.
   */
  const poking = useRef(false)
  const endPoke = () => {
    if (poking.current) pokeEnded.current = performance.now()
    poking.current = false
  }
  const groupRef = useRef<Group>(null)
  const pokedFromFront = (e: ThreeEvent<PointerEvent>) => {
    // The pointer library adds the fingertip's position to its events.
    const tip = (e as unknown as { pointerPosition?: Vector3 }).pointerPosition
    return !tip || !groupRef.current || groupRef.current.worldToLocal(tip.clone()).z > -BEHIND_M
  }
  const press = () => {
    if (!disabled) onClick()
  }

  const texture = useCardTexture(width, height, (s) => ({
    padding: s(4),
    body: {
      text: label,
      color: textColor,
      size: s(fontSize),
      minSize: s(fontSize * 0.7),
      weight: fontWeight,
      align: 'center',
      valign: 'middle',
      lineHeight: 1.1,
    },
  }))

  const fill = disabled ? disabledColor : hovered ? (hoverColor ?? color) : color
  const scale = pressed && !disabled ? 0.95 : 1

  const setCursor = (value: string) => {
    if (typeof document !== 'undefined') document.body.style.cursor = value
  }

  return (
    <group
      ref={groupRef}
      position={position}
      scale={[scale, scale, scale]}
      onPointerDown={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation()
        setPressed(true)
        if (isMouse(e)) heldBy.current = e.pointerId
        else if (e.pointerType === 'ray') press()
        else if (e.pointerType === 'touch') {
          poking.current = true
          if (performance.now() - pokeEnded.current > REPOKE_MS && pokedFromFront(e)) press()
        }
      }}
      onPointerUp={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation()
        setPressed(false)
        if (e.pointerType === 'touch') endPoke()
        const held = heldBy.current === e.pointerId
        heldBy.current = null
        if (held) press()
      }}
      onPointerOver={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation()
        setHovered(true)
        setCursor(disabled ? 'not-allowed' : 'pointer')
      }}
      onPointerOut={(e: ThreeEvent<PointerEvent>) => {
        heldBy.current = null
        if (e.pointerType === 'touch') endPoke()
        setHovered(false)
        setPressed(false)
        setCursor('auto')
      }}
    >
      <RoundedBox args={[width, height, depth]} radius={Math.min(height, width) * 0.28} smoothness={3}>
        <meshBasicMaterial color={fill} toneMapped={false} />
      </RoundedBox>
      {/* Only the slab is a target, so a press can't start on one mesh and end on the other. */}
      <mesh position={[0, 0, depth / 2 + 0.0008]} {...IGNORE_POINTERS}>
        <planeGeometry args={[width, height]} />
        <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} opacity={disabled ? 0.6 : 1} />
      </mesh>
    </group>
  )
}

/** A pointer from the 2D page (mouse, trackpad or touchscreen), not from the headset. */
function isMouse(e: ThreeEvent<PointerEvent>): boolean {
  // 'forward-mouse' on the desktop preview, 'screen-…' for handheld AR.
  return e.pointerType.startsWith('forward-') || e.pointerType.startsWith('screen-')
}
