import { useEffect, useState } from 'react'
import { TopBar } from '../components/Chrome'
import { LatencyCalibration } from '../components/LatencyCalibration'
import { useInputState, useNoteEvents } from '../hooks'
import { audioSettings, click, unlockAudio } from '../services/audio'
import { COMPUTER_KEYMAP, RELAY_AVAILABLE, connectMidi, selectMidiDevice, setComputerBase } from '../services/input'
import { AI_AVAILABLE } from '../services/coach'
import { PROVIDERS, PROVIDER_ORDER, listModels, testConnection, type ConnectionReport, type Provider } from '../services/localAiClient'
import { noteName } from '../music/theory'
import { useActiveProfile, useAppStore } from '../store/useAppStore'
import { SeasonPicker } from '../themes/SeasonPicker'

const KEY_LABELS: Record<string, string> = { Semicolon: ';', Quote: "'" }

export function SettingsScreen() {
  const go = useAppStore((s) => s.go)
  const settings = useAppStore((s) => s.settings)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const setModel = useAppStore((s) => s.setModel)
  const profile = useActiveProfile()
  const resetProgress = useAppStore((s) => s.resetProgress)
  const removeProfile = useAppStore((s) => s.removeProfile)
  const input = useInputState()

  const [last, setLast] = useState<{ midi: number; velocity: number; source: string } | null>(null)
  const [lowest, setLowest] = useState<number | null>(null)
  const [highest, setHighest] = useState<number | null>(null)
  const [models, setModels] = useState<Record<Provider, string[]>>({ muse: [], ollama: [] })
  const [report, setReport] = useState<ConnectionReport | null>(null)
  const [testing, setTesting] = useState(false)
  const provider = settings.provider

  useNoteEvents((event) => {
    if (event.type !== 'on') return
    setLast({ midi: event.midi, velocity: event.velocity, source: event.source })
    if (event.source === 'midi') {
      setLowest((l) => (l === null ? event.midi : Math.min(l, event.midi)))
      setHighest((h) => (h === null ? event.midi : Math.max(h, event.midi)))
    }
  })

  useEffect(() => {
    const controller = new AbortController()
    setReport(null)
    listModels(provider, controller.signal)
      .then((list) => setModels((m) => ({ ...m, [provider]: list })))
      .catch(() => setModels((m) => ({ ...m, [provider]: [] })))
    return () => controller.abort()
  }, [provider])

  const runTest = async () => {
    setTesting(true)
    const r = await testConnection(provider, settings.models[provider])
    setReport(r)
    if (r.models.length) setModels((m) => ({ ...m, [provider]: r.models }))
    setTesting(false)
  }

  const midiStatusText: Record<typeof input.status, string> = {
    unsupported: 'This browser has no Web MIDI. On Meta Quest use Meta Quest Browser; on a computer use Chrome or Edge.',
    idle: 'Not connected yet.',
    requesting: 'Waiting for permission… allow MIDI access when the browser asks.',
    denied: `MIDI access was blocked${input.error ? ` (${input.error})` : ''}. Allow it in the browser’s site settings, then press Connect.`,
    ready: input.devices.length ? `${input.devices.length} MIDI input${input.devices.length === 1 ? '' : 's'} found.` : 'Connected, but no MIDI inputs found. Plug in or pair the piano.',
  }

  const span = lowest !== null && highest !== null ? highest - lowest + 1 : 0

  return (
    <div className="screen settings">
      <TopBar title="Settings" onBack={() => go({ name: profile ? 'map' : 'profiles' })} />
      <main className="settings-body">
        <section className="card">
          <h2>🎹 Piano (MIDI)</h2>
          <p className={input.status === 'ready' && input.devices.length ? 'ok' : 'muted'}>{midiStatusText[input.status]}</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => void connectMidi(settings.midiDeviceId)} disabled={input.status === 'unsupported' || input.status === 'requesting'}>
              {input.status === 'ready' ? 'Refresh' : 'Connect piano'}
            </button>
            {input.status === 'ready' && input.devices.length > 0 && (
              <select
                value={input.selectedId ?? ''}
                onChange={(e) => {
                  const id = e.target.value || null
                  selectMidiDevice(id)
                  updateSettings({ midiDeviceId: id })
                }}
                aria-label="MIDI input"
              >
                <option value="">All MIDI inputs</option>
                {input.devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                    {d.manufacturer ? ` (${d.manufacturer})` : ''}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="test-pad">
            <span className="muted small">Press any key to test</span>
            <span className="test-note">{last ? noteName(last.midi) : '—'}</span>
            <span className="muted small">
              {last ? `velocity ${last.velocity} · from ${last.source === 'midi' ? 'piano' : last.source === 'computer' ? 'computer keyboard' : 'screen'}` : ''}
            </span>
            {span > 0 && (
              <span className="muted small">
                Range played: {noteName(lowest!)} to {noteName(highest!)} ({span} keys){span === 88 ? ' · full 88-key piano ✓' : ''}
              </span>
            )}
          </div>
          {RELAY_AVAILABLE && (
          <div className="relay-box">
            <label className="toggle">
              <input type="checkbox" checked={settings.shareMidi} onChange={(e) => updateSettings({ shareMidi: e.target.checked })} />
              Share this piano with the headset (and other open KeyQuest pages on this dev server)
            </label>
            <span className="muted small">
              {input.peers > 1 ? `${input.peers} KeyQuest pages connected to this dev server.` : 'No other KeyQuest page is connected right now.'}
              {input.remoteSeen ? ' Receiving notes from a piano on another device ✓' : ''}
              {' (Development only: production builds read the piano directly.)'}
            </span>
          </div>
          )}
          <details>
            <summary>How to connect your piano</summary>
            <ol className="help">
              <li>
                <strong>On Meta Quest</strong>: plug the piano’s USB computer port into the headset’s USB-C port (use a USB-C cable or
                adapter that matches your piano). Allow MIDI access when asked, then press <em>Refresh</em>. To keep the headset
                charging while you play, use a USB-C hub with power pass-through.
              </li>
              <li>
                <strong>On a computer</strong>: connect the piano over USB, then press <em>Refresh</em>. For Bluetooth MIDI on a Mac,
                open <em>Audio MIDI Setup</em> → <em>Window → Show MIDI Studio</em> → the Bluetooth button → <em>Connect</em> next
                to the piano.
              </li>
              <li>Bluetooth pianos (like the NUVOLA-GX) talk to one device at a time: close the maker’s piano app on your phone or tablet first.</li>
              <li>Safari doesn’t support Web MIDI. Use Meta Quest Browser, Chrome or Edge.</li>
            </ol>
          </details>
        </section>

        <section className="card" id="calibration">
          <h2>⏱ Timing calibration</h2>
          <LatencyCalibration />
        </section>

        <section className="card">
          <h2>⌨️ Computer keyboard</h2>
          <p className="muted small">
            No piano nearby? These keys play notes. <kbd>Z</kbd> / <kbd>X</kbd> shift down / up an octave. The <kbd>A</kbd> key is now{' '}
            <strong>{noteName(input.computerBase)}</strong>.
          </p>
          <div className="keymap">
            {Object.entries(COMPUTER_KEYMAP).map(([code, offset]) => (
              <span key={code} className={`keycap ${[1, 3, 6, 8, 10, 13, 15].includes(offset) ? 'black' : ''}`}>
                <kbd>{KEY_LABELS[code] ?? code.replace('Key', '')}</kbd>
                <span>{noteName(input.computerBase + offset)}</span>
              </span>
            ))}
          </div>
          <div className="row">
            <button type="button" className="ghost" onClick={() => setComputerBase(48)}>
              A = C3 (left hand)
            </button>
            <button type="button" className="ghost" onClick={() => setComputerBase(60)}>
              A = C4 (right hand)
            </button>
          </div>
        </section>

        {AI_AVAILABLE && (
        <section className="card">
          <h2>🦉 AI coach</h2>
          <div className="segmented" role="radiogroup" aria-label="AI provider">
            {PROVIDER_ORDER.map((id) => (
              <button key={id} type="button" role="radio" aria-checked={provider === id} className={provider === id ? 'active' : ''} onClick={() => updateSettings({ provider: id })}>
                {PROVIDERS[id].label}
              </button>
            ))}
          </div>
          <label className="field">
            <span>Model for {PROVIDERS[provider].label}</span>
            <div className="row">
              <input value={settings.models[provider]} onChange={(e) => setModel(provider, e.target.value)} spellCheck={false} autoCapitalize="off" placeholder={provider === 'muse' ? 'glimmer' : 'llama3.2'} />
              {models[provider].length > 0 && (
                <select value="" onChange={(e) => e.target.value && setModel(provider, e.target.value)} aria-label="Installed models">
                  <option value="">Pick…</option>
                  {models[provider].map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </label>
          <div className="row">
            <button type="button" onClick={() => void runTest()} disabled={testing}>
              {testing ? 'Testing…' : 'Test connection'}
            </button>
            <code className="muted small">
              {PROVIDERS[provider].basePath} → {__AI_PROXY_TARGETS__[provider]}
            </code>
          </div>
          {report && <p className={report.ok ? 'ok' : 'error'}>{report.message}</p>}
          <p className="muted small">If the model can’t be reached, KeyQuest uses built-in tips and exercises, so lessons always work.</p>
        </section>
        )}

        {profile && (
          <section className="card">
            <h2>🎨 Theme</h2>
            <SeasonPicker />
          </section>
        )}

        <section className="card">
          <h2>🔊 Sound & display</h2>
          <label className="field inline">
            <span>Metronome volume</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.metronomeVolume}
              onChange={(e) => {
                const v = Number(e.target.value)
                audioSettings.metronomeVolume = v
                updateSettings({ metronomeVolume: v })
              }}
              onPointerUp={() => {
                unlockAudio()
                click(true)
              }}
            />
          </label>
          <label className="field inline">
            <span>App piano sound (computer keys and screen)</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.synthVolume}
              onChange={(e) => {
                const v = Number(e.target.value)
                audioSettings.synthVolume = v
                updateSettings({ synthVolume: v })
              }}
            />
          </label>
          <label className="toggle">
            <input type="checkbox" checked={settings.showNoteNames} onChange={(e) => updateSettings({ showNoteNames: e.target.checked })} />
            Show note names on keys and falling notes
          </label>
          <label className="toggle">
            <input type="checkbox" checked={settings.echoMidi} onChange={(e) => updateSettings({ echoMidi: e.target.checked })} />
            Also play the app’s sound for the piano (normally off: the NUVOLA-GX makes its own sound)
          </label>
        </section>

        {profile && (
          <section className="card">
            <h2>
              {profile.avatar} {profile.name}
            </h2>
            <div className="row">
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  if (window.confirm(`Reset all stars and the streak for ${profile.name}?`)) resetProgress(profile.id)
                }}
              >
                Reset progress
              </button>
              <button
                type="button"
                className="ghost danger"
                onClick={() => {
                  if (window.confirm(`Delete ${profile.name} and all their progress?`)) removeProfile(profile.id)
                }}
              >
                Delete player
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  )
}
