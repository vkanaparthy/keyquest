import type { ReactNode } from 'react'
import { useInputState } from '../hooks'
import { RELAY_AVAILABLE, selectedDeviceName } from '../services/input'
import { noteName } from '../music/theory'
import { useAppStore } from '../store/useAppStore'
import { useSeason } from '../themes/seasons'

export function Stars({ count, max = 3, size = 'md' }: { count: number; max?: number; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={`stars stars-${size}`} aria-label={`${count} of ${max} stars`}>
      {Array.from({ length: max }, (_, i) => (
        <span key={i} className={i < count ? 'star on' : 'star'}>
          ★
        </span>
      ))}
    </span>
  )
}

export function MidiPill() {
  const input = useInputState()
  const go = useAppStore((s) => s.go)
  const name = selectedDeviceName()
  let tone = 'warn'
  let text = 'No piano connected'
  if (name) {
    tone = 'ok'
    text = name
  } else if (input.status === 'unsupported') text = 'Web MIDI not supported: use Chrome'
  else if (input.status === 'denied') text = 'MIDI blocked'
  else if (input.status === 'requesting') text = 'Connecting…'
  const sharing = RELAY_AVAILABLE && name && input.status === 'ready' && input.devices.length > 0 && input.shareMidi && input.peers > 1
  return (
    <button type="button" className={`pill pill-${tone}`} onClick={() => go({ name: 'settings' })} title="MIDI settings">
      <span className="dot" />
      {text}
      {sharing && <span className="pill-hint">sharing with {input.peers - 1} device{input.peers > 2 ? 's' : ''}</span>}
      {!name && !input.remoteSeen && <span className="pill-hint">Keys A–K work too ({noteName(input.computerBase)})</span>}
    </button>
  )
}

export function TopBar({ title, onBack, children }: { title?: ReactNode; onBack?: () => void; children?: ReactNode }) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        {onBack && (
          <button type="button" className="icon-btn" onClick={onBack} aria-label="Back">
            ←
          </button>
        )}
        {title && <div className="topbar-title">{title}</div>}
      </div>
      <div className="topbar-right">
        {children}
        <MidiPill />
      </div>
    </header>
  )
}

const CONFETTI = ['🎉', '⭐', '🎵', '✨', '🎹', '🌟']

export function Confetti() {
  const pieces = useSeason()?.confetti ?? CONFETTI
  // Some themes are for remembering, not celebrating.
  if (!pieces.length) return null
  return (
    <div className="confetti" aria-hidden>
      {Array.from({ length: 28 }, (_, i) => (
        <span
          key={i}
          style={{
            left: `${(i * 37) % 100}%`,
            animationDelay: `${(i % 7) * 0.12}s`,
            animationDuration: `${1.8 + (i % 5) * 0.3}s`,
          }}
        >
          {pieces[i % pieces.length]}
        </span>
      ))}
    </div>
  )
}
