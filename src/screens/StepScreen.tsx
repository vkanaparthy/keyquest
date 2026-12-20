import { useCallback, useMemo } from 'react'
import { Stars, TopBar } from '../components/Chrome'
import { findStep, nextStepId } from '../content/lessons'
import { newReadingStepId, parseReadingStepId, progressKeyFor } from '../core/drills/reading'
import { isImported } from '../store/useSongLibrary'
import type { CoachConfig } from '../services/coach'
import { isUnlocked, useActiveProfile, useAppStore, useMyProgress } from '../store/useAppStore'
import { GameView } from './steps/GameView'
import { IntroView } from './steps/IntroView'
import { SongView } from './steps/SongView'

export function StepScreen({ stepId }: { stepId: string }) {
  const entry = findStep(stepId)
  const profile = useActiveProfile()
  const progress = useMyProgress()
  const settings = useAppStore((s) => s.settings)
  const go = useAppStore((s) => s.go)
  const recordStep = useAppStore((s) => s.recordStep)

  const coach: CoachConfig = useMemo(
    () => ({
      provider: settings.provider,
      model: settings.models[settings.provider],
      kind: profile?.kind ?? 'adult',
      name: profile?.name ?? 'friend',
    }),
    [settings.provider, settings.models, profile?.kind, profile?.name],
  )

  const onComplete = useCallback((stars: number, accuracy: number) => recordStep(stepId, stars, accuracy), [recordStep, stepId])

  if (!entry || !profile) {
    return (
      <div className="screen">
        <TopBar title="Step not found" onBack={() => go({ name: 'map' })} />
      </div>
    )
  }

  const { unit, step, index } = entry
  const kid = profile.kind === 'kid'
  const drill = parseReadingStepId(stepId)
  const next = nextStepId(stepId)
  const nextUnlocked = drill ? true : next ? isUnlocked(next, progress) : false
  const onNext = drill
    ? () => go({ name: 'step', stepId: newReadingStepId(drill.level) })
    : next
      ? () => go({ name: 'step', stepId: next })
      : null

  return (
    <div className={`screen step-screen kind-${step.kind}`}>
      <TopBar
        onBack={() => go({ name: 'map' })}
        title={
          <span>
            <span className="muted">
              {drill ? `${unit.emoji} Reading` : isImported(stepId) ? `${unit.emoji} ${unit.title}` : `${unit.emoji} Unit ${unit.number} · ${index + 1}/${unit.steps.length}`}
            </span>{' '}
            {step.title}
          </span>
        }
      >
        <Stars count={progress[progressKeyFor(stepId)]?.stars ?? 0} size="sm" />
      </TopBar>
      <main className="step-body" key={stepId}>
        {step.kind === 'intro' && (
          <IntroView
            step={step}
            kid={kid}
            showNoteNames={settings.showNoteNames}
            onDone={() => {
              recordStep(stepId, 3, 100)
              if (next) go({ name: 'step', stepId: next })
              else go({ name: 'map' })
            }}
          />
        )}
        {(step.kind === 'findKey' || step.kind === 'finger') && (
          <GameView step={step} kid={kid} showNoteNames={settings.showNoteNames} onComplete={onComplete} onNext={onNext} />
        )}
        {step.kind === 'song' && (
          <SongView
            step={step}
            kid={kid}
            showNoteNames={settings.showNoteNames}
            coach={coach}
            onComplete={onComplete}
            onNext={onNext}
            nextUnlocked={nextUnlocked}
            nextLabel={drill ? 'New drill →' : undefined}
          />
        )}
      </main>
    </div>
  )
}
