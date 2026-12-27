import { TopBar, Stars } from '../components/Chrome'
import { ALL_STEPS, UNITS, findStep } from '../content/lessons'
import { READING_LEVELS, isReadingLevelUnlocked, newReadingStepId, readingProgressKey } from '../core/drills/reading'
import { MySongs } from './MySongs'
import type { Step } from '../music/types'
import { UNLOCK_ALL, isReached, isUnlocked, nextUpStepId, totalStars, useActiveProfile, useAppStore, useMyProgress } from '../store/useAppStore'

const KIND_ICON: Record<Step['kind'], string> = { intro: '📖', findKey: '🔎', finger: '🖐️', song: '🎹' }
const KIND_LABEL: Record<Step['kind'], string> = { intro: 'Learn', findKey: 'Key game', finger: 'Finger drill', song: 'Play' }

export function MapScreen() {
  const profile = useActiveProfile()
  const progress = useMyProgress()
  const streak = useAppStore((s) => (s.activeProfileId ? s.streaks[s.activeProfileId] : undefined))
  const go = useAppStore((s) => s.go)
  if (!profile) return null
  const kid = profile.kind === 'kid'
  const nextId = nextUpStepId(progress)
  const next = findStep(nextId)
  const stars = totalStars(progress)
  const maxStars = UNITS.reduce((n, u) => n + u.steps.length * 3, 0)
  // Mixed reality plays song steps. Open the furthest song the player has unlocked, or the
  // first song if none is unlocked yet, so MR is reachable from the start.
  const songs = ALL_STEPS.filter((e) => e.step.kind === 'song')
  const mrStep = [...songs].reverse().find((e) => isReached(e.step.id, progress)) ?? songs[0]

  return (
    <div className="screen map">
      <TopBar
        title={
          <button type="button" className="who" onClick={() => go({ name: 'profiles' })} title="Switch player">
            <span className="avatar sm">{profile.avatar}</span>
            {profile.name}
          </button>
        }
      >
        <span className="chip">
          ★ {stars} / {maxStars}
        </span>
        <span className="chip" title="Days in a row you practised">
          🔥 {streak?.days ?? 0} day{streak?.days === 1 ? '' : 's'}
        </span>
        {mrStep && (
          <button
            type="button"
            className="ghost"
            onClick={() => go({ name: 'mr', stepId: mrStep.step.id })}
            title={`Play “${mrStep.step.title}” with notes falling onto your real piano (Meta Quest)`}
          >
            🥽 Mixed reality
          </button>
        )}
        <button type="button" className="ghost" onClick={() => go({ name: 'free' })}>
          Free play
        </button>
        <button type="button" className="ghost" onClick={() => go({ name: 'settings' })}>
          Settings
        </button>
      </TopBar>

      <main className="map-body">
        {next && (
          <button type="button" className="continue-card" onClick={() => go({ name: 'step', stepId: nextId })}>
            <span className="continue-label">{kid ? 'Your next adventure' : 'Continue'}</span>
            <span className="continue-title">
              {KIND_ICON[next.step.kind]} {next.step.title}
            </span>
            <span className="muted">
              Unit {next.unit.number}: {kid ? next.unit.kidTitle : next.unit.title}
            </span>
            <span className="continue-go">Start →</span>
          </button>
        )}

        <section className="unit reading-track">
          <div className="unit-head">
            <span className="unit-emoji">📖</span>
            <div>
              <h2>
                <span className="muted">Track</span> {kid ? 'Note reading' : 'Reading'}
              </h2>
              <p className="muted small">Sight-reading drills, made fresh every time. 2 stars opens the next level.</p>
            </div>
            <span className="chip">
              ★ {READING_LEVELS.reduce((n, l) => n + (progress[readingProgressKey(l.id)]?.stars ?? 0), 0)} / {READING_LEVELS.length * 3}
            </span>
          </div>
          <div className="step-row">
            {READING_LEVELS.map((level) => {
              const unlocked = UNLOCK_ALL || isReadingLevelUnlocked(level.id, progress)
              const p = progress[readingProgressKey(level.id)]
              return (
                <button
                  key={level.id}
                  type="button"
                  className={`step-tile ${unlocked ? '' : 'locked'}`}
                  disabled={!unlocked}
                  onClick={() => go({ name: 'step', stepId: newReadingStepId(level.id) })}
                  title={level.summary}
                >
                  <span className="step-num">{level.id}</span>
                  <span className="step-icon">{unlocked ? '📖' : '🔒'}</span>
                  <span className="step-title">{level.title}</span>
                  <span className="muted small">Drill</span>
                  <Stars count={p?.stars ?? 0} size="sm" />
                </button>
              )
            })}
          </div>
        </section>

        <MySongs />

        {UNITS.map((unit) => {
          const unitStars = unit.steps.reduce((n, s) => n + (progress[s.id]?.stars ?? 0), 0)
          return (
            <section key={unit.id} className="unit">
              <div className="unit-head">
                <span className="unit-emoji">{unit.emoji}</span>
                <div>
                  <h2>
                    <span className="muted">Unit {unit.number}</span> {kid ? unit.kidTitle : unit.title}
                  </h2>
                  <p className="muted small">{unit.summary}</p>
                </div>
                <span className="chip">
                  ★ {unitStars} / {unit.steps.length * 3}
                </span>
              </div>
              <div className="step-row">
                {unit.steps.map((step, i) => {
                  const unlocked = isUnlocked(step.id, progress)
                  const p = progress[step.id]
                  return (
                    <button
                      key={step.id}
                      type="button"
                      className={`step-tile ${unlocked ? '' : 'locked'} ${step.id === nextId ? 'current' : ''}`}
                      disabled={!unlocked}
                      onClick={() => go({ name: 'step', stepId: step.id })}
                    >
                      <span className="step-num">{i + 1}</span>
                      <span className="step-icon">{unlocked ? KIND_ICON[step.kind] : '🔒'}</span>
                      <span className="step-title">{step.title}</span>
                      <span className="muted small">{KIND_LABEL[step.kind]}</span>
                      <Stars count={p?.stars ?? 0} size="sm" />
                    </button>
                  )
                })}
              </div>
            </section>
          )
        })}
        <p className="muted small center">Earn 2 stars on a step to unlock the next one.</p>
      </main>
    </div>
  )
}
