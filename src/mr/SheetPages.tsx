import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import { CanvasTexture, Group, LinearFilter, LinearMipmapLinearFilter, Mesh, SRGBColorSpace } from 'three'
import type { PlaySession } from '../engine/playSession'
import type { Song } from '../music/types'
import { marksFor } from '../notation/marks'
import { GrandStaff, busiestBar, staffFontsReady, type NoteMark } from '../notation/staff'
import { useCardTexture } from './canvasTexture'
import { KEY } from './keyboardFrame'

/**
 * Sheet-only view: the song as one or two full pages standing behind the keys, like a book on a
 * music stand. The page being played always stays put while the other one turns ahead to the
 * following page, so you can read on across the turn.
 *
 * Every line of music has its own small canvas and texture. Colouring a note then redraws one
 * line instead of a whole page, which matters on the headset.
 */

const NO_RAYCAST = () => null
const PAPER = '#fbfaf6'

/** Few lines, so the notes are large enough to read from the piano stool. */
const LINES_PER_PAGE = 3
/** Width of the lines of music. */
const PAGE_W = 0.47
/** Blank paper around the music. */
const MARGIN = 0.014
const PAPER_W = PAGE_W + 2 * MARGIN
const LINE_PX_W = 1224
const LINE_PX_H = 458
const LINE_H = (PAGE_W * LINE_PX_H) / LINE_PX_W
const FOOTER_H = 0.026
const PAGE_H = LINES_PER_PAGE * LINE_H + FOOTER_H
const PAGE_GAP = 0.012
/** The pages lean back a little and turn in toward the player, like an open book. */
const TILT = -0.2
const TURN_IN = 0.16

/** Half the width of the open pages, for keeping the panels clear of them. */
export const SHEET_HALF_W = PAPER_W + PAGE_GAP / 2

interface Line {
  staff: GrandStaff
  texture: CanvasTexture
}

function makeLine(song: Song, barsPerLine: number): Line {
  const staff = new GrandStaff({ width: LINE_PX_W, height: LINE_PX_H, barsPerLine, paper: PAPER, cornerRadius: 0 })
  staff.setSong(song)
  const texture = new CanvasTexture(staff.canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  texture.minFilter = LinearMipmapLinearFilter
  texture.magFilter = LinearFilter
  return { staff, texture }
}

/** Which page each side shows while `current` is being played. */
export function pagesShown(current: number, pageCount: number): number[] {
  if (pageCount === 1) return [0]
  // The other side shows the page after this one, or the one before when this is the last.
  const other = current + 1 < pageCount ? current + 1 : current - 1
  return current % 2 === 0 ? [current, other] : [other, current]
}

function PageFooter({ title, page, pageCount }: { title: string; page: number; pageCount: number }) {
  const texture = useCardTexture(PAGE_W, FOOTER_H, (s) => ({
    background: PAPER,
    padding: s(6),
    header: { text: pageCount > 1 ? `${title} · page ${page + 1} of ${pageCount}` : title, color: '#6b6680', size: s(11), weight: 600, align: 'center' },
  }))
  return (
    <mesh position={[0, -PAGE_H / 2 + FOOTER_H / 2, 0]} raycast={NO_RAYCAST}>
      <planeGeometry args={[PAGE_W, FOOTER_H]} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  )
}

export function SheetPages({ song, sessionRef, centerX }: { song: Song; sessionRef: React.RefObject<PlaySession | null>; centerX: number }) {
  const { lines, pageCount } = useMemo(() => {
    const barsPerLine = busiestBar(song) > 8 ? 1 : 2
    const first = makeLine(song, barsPerLine)
    const pages = Math.ceil(first.staff.lineCount / LINES_PER_PAGE)
    const count = Math.min(2, pages) * LINES_PER_PAGE
    return { lines: [first, ...Array.from({ length: count - 1 }, () => makeLine(song, barsPerLine))], pageCount: pages }
  }, [song])
  useEffect(() => () => lines.forEach((l) => l.texture.dispose()), [lines])

  const [ready, setReady] = useState(false)
  useEffect(() => {
    let alive = true
    void staffFontsReady().then(() => alive && setReady(true))
    return () => {
      alive = false
    }
  }, [])

  const [current, setCurrent] = useState(0)
  const page = Math.min(current, pageCount - 1)
  const shown = pagesShown(page, pageCount)
  const pageRefs = useRef<Array<Group | null>>([])
  const barRef = useRef<Mesh>(null)
  /** What the last complete drawing showed, so quiet frames cost next to nothing. */
  const drawn = useRef<{ lines: Line[]; page: number; marks: NoteMark[] } | null>(null)

  useFrame(() => {
    if (!ready) return
    const session = sessionRef.current && sessionRef.current.song === song ? sessionRef.current : null
    const beat = session ? session.beat : 0
    const line = lines[0].staff.lineFor(beat)
    const now = Math.floor(line / LINES_PER_PAGE)
    if (now !== page) setCurrent(now)
    const pages = pagesShown(now, pageCount)
    const side = pages.indexOf(now)
    const slot = side * LINES_PER_PAGE + (line % LINES_PER_PAGE)

    const marks = marksFor(session, song.notes.length)
    const last = drawn.current
    if (!last || last.lines !== lines || last.page !== now || marks.some((m, i) => m !== last.marks[i])) {
      // At most one line per frame, the one being played first, so a page turn doesn't drop frames.
      let drew = false
      for (let n = 0; n < lines.length && !drew; n++) {
        const i = (slot + n) % lines.length
        const l = lines[i]
        const shows = pages[Math.floor(i / LINES_PER_PAGE)] * LINES_PER_PAGE + (i % LINES_PER_PAGE)
        if (l.staff.showLine(shows, marks)) {
          l.texture.needsUpdate = true
          drew = true
        }
      }
      if (!drew) drawn.current = { lines, page: now, marks }
    }

    // Shade the bar being played.
    const mesh = barRef.current
    const parent = pageRefs.current[side]
    if (!mesh || !parent) return
    const box = lines[slot].staff.barBox(beat)
    mesh.visible = box !== null
    if (!box) return
    if (mesh.parent !== parent) parent.add(mesh)
    const toM = PAGE_W / LINE_PX_W
    mesh.position.set(((box.left + box.right) / 2 - LINE_PX_W / 2) * toM, lineY(line % LINES_PER_PAGE) + (LINE_PX_H / 2 - (box.top + box.bottom) / 2) * toM, 0.002)
    mesh.scale.set((box.right - box.left) * toM, (box.bottom - box.top) * toM, 1)
  })

  return (
    <group position={[centerX, KEY.hitLineY + 0.02, KEY.waterfallZ - 0.02]} rotation={[TILT, 0, 0]} visible={ready}>
      {shown.map((number, side) => {
        // Each page turns about its inner edge, at the spine.
        const dir = shown.length === 1 ? 0 : side === 0 ? -1 : 1
        return (
          <group key={side} position={[(dir * PAGE_GAP) / 2, 0, 0]} rotation={[0, -dir * TURN_IN, 0]}>
            <group
              position={[(dir * PAPER_W) / 2, PAGE_H / 2, 0]}
              ref={(g) => {
                pageRefs.current[side] = g
              }}
            >
              <mesh position={[0, MARGIN / 2, -0.001]} raycast={NO_RAYCAST}>
                <planeGeometry args={[PAPER_W, PAGE_H + MARGIN]} />
                <meshBasicMaterial color={PAPER} toneMapped={false} />
              </mesh>
              {lines.slice(side * LINES_PER_PAGE, (side + 1) * LINES_PER_PAGE).map((l, row) => (
                <mesh key={row} position={[0, lineY(row), 0]} raycast={NO_RAYCAST}>
                  <planeGeometry args={[PAGE_W, LINE_H]} />
                  <meshBasicMaterial map={l.texture} toneMapped={false} />
                </mesh>
              ))}
              <PageFooter title={song.title} page={number} pageCount={pageCount} />
            </group>
          </group>
        )
      })}
      <mesh ref={barRef} raycast={NO_RAYCAST} visible={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial color="#ffb400" transparent opacity={0.2} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  )
}

/** Middle of a line, from the middle of the page. */
function lineY(row: number): number {
  return PAGE_H / 2 - (row + 0.5) * LINE_H
}
