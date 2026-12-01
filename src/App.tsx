import { useEffect } from 'react'
import { useNoteEvents } from './hooks'
import { audioSettings, synthNoteOff, synthNoteOn, unlockAudio } from './services/audio'
import { connectMidi, installComputerKeyboard } from './services/input'
import { FreePlayScreen } from './screens/FreePlayScreen'
import { MapScreen } from './screens/MapScreen'
import { ProfilesScreen } from './screens/ProfilesScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { StepScreen } from './screens/StepScreen'
import { useActiveProfile, useAppStore } from './store/useAppStore'

export default function App() {
  const screen = useAppStore((s) => s.screen)
  const settings = useAppStore((s) => s.settings)
  const profile = useActiveProfile()

  // One-time setup: computer keyboard input, MIDI connection, audio unlock on first gesture.
  useEffect(() => {
    installComputerKeyboard()
    void connectMidi(useAppStore.getState().settings.midiDeviceId)
    const unlock = () => unlockAudio()
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  useEffect(() => {
    audioSettings.metronomeVolume = settings.metronomeVolume
    audioSettings.synthVolume = settings.synthVolume
  }, [settings.metronomeVolume, settings.synthVolume])

  // The app makes sound for computer/screen keys; the real piano makes its own.
  useNoteEvents((event) => {
    if (event.source === 'midi' && !settings.echoMidi) return
    if (event.type === 'on') synthNoteOn(event.midi, event.velocity)
    else synthNoteOff(event.midi)
  })

  const needsProfile = screen.name !== 'profiles' && screen.name !== 'settings' && !profile
  const theme = profile?.kind === 'kid' ? 'theme-kid' : 'theme-adult'

  return (
    <div className={`app ${theme}`}>
      {(screen.name === 'profiles' || needsProfile) && <ProfilesScreen />}
      {!needsProfile && screen.name === 'map' && <MapScreen />}
      {!needsProfile && screen.name === 'step' && <StepScreen stepId={screen.stepId} />}
      {screen.name === 'settings' && <SettingsScreen />}
      {!needsProfile && screen.name === 'free' && <FreePlayScreen />}
    </div>
  )
}
