import { useState } from 'react'
import { TopBar } from '../components/Chrome'
import { KeyboardCanvas } from '../components/KeyboardCanvas'
import { useNoteEvents } from '../hooks'
import { heldNotes } from '../services/input'
import { PIANO_HIGH, PIANO_LOW, chordName, noteName } from '../music/theory'
import { useActiveProfile, useAppStore } from '../store/useAppStore'

export function FreePlayScreen() {
  const go = useAppStore((s) => s.go)
  const showNoteNames = useAppStore((s) => s.settings.showNoteNames)
  const profile = useActiveProfile()
  const [full, setFull] = useState(false)
  const [held, setHeld] = useState<number[]>([])
  const [count, setCount] = useState(0)

  useNoteEvents((event) => {
    if (event.type === 'on') setCount((c) => c + 1)
    setHeld([...heldNotes.keys()].sort((a, b) => a - b))
  })

  const chord = chordName(held)
  const kid = profile?.kind === 'kid'

  return (
    <div className="screen free">
      <TopBar title="Free play" onBack={() => go({ name: profile ? 'map' : 'profiles' })}>
        <label className="toggle">
          <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
          All 88 keys
        </label>
      </TopBar>
      <div className="free-info">
        <span className="free-notes">{held.length ? held.map(noteName).join('  ') : kid ? 'Play anything you like!' : 'Play anything: notes rise up as you play.'}</span>
        <span className="free-chord">{chord ? `${chord} chord` : ' '}</span>
        <span className="muted small">{count} notes played</span>
      </div>
      <div className="roll-wrap">
        <KeyboardCanvas range={full ? [PIANO_LOW, PIANO_HIGH] : [36, 84]} freePlay kid={kid} showNoteNames={showNoteNames && !full} className="keyboard-canvas roll" />
      </div>
    </div>
  )
}
