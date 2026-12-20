import { useEffect, useRef, type RefObject } from 'react'
import type { PlaySession } from '../engine/playSession'
import type { Song } from '../music/types'
import { marksFor } from './marks'
import { GrandStaff, staffFontsReady } from './staff'

/** Most moments in one bar where a note starts: busy bars need more width to stay readable. */
function busiestBar(song: Song): number {
  const perBar = new Map<number, number>()
  for (const start of new Set(song.notes.map((n) => n.start))) {
    const bar = Math.floor(start / song.beatsPerBar)
    perBar.set(bar, (perBar.get(bar) ?? 0) + 1)
  }
  return Math.max(0, ...perBar.values())
}

/**
 * The grand staff above the piano roll on the 2D page. Loaded lazily (the notation library and
 * its music font are about 1 MB), so screens without songs don't pay for it.
 */
export default function StaffPanel({ song, sessionRef }: { song: Song; sessionRef: RefObject<PlaySession | null> }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const cursorRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const host = hostRef.current
    const cursor = cursorRef.current
    if (!host || !cursor) return
    let staff: GrandStaff | null = null
    let raf = 0
    let cancelled = false
    let builtWidth = 0
    let dpr = 1

    const build = () => {
      const cssWidth = Math.round(host.clientWidth)
      if (cssWidth < 200 || cssWidth === builtWidth) return
      builtWidth = cssWidth
      dpr = Math.min(2, window.devicePixelRatio || 1)
      const bars = cssWidth < 720 || busiestBar(song) > 10 ? 2 : 4
      const cssHeight = Math.round(Math.min(230, Math.max(150, cssWidth / (bars === 4 ? 3.4 : 2.3))))
      staff = new GrandStaff({ width: cssWidth * dpr, height: cssHeight * dpr, barsPerLine: bars })
      staff.canvas.style.width = `${cssWidth}px`
      staff.canvas.style.height = `${cssHeight}px`
      staff.canvas.className = 'staff-canvas'
      host.querySelector('canvas')?.remove()
      host.prepend(staff.canvas)
      staff.setSong(song)
    }

    const frame = () => {
      raf = requestAnimationFrame(frame)
      if (!staff) return
      const session = sessionRef.current && sessionRef.current.song === song ? sessionRef.current : null
      const beat = session ? session.beat : 0
      staff.update(beat, marksFor(session, song.notes.length))
      const x = staff.cursorX(beat)
      if (x === null) {
        cursor.style.display = 'none'
      } else {
        cursor.style.display = 'block'
        cursor.style.transform = `translateX(${x / dpr}px)`
        cursor.style.top = `${staff.staffTopY / dpr}px`
        cursor.style.height = `${(staff.staffBottomY - staff.staffTopY) / dpr}px`
      }
    }

    void staffFontsReady().then(() => {
      if (cancelled) return
      build()
      frame()
    })
    const resize = new ResizeObserver(() => {
      if (!cancelled) build()
    })
    resize.observe(host)
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      resize.disconnect()
    }
  }, [song, sessionRef])

  return (
    <div className="staff-panel" ref={hostRef}>
      <div className="staff-cursor" ref={cursorRef} />
    </div>
  )
}
