import { useEffect, useState } from 'react'
import { Confetti, Stars } from '../../components/Chrome'
import type { PlayResult } from '../../engine/playSession'
import { PROVIDERS } from '../../services/localAiClient'
import { pianoHelp } from '../../services/input'
import { AI_AVAILABLE, coachFeedback, generateExercise, type CoachConfig, type CoachReply } from '../../services/coach'
import type { PlayMode, Song } from '../../music/types'
import { useSeason } from '../../themes/seasons'

interface Props {
  result: PlayResult
  song: Song
  coach: CoachConfig
  kid: boolean
  isExercise: boolean
  onRetry: () => void
  onNext: (() => void) | null
  nextUnlocked: boolean
  /** Label of the next button (default "Next step →"). */
  nextLabel?: string
  onSwitchMode: (mode: PlayMode) => void
  onExercise: (song: Song, note?: string) => void
}

function headline(stars: number, kid: boolean): string {
  if (stars >= 3) return kid ? 'Superstar!' : 'Outstanding'
  if (stars === 2) return kid ? 'Great playing!' : 'Well played'
  if (stars === 1) return kid ? 'Nice try!' : 'Getting there'
  return kid ? 'Let’s try again!' : 'Keep practising'
}

export function ResultsPanel({ result, song, coach, kid, isExercise, onRetry, onNext, nextUnlocked, nextLabel = 'Next step →', onSwitchMode, onExercise }: Props) {
  const [reply, setReply] = useState<CoachReply | null>(null)
  const [making, setMaking] = useState(false)
  const season = useSeason()

  useEffect(() => {
    const controller = new AbortController()
    setReply(null)
    if (result.keysHeard === 0) return
    void coachFeedback(result, coach, controller.signal).then((r) => {
      if (!controller.signal.aborted) setReply(r)
    })
    return () => controller.abort()
  }, [result, coach])

  const timing =
    result.mode === 'wait' || result.avgOffsetMs === null
      ? null
      : Math.abs(result.avgOffsetMs) < 45
        ? 'On the beat'
        : result.avgOffsetMs > 0
          ? `A bit late (${result.avgOffsetMs} ms)`
          : `A bit early (${-result.avgOffsetMs} ms)`

  const suggestion: { mode: PlayMode; text: string } | null =
    result.mode === 'wait' && result.stars >= 2
      ? { mode: 'practice', text: kid ? 'Ready for Practice mode? The music keeps going!' : 'Try Practice mode next: the roll keeps moving.' }
      : result.mode === 'practice' && result.stars >= 2 && result.maxStars < 3
        ? { mode: 'perform', text: kid ? 'Go for 3 stars in Perform mode!' : 'Perform mode at full speed can earn 3 stars.' }
        : null

  // Nothing arrived from the piano: that's a connection problem, not a bad run.
  if (result.keysHeard === 0) {
    return (
      <div className="results">
        <div className="result-hero">
          <h2>I didn’t hear any notes</h2>
          <p className="muted">This run wasn’t scored. {pianoHelp()}</p>
        </div>
        <div className="row center">
          <button type="button" className="primary big" onClick={onRetry}>
            ↻ Try again
          </button>
        </div>
      </div>
    )
  }

  const hands = (['R', 'L'] as const).filter((h) => result.perHand[h].total > 0)

  return (
    <div className="results">
      {(kid || season) && result.stars >= 2 && <Confetti />}
      <div className="result-hero">
        <Stars count={result.stars} max={3} size="lg" />
        <h2>{headline(result.stars, kid)}</h2>
        <p className="muted">
          {result.accuracy}% · {result.mode === 'wait' ? 'Wait' : result.mode === 'practice' ? 'Practice' : 'Perform'} mode at {result.bpm} BPM
          {result.maxStars < 3 && result.stars === result.maxStars ? ' · max stars for this mode' : ''}
        </p>
      </div>

      <div className="stat-chips">
        <span className="chip good">
          ✓ {result.hits}/{result.total} notes
        </span>
        <span className={`chip ${result.wrongPresses ? 'bad' : ''}`}>✗ {result.wrongPresses} wrong keys</span>
        {timing && <span className="chip">⏱ {timing}</span>}
        {result.mode !== 'wait' && <span className={`chip ${result.shortHolds ? 'bad' : ''}`}>⏸ {result.shortHolds} long notes cut short</span>}
        {hands.length > 1 &&
          hands.map((h) => (
            <span key={h} className="chip">
              {h === 'R' ? 'Right' : 'Left'} hand {result.perHand[h].hit}/{result.perHand[h].total}
            </span>
          ))}
      </div>

      <div className="coach">
        <div className="coach-head">
          <span className="coach-avatar">{kid ? '🦉' : '🎓'}</span>
          <strong>{kid ? 'Coach Owl' : 'Coach'}</strong>
          <span className="muted small">
            {reply ? (reply.source === 'ai' ? `${PROVIDERS[coach.provider].label} · ${coach.model}` : AI_AVAILABLE ? 'Built-in tip' : '') : `Asking ${PROVIDERS[coach.provider].label}…`}
          </span>
        </div>
        <p className={reply ? '' : 'thinking'}>{reply ? reply.text : kid ? 'Hmm, let me think about your playing…' : 'Listening back to your run…'}</p>
        {reply?.note && <p className="muted small">{reply.note}</p>}
        {/* Exercises are written for a song's five-finger position, which needs finger numbers. */}
        {result.hasFingers && (
          <button
            type="button"
            className="ghost"
            disabled={making}
            onClick={() => {
              setMaking(true)
              void generateExercise(result, song, coach).then((ex) => {
                setMaking(false)
                onExercise(ex.song, ex.note)
              })
            }}
          >
            {making ? 'Writing an exercise…' : kid ? '🎯 Make me a practice game' : '🎯 Make me an exercise'}
          </button>
        )}
      </div>

      {suggestion && (
        <button type="button" className="suggest" onClick={() => onSwitchMode(suggestion.mode)}>
          {suggestion.text} →
        </button>
      )}

      <div className="row center">
        <button type="button" className="ghost big" onClick={onRetry}>
          ↻ Try again
        </button>
        {onNext && !isExercise && (
          <button type="button" className="primary big" onClick={onNext} disabled={!nextUnlocked}>
            {nextLabel}
          </button>
        )}
      </div>
      {onNext && !isExercise && !nextUnlocked && <p className="muted small center">Get 2 stars to unlock the next step.</p>}
    </div>
  )
}
