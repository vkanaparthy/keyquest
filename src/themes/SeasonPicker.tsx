import { useActiveProfile, useAppStore } from '../store/useAppStore'
import { SEASONS, seasonForDate, type SeasonChoice } from './seasons'

export function SeasonPicker() {
  const profile = useActiveProfile()
  const setSeason = useAppStore((s) => s.setSeason)
  if (!profile) return null
  const choice = profile.season ?? 'none'
  const now = seasonForDate(new Date())
  const options: Array<{ id: SeasonChoice; label: string }> = [
    { id: 'none', label: 'Plain' },
    { id: 'auto', label: '📅 Auto' },
    ...SEASONS.map((s) => ({ id: s.id, label: `${s.emoji} ${s.name}` })),
  ]
  return (
    <>
      <div className="segmented season-choices" role="radiogroup" aria-label="Theme">
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={choice === o.id} className={choice === o.id ? 'active' : ''} onClick={() => setSeason(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
      <p className="muted small">
        {choice === 'auto'
          ? `Auto follows the calendar. Right now: ${now ? `${now.emoji} ${now.name}` : 'no holiday, so the plain look'}.`
          : `Only for ${profile.name}. It also decorates mixed reality. Note colours stay the same.`}
      </p>
    </>
  )
}
