import { useEffect, useState, type RefObject } from 'react'
import type { PlaySession } from './playSession'

export interface LiveScore {
  hits: number
  wrong: number
  missed: number
  /** The song has been running for a while and not one key press has reached the app. */
  silent: boolean
}

const EMPTY: LiveScore = { hits: 0, wrong: 0, missed: 0, silent: false }
const POLL_MS = 150
const SILENT_AFTER_MS = 6000

/**
 * The score so far, for showing while playing. Polls instead of updating on every note, and uses a
 * timer rather than animation frames because the page's own frames stop inside mixed reality.
 * Use it in a small component of its own, so only that re-renders.
 */
export function useLiveScore(sessionRef: RefObject<PlaySession | null>): LiveScore {
  const [score, setScore] = useState(EMPTY)
  useEffect(() => {
    let current: PlaySession | null = null
    let playedMs = 0
    const timer = window.setInterval(() => {
      const s = sessionRef.current
      if (!s) return
      if (s !== current) {
        current = s
        playedMs = 0
      }
      if (s.started && !s.paused) playedMs += POLL_MS
      const next: LiveScore = {
        hits: s.hitCount,
        wrong: s.wrong.length,
        missed: s.judgements.reduce((n, j) => n + (j.status === 'missed' ? 1 : 0), 0),
        silent: s.keysHeard === 0 && playedMs >= SILENT_AFTER_MS,
      }
      setScore((old) =>
        old.hits === next.hits && old.wrong === next.wrong && old.missed === next.missed && old.silent === next.silent ? old : next,
      )
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [sessionRef])
  return score
}
