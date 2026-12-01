import { useState } from 'react'
import { AVATARS, totalStars, useAppStore, type ProfileKind } from '../store/useAppStore'

export function ProfilesScreen() {
  const profiles = useAppStore((s) => s.profiles)
  const progress = useAppStore((s) => s.progress)
  const streaks = useAppStore((s) => s.streaks)
  const selectProfile = useAppStore((s) => s.selectProfile)
  const addProfile = useAppStore((s) => s.addProfile)
  const [adding, setAdding] = useState(profiles.length === 0)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<ProfileKind>('adult')
  const [avatar, setAvatar] = useState(AVATARS[0])

  return (
    <div className="screen profiles">
      <div className="brand">
        <div className="brand-mark" aria-hidden>
          <span />
          <span />
          <span />
          <span />
        </div>
        <h1>KeyQuest</h1>
        <p className="muted">Learn piano one small step at a time.</p>
      </div>

      <h2 className="section-title">Who’s playing?</h2>
      <div className="profile-grid">
        {profiles.map((p) => (
          <button key={p.id} type="button" className="profile-card" onClick={() => selectProfile(p.id)}>
            <span className="avatar">{p.avatar}</span>
            <span className="profile-name">{p.name}</span>
            <span className="muted small">
              {p.kind === 'kid' ? 'Kid' : 'Adult'} · ★ {totalStars(progress[p.id] ?? {})}
              {(streaks[p.id]?.days ?? 0) > 0 ? ` · 🔥 ${streaks[p.id].days}` : ''}
            </span>
          </button>
        ))}
        {!adding && (
          <button type="button" className="profile-card add" onClick={() => setAdding(true)}>
            <span className="avatar">＋</span>
            <span className="profile-name">Add player</span>
          </button>
        )}
      </div>

      {adding && (
        <form
          className="card add-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            addProfile(name, kind, avatar)
          }}
        >
          <h3>New player</h3>
          <label className="field">
            <span>Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Maya" autoFocus maxLength={20} />
          </label>
          <div className="field">
            <span>Style</span>
            <div className="segmented">
              <button type="button" className={kind === 'kid' ? 'active' : ''} onClick={() => setKind('kid')}>
                🧸 Kid: playful, bigger, more stars
              </button>
              <button type="button" className={kind === 'adult' ? 'active' : ''} onClick={() => setKind('adult')}>
                🎼 Adult: calm, more detail
              </button>
            </div>
          </div>
          <div className="field">
            <span>Avatar</span>
            <div className="avatar-picker">
              {AVATARS.map((a) => (
                <button key={a} type="button" className={a === avatar ? 'active' : ''} onClick={() => setAvatar(a)} aria-label={`Avatar ${a}`}>
                  {a}
                </button>
              ))}
            </div>
          </div>
          <div className="row">
            <button type="submit" className="primary" disabled={!name.trim()}>
              Start learning
            </button>
            {profiles.length > 0 && (
              <button type="button" className="ghost" onClick={() => setAdding(false)}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  )
}
