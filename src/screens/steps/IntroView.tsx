import { useMemo } from 'react'
import { HAND_COLORS, KeyboardCanvas, type KeyHighlight } from '../../components/KeyboardCanvas'
import type { IntroStep } from '../../music/types'

export function IntroView({ step, kid, showNoteNames, onDone }: { step: IntroStep; kid: boolean; showNoteNames: boolean; onDone: () => void }) {
  const highlights = useMemo(() => {
    const map = new Map<number, KeyHighlight>()
    step.highlight.forEach((h) => map.set(h.midi, { color: h.hand ? HAND_COLORS[h.hand] : '#ffd166', label: h.label }))
    return map
  }, [step])
  const points = kid && step.kidPoints ? step.kidPoints : step.points

  return (
    <div className="step-view intro">
      <p className="lead">{kid && step.kidText ? step.kidText : step.text}</p>
      <div className="intro-keys">
        <KeyboardCanvas range={step.range} highlights={highlights} kid={kid} showNoteNames={showNoteNames} />
      </div>
      <ol className="points">
        {points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ol>
      <p className="muted small">Try pressing the highlighted keys on your piano. They light up here too.</p>
      <div className="row end">
        <button type="button" className="primary big" onClick={onDone}>
          {kid ? 'Got it! ✨' : 'Got it, continue'}
        </button>
      </div>
    </div>
  )
}
