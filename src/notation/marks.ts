import type { PlaySession } from '../engine/playSession'
import type { NoteMark } from './staff'

/**
 * How each note of the song should look on the staff right now: green once hit, red once
 * missed, in its hand's colour when it's the next thing to play, otherwise plain ink.
 * (Type-only import of the staff module, so this file doesn't pull in the notation library.)
 */
export function marksFor(session: PlaySession | null, count: number): NoteMark[] {
  if (!session) return new Array<NoteMark>(count).fill('pending')
  const ahead = session.waiting ? 0.01 : 0.6
  return session.song.notes.map((note, i) => {
    const j = session.judgements[i]
    if (j.status === 'hit') return 'hit'
    if (j.status === 'missed') return 'missed'
    const until = note.start - session.beat
    return session.started && until <= ahead && until >= -0.3 ? 'next' : 'pending'
  })
}
