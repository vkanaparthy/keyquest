import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, CanvasTexture, Color, Points, PointsMaterial } from 'three'
import { drawScenery } from '../themes/scenery'
import { reducedMotion, seededRandom, type Season } from '../themes/seasons'
import { createCanvasSurface } from './canvasTexture'
import { KEY } from './keyboardFrame'

/**
 * A season around the piano, in keyboard space. Everything sits behind the falling notes and the
 * staff and above the keys, so it never covers the keys, your hands or the music. Drawn first
 * (negative renderOrder) because see-through objects are otherwise sorted by their centres.
 */

const NO_RAYCAST = () => null
const WIDTH = 1.9
const HEIGHT = 0.85
const BOTTOM = 0.05
const BACK_Z = KEY.waterfallZ - 0.4
const DRIFT_COUNT = 130

/** Soft round dot, shared by all the points. */
function dotTexture(): CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 32
  const ctx = canvas.getContext('2d')!
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.4, 'rgba(255,255,255,0.8)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 32, 32)
  return new CanvasTexture(canvas)
}

function Backdrop({ season }: { season: Season }) {
  const texture = useMemo(() => {
    const { ctx, texture, widthPx: w, heightPx: h } = createCanvasSurface(WIDTH, HEIGHT, 700)
    drawScenery(ctx, w, h, season.id)
    // Sky behind the drawing, then fade the edges so it melts into the room.
    ctx.globalCompositeOperation = 'destination-over'
    const sky = ctx.createLinearGradient(0, 0, 0, h)
    sky.addColorStop(0, season.sky[0])
    sky.addColorStop(1, season.sky[1])
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, w, h)
    ctx.globalCompositeOperation = 'destination-in'
    for (const [x1, y1, stops] of [
      [w, 0, [0, 0.12, 0.88, 1]],
      [0, h, [0, 0.16, 0.92, 1]],
    ] as const) {
      const fade = ctx.createLinearGradient(0, 0, x1, y1)
      stops.forEach((s, i) => fade.addColorStop(s, i === 0 || i === 3 ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,1)'))
      ctx.fillStyle = fade
      ctx.fillRect(0, 0, w, h)
    }
    ctx.globalCompositeOperation = 'source-over'
    texture.needsUpdate = true
    return texture
  }, [season])
  useEffect(() => () => texture.dispose(), [texture])
  return (
    <mesh position={[0, BOTTOM + HEIGHT / 2, BACK_Z]} renderOrder={-3} raycast={NO_RAYCAST}>
      <planeGeometry args={[WIDTH, HEIGHT]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  )
}

function usePoints(count: number, size: number, vertexColors: boolean) {
  const points = useMemo(() => {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3))
    if (vertexColors) geometry.setAttribute('color', new BufferAttribute(new Float32Array(count * 4), 4))
    const material = new PointsMaterial({ size, map: dotTexture(), transparent: true, depthWrite: false, vertexColors, toneMapped: false })
    const p = new Points(geometry, material)
    p.frustumCulled = false
    p.raycast = NO_RAYCAST
    return p
  }, [count, size, vertexColors])
  useEffect(
    () => () => {
      points.geometry.dispose()
      const material = points.material as PointsMaterial
      material.map?.dispose()
      material.dispose()
    },
    [points],
  )
  return points
}

/** Snow falling, or sparkles hanging in the air, between the backdrop and the notes. */
function Drift({ season }: { season: Season }) {
  const points = usePoints(DRIFT_COUNT, season.drift === 'snow' ? 0.011 : 0.009, false)
  const still = useMemo(reducedMotion, [])
  const pieces = useMemo(() => {
    const rand = seededRandom(23)
    return Array.from({ length: DRIFT_COUNT }, () => ({
      x: (rand() - 0.5) * WIDTH * 0.9,
      y: rand() * HEIGHT * 0.85,
      z: BACK_Z + 0.03 + rand() * 0.3,
      speed: 0.025 + rand() * 0.035,
      phase: rand() * Math.PI * 2,
    }))
  }, [])
  useFrame((state) => {
    const t = still ? 0 : state.clock.elapsedTime
    const position = points.geometry.getAttribute('position') as BufferAttribute
    const span = HEIGHT * 0.85
    pieces.forEach((p, i) => {
      const fall = season.drift === 'snow' ? p.speed * t : 0
      const y = (((p.y - fall) % span) + span) % span
      position.setXYZ(i, p.x + Math.sin(t * 0.6 + p.phase) * 0.015, BOTTOM + y, p.z)
    })
    position.needsUpdate = true
    ;(points.material as PointsMaterial).opacity = season.drift === 'snow' ? 0.85 : 0.6 + 0.3 * Math.sin(t * 1.6)
  })
  useEffect(() => {
    const material = points.material as PointsMaterial
    material.color.set(season.driftColor)
    points.renderOrder = -2
  }, [points, season])
  return <primitive object={points} />
}

const BURSTS = 6
const SPARKS = 64
const BURST_SECONDS = 2
const BURST_GAP = 0.35

/** Fireworks (or a puff of snow stars) above the staff after a well-played song. */
function Burst({ season }: { season: Season }) {
  const points = usePoints(BURSTS * SPARKS, 0.026, true)
  const started = useRef<number | null>(null)
  const sparks = useMemo(() => {
    const rand = seededRandom(41)
    const centres = Array.from({ length: BURSTS }, (_, b) => [(b % 2 ? 0.5 : -0.5) * (0.6 + rand() * 0.5), 0.62 + rand() * 0.18])
    return Array.from({ length: BURSTS * SPARKS }, (_, i) => {
      const burst = Math.floor(i / SPARKS)
      const a = rand() * Math.PI * 2
      const speed = 0.2 + rand() * 0.35
      return { burst, x: centres[burst][0], y: centres[burst][1], vx: Math.cos(a) * speed, vy: Math.sin(a) * speed }
    })
  }, [])
  const colors = useMemo(() => season.burstColors.map((c) => new Color(c)), [season])
  useEffect(() => {
    points.renderOrder = -1
  }, [points])
  useFrame((state) => {
    started.current ??= state.clock.elapsedTime
    const t = state.clock.elapsedTime - started.current
    points.visible = t < BURSTS * BURST_GAP + BURST_SECONDS
    if (!points.visible) return
    const position = points.geometry.getAttribute('position') as BufferAttribute
    const color = points.geometry.getAttribute('color') as BufferAttribute
    sparks.forEach((s, i) => {
      const age = t - s.burst * BURST_GAP
      const live = age > 0 && age < BURST_SECONDS
      const reach = (1 - Math.exp(-age * 2.5)) / 1.6
      const fade = live ? 1 - age / BURST_SECONDS : 0
      position.setXYZ(i, s.x + s.vx * reach, s.y + s.vy * reach - 0.03 * age * age, BACK_Z + 0.08)
      const c = colors[s.burst % colors.length]
      // Fade to see-through, not to black: black would show as dark specks over the real room.
      color.setXYZW(i, c.r, c.g, c.b, fade)
    })
    position.needsUpdate = true
    color.needsUpdate = true
  })
  return <primitive object={points} />
}

export function SeasonScene({ season, centerX, celebrating }: { season: Season; centerX: number; celebrating: boolean }) {
  return (
    <group position={[centerX, 0, 0]}>
      <Backdrop season={season} />
      {season.drift !== 'none' && <Drift season={season} />}
      {celebrating && season.burstColors.length > 0 && !reducedMotion() && <Burst season={season} />}
    </group>
  )
}
