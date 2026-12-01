import { useEffect, useMemo, useRef, useState } from 'react'
import { Confetti, Stars } from '../../components/Chrome'
import { HAND_COLORS, KeyboardCanvas, type KeyHighlight } from '../../components/KeyboardCanvas'
import { gameStars } from '../../engine/playSession'
import { useNoteEvents } from '../../hooks'
import { celebrate, wrongTone } from '../../services/audio'
import { letterName, noteName, pitchClass } from '../../music/theory'
import type { FindKeyStep, FingerStep, KeyRound } from '../../music/types'

interface Props {
  step: FindKeyStep | FingerStep
  kid: boolean
  showNoteNames: boolean
  onComplete: (stars: number, accuracy: number) => void
  onNext: (() => void) | null
}

const PRAISE_KID = ['Yes! 🎉', 'Nailed it!', 'Super!', 'You got it!', 'Wow!']
const PRAISE_ADULT = ['Correct', 'Nice', 'Right', 'Good', 'Yes']

function roundsFor(step: FindKeyStep | FingerStep): KeyRound[] {
  if (step.kind === 'findKey') return step.rounds
  return step.sequence.map((finger) => ({
    prompt: `Finger ${finger}`,
    kidPrompt: `Finger number ${finger}!`,
    midi: step.position[finger - 1],
    accept: 'exact' as const,
  }))
}

export function GameView({ step, kid, showNoteNames, onComplete, onNext }: Props) {
  const rounds = useMemo(() => roundsFor(step), [step])
  const [index, setIndex] = useState(0)
  const [misses, setMisses] = useState(0)
  const [firstTry, setFirstTry] = useState<boolean[]>([])
  const [message, setMessage] = useState<{ text: string; tone: 'good' | 'bad' } | null>(null)
  const [done, setDone] = useState(false)
  const [runId, setRunId] = useState(0)
  const flash = useRef(new Map<number, { kind: 'good' | 'wrong'; until: number }>())
  const advancing = useRef(false)

  const round = rounds[Math.min(index, rounds.length - 1)]
  const correctCount = firstTry.filter(Boolean).length
  const stars = gameStars(correctCount, rounds.length)

  const restart = () => {
    setIndex(0)
    setMisses(0)
    setFirstTry([])
    setMessage(null)
    setDone(false)
    advancing.current = false
    setRunId((n) => n + 1)
  }

  useEffect(restart, [step])

  useEffect(() => {
    if (!done) return
    onComplete(stars, Math.round((correctCount / rounds.length) * 100))
    if (stars >= 2) celebrate()
  }, [done, runId])

  useNoteEvents((event) => {
    if (event.type !== 'on' || done || advancing.current) return
    const ok = round.accept === 'exact' ? event.midi === round.midi : pitchClass(event.midi) === pitchClass(round.midi)
    const now = performance.now()
    if (ok) {
      flash.current.set(event.midi, { kind: 'good', until: now + 400 })
      const praise = kid ? PRAISE_KID : PRAISE_ADULT
      setMessage({ text: praise[index % praise.length], tone: 'good' })
      setFirstTry((list) => [...list, misses === 0])
      advancing.current = true
      window.setTimeout(() => {
        advancing.current = false
        setMisses(0)
        setMessage(null)
        if (index + 1 >= rounds.length) setDone(true)
        else setIndex(index + 1)
      }, 450)
    } else {
      flash.current.set(event.midi, { kind: 'wrong', until: now + 400 })
      wrongTone()
      setMisses((m) => m + 1)
      const played = step.kind === 'finger' ? noteName(event.midi) : letterName(event.midi)
      setMessage({
        text: kid ? `That was ${played}. Try again!` : `That’s ${played}. Try again.`,
        tone: 'bad',
      })
    }
  })

  const highlights = useMemo(() => {
    const map = new Map<number, KeyHighlight>()
    if (step.kind === 'finger') {
      const color = HAND_COLORS[step.hand]
      step.position.forEach((midi, i) => map.set(midi, { color, label: String(i + 1), pulse: !done && midi === round.midi }))
    } else if (misses >= 2 && !done) {
      // After two misses, show where the answer is.
      for (let m = step.range[0]; m <= step.range[1]; m++) {
        const match = round.accept === 'exact' ? m === round.midi : pitchClass(m) === pitchClass(round.midi)
        if (match) map.set(m, { color: '#ffd166', pulse: true, label: letterName(m) })
      }
    }
    return map
  }, [step, round, misses, done])

  if (done) {
    return (
      <div className="step-view game done">
        {stars === 3 && kid && <Confetti />}
        <div className="result-hero">
          <Stars count={stars} size="lg" />
          <h2>{stars === 3 ? (kid ? 'Perfect!' : 'Excellent') : stars === 2 ? (kid ? 'Great job!' : 'Well done') : kid ? 'Good practice!' : 'Keep practising'}</h2>
          <p className="muted">
            {correctCount} of {rounds.length} right on the first try.
          </p>
        </div>
        <div className="row center">
          <button type="button" className="ghost big" onClick={restart}>
            Play again
          </button>
          {onNext && (
            <button type="button" className="primary big" onClick={onNext} disabled={stars < 2}>
              Next step →
            </button>
          )}
        </div>
        {stars < 2 && <p className="muted small center">Get 2 stars to unlock the next step.</p>}
      </div>
    )
  }

  const prompt = kid && round.kidPrompt ? round.kidPrompt : round.prompt

  return (
    <div className="step-view game">
      <p className="lead">{kid && step.kidText ? step.kidText : step.text}</p>
      <div className="game-prompt">
        <span className="round-count">
          {index + 1} / {rounds.length}
        </span>
        <span className="prompt-text">{prompt}</span>
        {step.kind === 'finger' && (
          <span className="muted">
            {step.hand === 'R' ? 'Right' : 'Left'} hand{showNoteNames ? ` · ${noteName(round.midi)}` : ''}
          </span>
        )}
        <span className={`feedback ${message?.tone ?? ''}`}>{message?.text ?? ' '}</span>
      </div>
      <div className="game-keys">
        <KeyboardCanvas range={step.range} highlights={highlights} flash={flash.current} kid={kid} showNoteNames={showNoteNames && step.kind === 'finger'} hideLabels={step.kind === 'findKey'} />
      </div>
      <div className="progress-dots">
        {rounds.map((_, i) => (
          <span key={i} className={i < firstTry.length ? (firstTry[i] ? 'dot good' : 'dot ok') : i === index ? 'dot now' : 'dot'} />
        ))}
      </div>
    </div>
  )
}
