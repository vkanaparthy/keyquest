import { useEffect, useRef } from 'react'
import type { PlaySession } from '../engine/playSession'
import { emitNote, heldNotes } from '../services/input'
import { MIDDLE_C, isBlackKey, letterName, noteName, octaveOf, pitchClass } from '../music/theory'
import type { Hand } from '../music/types'

/**
 * One canvas that draws the falling-note piano roll above an on-screen keyboard.
 *
 * - With a `session`, the roll shows the song's notes falling onto the keys.
 * - With `freePlay`, notes you play rise up from the keys as glowing trails.
 * - With neither, it's just a keyboard (used by the intro and key-finding games).
 *
 * Everything is drawn from refs every animation frame, so React re-renders are not
 * needed while playing.
 */

export const HAND_COLORS: Record<Hand, string> = { R: '#ff9f43', L: '#4aa8ff' }
const GOOD = '#3ddc97'
const WRONG = '#ff5d6c'
const HELD = '#b79cff'
const PX_PER_SECOND = 210

export interface KeyHighlight {
  color: string
  label?: string
  /** Pulse softly to draw attention. */
  pulse?: boolean
}

export interface KeyboardCanvasProps {
  range: [number, number]
  session?: PlaySession | null
  /** Called every frame before drawing (used to advance the play session). */
  onFrame?: (now: number) => void
  highlights?: Map<number, KeyHighlight>
  /** Extra per-key color for a short moment (games): midi -> kind. */
  flash?: Map<number, { kind: 'good' | 'wrong'; until: number }>
  showNoteNames?: boolean
  kid?: boolean
  freePlay?: boolean
  /** Hide the C labels and Middle C marker (the key-finding games would give answers away). */
  hideLabels?: boolean
  /** Fraction of the height used by the keyboard when a roll is shown. */
  keyboardFraction?: number
  className?: string
}

interface KeyRect {
  midi: number
  x: number
  w: number
  black: boolean
}

/** Offsets that nudge black keys like on a real piano (fraction of black key width). */
const BLACK_NUDGE: Record<number, number> = { 1: -0.12, 3: 0.12, 6: -0.14, 8: 0, 10: 0.14 }

export function layoutKeys(range: [number, number], width: number): KeyRect[] {
  const [lo, hi] = range
  const whites: number[] = []
  for (let m = lo; m <= hi; m++) if (!isBlackKey(m)) whites.push(m)
  const ww = width / Math.max(1, whites.length)
  const bw = ww * 0.6
  const rects: KeyRect[] = []
  whites.forEach((m, i) => rects.push({ midi: m, x: i * ww, w: ww, black: false }))
  for (let m = lo; m <= hi; m++) {
    if (!isBlackKey(m)) continue
    const nextWhite = whites.indexOf(m + 1)
    const boundary = nextWhite >= 0 ? nextWhite * ww : whites.indexOf(m - 1) * ww + ww
    rects.push({ midi: m, x: boundary - bw / 2 + bw * (BLACK_NUDGE[pitchClass(m)] ?? 0), w: bw, black: true })
  }
  return rects
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`
}

interface Trail {
  midi: number
  start: number
  end: number | null
  velocity: number
}

export function KeyboardCanvas(props: KeyboardCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const propsRef = useRef(props)
  propsRef.current = props
  const trailsRef = useRef<Trail[]>([])
  const pointerKeys = useRef(new Map<number, number>())

  // Free-play trails come from the input bus.
  useEffect(() => {
    if (!props.freePlay) return
    const poll = window.setInterval(() => {
      const now = performance.now()
      const trails = trailsRef.current
      heldNotes.forEach((info, midi) => {
        const open = trails.find((t) => t.midi === midi && t.end === null)
        if (!open) trails.push({ midi, start: info.since, end: null, velocity: info.velocity })
      })
      trails.forEach((t) => {
        if (t.end === null && !heldNotes.has(t.midi)) t.end = now
      })
      trailsRef.current = trails.filter((t) => t.end === null || now - t.end < 6000)
    }, 16)
    return () => window.clearInterval(poll)
  }, [props.freePlay])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    let raf = 0

    const draw = (now: number) => {
      const p = propsRef.current
      p.onFrame?.(now)
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const cssW = canvas.clientWidth
      const cssH = canvas.clientHeight
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr)
        canvas.height = Math.round(cssH * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cssW, cssH)

      const hasRoll = Boolean(p.session || p.freePlay)
      const kbH = hasRoll ? Math.min(190, Math.max(110, cssH * (p.keyboardFraction ?? 0.26))) : cssH
      const kbY = cssH - kbH
      const keys = layoutKeys(p.range, cssW)
      const keyByMidi = new Map(keys.map((k) => [k.midi, k]))
      const session = p.session ?? null

      /* ---------------- roll ---------------- */
      if (hasRoll) {
        const grad = ctx.createLinearGradient(0, 0, 0, kbY)
        grad.addColorStop(0, '#120f1d')
        grad.addColorStop(1, '#1c1730')
        ctx.fillStyle = grad
        ctx.fillRect(0, 0, cssW, kbY)

        // Lanes behind black keys help the eye line notes up with keys.
        keys.forEach((k) => {
          if (k.black) {
            ctx.fillStyle = 'rgba(255,255,255,0.025)'
            ctx.fillRect(k.x, 0, k.w, kbY)
          } else if (pitchClass(k.midi) === 0) {
            ctx.fillStyle = 'rgba(255,255,255,0.07)'
            ctx.fillRect(k.x, 0, 1, kbY)
          }
        })
      }

      if (session) {
        const pxPerBeat = PX_PER_SECOND * session.secPerBeat
        const hitY = kbY - 3
        const beat = session.beat
        const bar = session.song.beatsPerBar

        // Beat and bar lines.
        const firstLine = Math.ceil(beat)
        for (let b = firstLine; b <= beat + kbY / pxPerBeat + 1; b++) {
          const y = hitY - (b - beat) * pxPerBeat
          const isBar = ((b % bar) + bar) % bar === 0
          ctx.fillStyle = isBar ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)'
          ctx.fillRect(0, y, cssW, isBar ? 1.5 : 1)
          if (isBar && b >= 0 && b < session.endBeat) {
            ctx.fillStyle = 'rgba(255,255,255,0.35)'
            ctx.font = '600 11px ui-rounded, system-ui, sans-serif'
            ctx.textAlign = 'left'
            ctx.fillText(String(b / bar + 1), 6, y - 4)
          }
        }

        // Notes.
        session.song.notes.forEach((note, i) => {
          const k = keyByMidi.get(note.midi)
          if (!k) return
          const j = session.judgements[i]
          const bottom = hitY - (note.start - beat) * pxPerBeat
          const top = bottom - note.dur * pxPerBeat
          if (top > kbY || bottom < -20) return
          const pad = k.black ? 1 : Math.max(2, k.w * 0.1)
          const x = k.x + pad
          const w = k.w - pad * 2
          const h = Math.max(8, bottom - top - 2)
          const base = HAND_COLORS[note.hand]
          let fill = base
          let alpha = 1
          if (j.status === 'hit') {
            fill = GOOD
            alpha = 0.55
          } else if (j.status === 'missed') {
            fill = '#6b6680'
            alpha = 0.55
          }
          ctx.globalAlpha = alpha
          roundRect(ctx, x, bottom - h, w, h, Math.min(8, w / 3))
          ctx.fillStyle = fill
          ctx.fill()
          if (j.holding) {
            ctx.lineWidth = 2
            ctx.strokeStyle = '#ffffff'
            ctx.stroke()
          }
          ctx.globalAlpha = 1

          // Finger number (and note name) at the bottom of the bar.
          const r = Math.min(w * 0.36, 11)
          if (note.finger && h > r * 2 + 2 && j.status !== 'missed') {
            ctx.beginPath()
            ctx.arc(x + w / 2, bottom - r - 3, r, 0, Math.PI * 2)
            ctx.fillStyle = 'rgba(255,255,255,0.92)'
            ctx.fill()
            ctx.fillStyle = '#1b1630'
            ctx.font = `700 ${Math.round(r * 1.25)}px ui-rounded, system-ui, sans-serif`
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(String(note.finger), x + w / 2, bottom - r - 2.5)
            ctx.textBaseline = 'alphabetic'
          }
          if (p.showNoteNames && h > r * 4 + 8 && j.status === 'pending') {
            ctx.fillStyle = 'rgba(20,16,35,0.75)'
            ctx.font = `700 ${Math.round(Math.min(15, w * 0.42))}px ui-rounded, system-ui, sans-serif`
            ctx.textAlign = 'center'
            ctx.fillText(letterName(note.midi), x + w / 2, bottom - r * 2 - 10)
          }
        })

        // Hit line.
        const pulse = session.waiting ? 0.55 + 0.45 * Math.sin(now / 160) : 0.8
        ctx.fillStyle = withAlpha('#ffffff', 0.25 + 0.3 * pulse)
        ctx.fillRect(0, hitY - 1, cssW, 3)

        // Count-in numbers before the first beat.
        if (beat < 0 && session.mode !== 'wait' && session.started && !session.paused) {
          const n = Math.ceil(-beat)
          if (n <= session.leadInBeats) {
            ctx.fillStyle = 'rgba(255,255,255,0.85)'
            ctx.font = `800 ${p.kid ? 96 : 72}px ui-rounded, system-ui, sans-serif`
            ctx.textAlign = 'center'
            ctx.fillText(String(n), cssW / 2, kbY * 0.55)
          }
        }
      }

      /* ---------------- free-play trails ---------------- */
      if (p.freePlay) {
        const hitY = kbY - 3
        trailsRef.current.forEach((t) => {
          const k = keyByMidi.get(t.midi)
          if (!k) return
          const y0 = hitY - (now - t.start) / 1000 * PX_PER_SECOND
          const y1 = t.end === null ? hitY : hitY - (now - t.end) / 1000 * PX_PER_SECOND
          if (y1 < -10) return
          const pad = k.black ? 1 : Math.max(2, k.w * 0.1)
          const hue = (pitchClass(t.midi) * 30 + 260) % 360
          ctx.globalAlpha = 0.35 + 0.6 * (t.velocity / 127)
          roundRect(ctx, k.x + pad, Math.max(-10, y0), k.w - pad * 2, Math.max(6, y1 - y0), 6)
          ctx.fillStyle = `hsl(${hue} 85% 65%)`
          ctx.fill()
          ctx.globalAlpha = 1
        })
        ctx.fillStyle = 'rgba(255,255,255,0.4)'
        ctx.fillRect(0, hitY - 1, cssW, 2)
      }

      /* ---------------- keyboard ---------------- */
      const upcoming = session ? session.upcomingMidis(session.waiting ? 0.01 : 0.6) : new Set<number>()
      const upcomingHand = new Map<number, Hand>()
      if (session) {
        session.song.notes.forEach((n, i) => {
          if (upcoming.has(n.midi) && session.judgements[i].status === 'pending') upcomingHand.set(n.midi, n.hand)
        })
      }
      const flashFor = (midi: number) => {
        const f = session?.keyFlash.get(midi) ?? p.flash?.get(midi)
        return f && f.until > now ? f.kind : null
      }

      const drawKey = (k: KeyRect) => {
        const whiteH = kbH - 4
        const h = k.black ? whiteH * 0.62 : whiteH
        const y = kbY + 2
        const held = heldNotes.has(k.midi)
        const flash = flashFor(k.midi)
        const hl = p.highlights?.get(k.midi)
        // Base key color first, then any highlight blended on top of it (so tints stay bright on white keys).
        let overlay: string | null = null
        if (hl) {
          const a = hl.pulse ? 0.55 + 0.35 * Math.sin(now / 180) : 0.85
          overlay = withAlpha(hl.color, k.black ? Math.min(1, a + 0.1) : a)
        }
        const hand = upcomingHand.get(k.midi)
        if (hand) {
          const a = session?.waiting ? 0.6 + 0.35 * Math.sin(now / 150) : 0.5
          overlay = withAlpha(HAND_COLORS[hand], a)
        }
        if (held) overlay = flash === 'wrong' ? WRONG : flash === 'good' || (session && flash) ? GOOD : HELD
        if (flash && !held) overlay = flash === 'good' ? GOOD : WRONG

        roundRect(ctx, k.x + (k.black ? 0 : 1), y - (k.black ? 2 : 0), k.w - (k.black ? 0 : 2), h, k.black ? 4 : 6)
        ctx.fillStyle = k.black ? '#1d1a26' : '#f7f5ef'
        ctx.fill()
        if (overlay) {
          ctx.fillStyle = overlay
          ctx.fill()
        }
        if (!k.black) {
          ctx.lineWidth = 1
          ctx.strokeStyle = 'rgba(0,0,0,0.25)'
          ctx.stroke()
        } else {
          // Glossy top edge.
          ctx.fillStyle = 'rgba(255,255,255,0.08)'
          ctx.fillRect(k.x + 2, y, k.w - 4, 3)
        }

        // Labels.
        const labelSize = Math.round(Math.min(p.kid ? 17 : 14, k.w * (k.black ? 0.5 : 0.42)))
        ctx.textAlign = 'center'
        if (hl?.label) {
          ctx.font = `800 ${labelSize + 2}px ui-rounded, system-ui, sans-serif`
          ctx.fillStyle = k.black ? '#ffffff' : '#1b1630'
          const words = hl.label.split(' ')
          const ly = y + h - 10
          words.forEach((word, wi) => ctx.fillText(word, k.x + k.w / 2, ly - (words.length - 1 - wi) * (labelSize + 3)))
        }
        if (!k.black && !p.hideLabels && !hl?.label) {
          const isC = pitchClass(k.midi) === 0
          if (p.showNoteNames || isC) {
            ctx.font = `${isC ? 700 : 600} ${labelSize}px ui-rounded, system-ui, sans-serif`
            ctx.fillStyle = isC ? 'rgba(27,22,48,0.85)' : 'rgba(27,22,48,0.5)'
            ctx.fillText(isC && !p.showNoteNames ? noteName(k.midi) : isC ? `C${octaveOf(k.midi)}` : letterName(k.midi), k.x + k.w / 2, y + h - 10)
          }
          if (k.midi === MIDDLE_C) {
            ctx.beginPath()
            ctx.arc(k.x + k.w / 2, y + h - 10 - labelSize - 6, 3.5, 0, Math.PI * 2)
            ctx.fillStyle = '#ff9f43'
            ctx.fill()
          }
        }
      }

      ctx.fillStyle = '#0c0a14'
      ctx.fillRect(0, kbY, cssW, kbH)
      keys.filter((k) => !k.black).forEach(drawKey)
      keys.filter((k) => k.black).forEach(drawKey)
      // Felt strip above the keys.
      ctx.fillStyle = '#7a1f3d'
      ctx.fillRect(0, kbY, cssW, 2)

      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  /* ---------------- on-screen keyboard input ---------------- */

  const keyAt = (clientX: number, clientY: number): number | null => {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    const x = clientX - rect.left
    const y = clientY - rect.top
    const p = propsRef.current
    const hasRoll = Boolean(p.session || p.freePlay)
    const kbH = hasRoll ? Math.min(190, Math.max(110, rect.height * (p.keyboardFraction ?? 0.26))) : rect.height
    const kbY = rect.height - kbH
    if (y < kbY) return null
    const keys = layoutKeys(p.range, rect.width)
    const blackH = (kbH - 4) * 0.62
    const black = keys.find((k) => k.black && x >= k.x && x <= k.x + k.w && y <= kbY + 2 + blackH)
    if (black) return black.midi
    return keys.find((k) => !k.black && x >= k.x && x < k.x + k.w)?.midi ?? null
  }

  const press = (pointerId: number, midi: number | null) => {
    const current = pointerKeys.current.get(pointerId)
    if (current === midi) return
    if (current !== undefined) {
      pointerKeys.current.delete(pointerId)
      emitNote({ type: 'off', midi: current, velocity: 0, source: 'screen', time: performance.now() })
    }
    if (midi !== null) {
      pointerKeys.current.set(pointerId, midi)
      emitNote({ type: 'on', midi, velocity: 85, source: 'screen', time: performance.now() })
    }
  }

  return (
    <canvas
      ref={canvasRef}
      className={props.className ?? 'keyboard-canvas'}
      onPointerDown={(e) => {
        const midi = keyAt(e.clientX, e.clientY)
        if (midi === null) return
        e.currentTarget.setPointerCapture(e.pointerId)
        press(e.pointerId, midi)
      }}
      onPointerMove={(e) => {
        if (!pointerKeys.current.has(e.pointerId)) return
        press(e.pointerId, keyAt(e.clientX, e.clientY))
      }}
      onPointerUp={(e) => press(e.pointerId, null)}
      onPointerCancel={(e) => press(e.pointerId, null)}
    />
  )
}
