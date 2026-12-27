import { useState } from 'react'
import { RoundedBox } from '@react-three/drei'
import type { Vector3 } from 'three'
import { ALL_STEPS, STARS_TO_UNLOCK, requiredBefore } from '../content/lessons'
import { READING_LEVELS, isReadingLevelUnlocked, newReadingStepId, parseReadingStepId, readingProgressKey } from '../core/drills/reading'
import { UNLOCK_ALL, isUnlocked, useMyProgress, type StepProgress } from '../store/useAppStore'
import { isImported, useSongLibrary } from '../store/useSongLibrary'
import type { SongStep } from '../music/types'
import { DEFAULT_PANEL_COLORS, useSeason } from '../themes/seasons'
import { Button3D } from './Button3D'
import { useCardTexture } from './canvasTexture'

/**
 * Choosing what to play without leaving mixed reality. Large cards and page arrows rather than
 * a scrolling list: they are easier to hit with a fingertip or a pinch. Same unlock rules as
 * the lesson map.
 */

type Tab = 'songs' | 'reading' | 'mine'

const TABS: Array<{ tab: Tab; label: string }> = [
  { tab: 'songs', label: 'Songs' },
  { tab: 'reading', label: 'Reading' },
  { tab: 'mine', label: 'My songs' },
]

interface Item {
  key: string
  title: string
  /** Where it belongs and its stars, or what opens it. */
  detail: string
  unlocked: boolean
  current: boolean
  /** Reading drills are generated, so the id is made when the card is pressed. */
  stepId: () => string
}

const PICKER_W = 0.5
const PICKER_H = 0.37
const MARGIN = 0.02
const GAP = 0.008
const INNER_W = PICKER_W - MARGIN * 2
const ROW_H = 0.045
const CARD_H = 0.06
const CARD_W = (INNER_W - GAP) / 2
const CARD_ROWS = 3
const PAGE_SIZE = CARD_ROWS * 2
const HINT_H = 0.028

const TABS_Y = PICKER_H / 2 - 0.014 - ROW_H / 2
const CARDS_TOP = TABS_Y - ROW_H / 2 - 0.012
const NAV_Y = -PICKER_H / 2 + 0.012 + ROW_H / 2
const HINT_Y = NAV_Y + ROW_H / 2 + 0.004 + HINT_H / 2

const SONGS = ALL_STEPS.map((entry) => ({ ...entry, before: requiredBefore(entry.step.id) })).filter(
  (entry) => entry.step.kind === 'song',
)

function starText(stars: number): string {
  return '★'.repeat(stars) + '☆'.repeat(3 - stars)
}

function songItems(progress: Record<string, StepProgress>, currentId: string): Item[] {
  return SONGS.map(({ unit, step, before }, i) => {
    const current = step.id === currentId
    // The first song is always open, so mixed reality has something to play from the start.
    const unlocked = i === 0 || current || isUnlocked(step.id, progress)
    return {
      key: step.id,
      title: step.title,
      detail: unlocked ? `Unit ${unit.number} · ${starText(progress[step.id]?.stars ?? 0)}` : `🔒 First: ${before?.title ?? ''}`,
      unlocked,
      current,
      stepId: () => step.id,
    }
  })
}

function readingItems(progress: Record<string, StepProgress>, currentId: string): Item[] {
  const currentLevel = parseReadingStepId(currentId)?.level
  return READING_LEVELS.map((level, i) => {
    const current = level.id === currentLevel
    const unlocked = current || UNLOCK_ALL || isReadingLevelUnlocked(level.id, progress)
    return {
      key: level.id,
      title: `${level.id} · ${level.title}`,
      detail: unlocked ? `New drill · ${starText(progress[readingProgressKey(level.id)]?.stars ?? 0)}` : `🔒 First: ${READING_LEVELS[i - 1]?.title ?? ''}`,
      unlocked,
      current,
      stepId: () => newReadingStepId(level.id),
    }
  })
}

function myItems(songs: SongStep[], progress: Record<string, StepProgress>, currentId: string): Item[] {
  return songs.map((step) => ({
    key: step.id,
    title: step.title,
    detail: `${step.song.bpm} BPM · ${starText(progress[step.id]?.stars ?? 0)}`,
    unlocked: true,
    current: step.id === currentId,
    stepId: () => step.id,
  }))
}

function hintText(tab: Tab, page: number, pages: number): string {
  const where = pages > 1 ? `Page ${page + 1} of ${pages} · ` : ''
  if (tab === 'mine') return pages === 0 ? 'No songs yet. Import MIDI files on the main page.' : `${where}Import more on the main page.`
  return `${where}${STARS_TO_UNLOCK} stars open the next one.${tab === 'songs' ? ' Lessons and key games are on the main page.' : ''}`
}

function pageOfCurrent(items: Item[]): number {
  return Math.floor(Math.max(0, items.findIndex((item) => item.current)) / PAGE_SIZE)
}

function Hint({ text }: { text: string }) {
  const texture = useCardTexture(INNER_W, HINT_H, (s) => ({
    body: { text, color: '#a39dbd', size: s(11), minSize: s(8), weight: 600, align: 'center', valign: 'middle', lineHeight: 1.2 },
  }))
  // renderOrder: the see-through panel behind is sorted by its centre and could be drawn over this.
  return (
    <mesh position={[0, HINT_Y, 0.006]} renderOrder={1} raycast={() => null}>
      <planeGeometry args={[INNER_W, HINT_H]} />
      <meshBasicMaterial map={texture} transparent toneMapped={false} depthWrite={false} />
    </mesh>
  )
}

export interface SongPickerProps {
  currentId: string
  position: Vector3
  rotationY: number
  onPick: (stepId: string) => void
  onClose: () => void
}

export function SongPicker({ currentId, position, rotationY, onPick, onClose }: SongPickerProps) {
  const colors = useSeason()?.mr ?? DEFAULT_PANEL_COLORS
  const progress = useMyProgress()
  const mine = useSongLibrary((s) => s.songs)
  const itemsFor = (t: Tab) =>
    t === 'songs' ? songItems(progress, currentId) : t === 'reading' ? readingItems(progress, currentId) : myItems(mine, progress, currentId)
  const [tab, setTab] = useState<Tab>(() => (parseReadingStepId(currentId) ? 'reading' : isImported(currentId) ? 'mine' : 'songs'))
  const [page, setPage] = useState(() => pageOfCurrent(itemsFor(tab)))

  const items = itemsFor(tab)
  const pages = Math.ceil(items.length / PAGE_SIZE)
  const shown = items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)

  const openTab = (t: Tab) => {
    setTab(t)
    setPage(pageOfCurrent(itemsFor(t)))
  }

  const tabW = (INNER_W - GAP * 2) / 3
  const navW = (INNER_W - GAP * 2) / 3
  const nav = [
    { label: '◀ Back', onClick: () => setPage(page - 1), disabled: page === 0 },
    { label: 'Close', onClick: onClose, disabled: false },
    { label: 'More ▶', onClick: () => setPage(page + 1), disabled: page >= pages - 1 },
  ]

  return (
    <group position={position} rotation={[-0.15, rotationY, 0]}>
      <RoundedBox args={[PICKER_W, PICKER_H, 0.01]} radius={0.014} smoothness={3}>
        <meshBasicMaterial color={colors.panel} transparent opacity={0.94} toneMapped={false} />
      </RoundedBox>

      {TABS.map(({ tab: t, label }, i) => (
        <Button3D
          key={t}
          label={label}
          position={[-INNER_W / 2 + tabW / 2 + i * (tabW + GAP), TABS_Y, 0.008]}
          width={tabW}
          height={ROW_H}
          color={tab === t ? colors.active : colors.button}
          hoverColor={tab === t ? colors.activeHover : colors.buttonHover}
          textColor="#ffffff"
          fontSize={15}
          fontWeight={700}
          onClick={() => openTab(t)}
        />
      ))}

      {shown.map((item, i) => (
        <Button3D
          key={item.key}
          label={`${item.title}\n${item.detail}`}
          position={[
            -INNER_W / 2 + CARD_W / 2 + (i % 2) * (CARD_W + GAP),
            CARDS_TOP - CARD_H / 2 - Math.floor(i / 2) * (CARD_H + GAP),
            0.008,
          ]}
          width={CARD_W}
          height={CARD_H}
          color={item.current ? '#8a5a1c' : colors.button}
          hoverColor={item.current ? '#a06c28' : colors.buttonHover}
          disabledColor="#1d1a2b"
          textColor="#ffffff"
          fontSize={14}
          disabled={!item.unlocked}
          onClick={() => onPick(item.stepId())}
        />
      ))}

      <Hint text={hintText(tab, page, pages)} />

      {nav.map((b, i) => (
        <Button3D
          key={b.label}
          label={b.label}
          position={[-INNER_W / 2 + navW / 2 + i * (navW + GAP), NAV_Y, 0.008]}
          width={navW}
          height={ROW_H}
          color={colors.button}
          hoverColor={colors.buttonHover}
          disabledColor="#1d1a2b"
          textColor="#ffffff"
          fontSize={13}
          disabled={b.disabled}
          onClick={b.onClick}
        />
      ))}
    </group>
  )
}
