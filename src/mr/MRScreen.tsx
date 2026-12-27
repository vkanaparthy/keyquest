import { useEffect, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { PointerEvents, XR, createXRStore, noEvents } from '@react-three/xr'
import { useStore } from 'zustand'
import { TopBar } from '../components/Chrome'
import { findStep } from '../content/lessons'
import { useInputState } from '../hooks'
import { RELAY_AVAILABLE } from '../services/input'
import { useAppStore } from '../store/useAppStore'
import { installQuestEmulator, isLocalhost } from './desktopEmulator'
import { MRScene } from './MRScene'
import { useMRStore } from './mrStore'

/**
 * Mixed-reality mode, loaded only when opened (three.js and the XR libraries are large).
 * The 2D page explains the setup; "Enter mixed reality" starts an immersive-ar session
 * with passthrough, where the notes fall onto the real piano.
 */

const xrStore = createXRStore({
  // Not the 120 Hz maximum: when the headset can't keep up, the overlay judders against the piano.
  frameRate: (rates) => Math.max(0, ...Array.from(rates).filter((r) => r <= 90)) || false,
  // The real hands are visible through passthrough; virtual hands would cover the keys.
  // No grab pointer: it sits on the same fingertip as the touch pointer and always wins near a
  // button, so poking one did nothing. A poke lands when the fingertip is about at the surface.
  hand: { model: false, teleportPointer: false, grabPointer: false, touchPointer: { downRadius: 0.015 } },
  controller: { teleportPointer: false },
  emulate: false,
})

type Support = 'checking' | 'ar' | 'emulator' | 'none' | 'insecure'

function useSupport(): Support {
  const [support, setSupport] = useState<Support>('checking')
  useEffect(() => {
    if (!window.isSecureContext) return setSupport('insecure')
    const xr = navigator.xr
    if (!xr) return setSupport(isLocalhost() ? 'emulator' : 'none')
    xr.isSessionSupported('immersive-ar')
      .then((ok) => setSupport(ok ? 'ar' : isLocalhost() ? 'emulator' : 'none'))
      .catch(() => setSupport(isLocalhost() ? 'emulator' : 'none'))
  }, [])
  return support
}

export default function MRScreen({ stepId }: { stepId: string }) {
  const go = useAppStore((s) => s.go)
  const entry = findStep(stepId)
  const session = useStore(xrStore, (s) => s.session)
  const input = useInputState()
  const support = useSupport()
  const [preview, setPreview] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)

  useEffect(() => {
    document.body.classList.toggle('in-xr', session != null)
    return () => document.body.classList.remove('in-xr')
  }, [session])

  const enter = async () => {
    setError(null)
    setStarting(true)
    try {
      if (support === 'emulator') await installQuestEmulator()
      // Each session restores the piano's saved anchor if there is one, otherwise calibrates.
      if (!preview) useMRStore.getState().startSession()
      const started = await xrStore.enterAR()
      if (!started) throw new Error('The browser did not start a mixed-reality session.')
      setPreview(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setStarting(false)
    }
  }

  const exit = () => {
    void xrStore.getState().session?.end()
    setPreview(false)
  }

  if (!entry || entry.step.kind !== 'song') {
    return (
      <div className="screen">
        <TopBar title="Mixed reality" onBack={() => go({ name: 'map' })} />
        <p className="center muted">Mixed reality works with song steps.</p>
      </div>
    )
  }

  const pianoReady = input.remoteSeen || (input.status === 'ready' && input.devices.length > 0)

  return (
    <div className={`screen mr-screen ${preview ? 'previewing' : ''}`}>
      <Canvas
        className="mr-canvas"
        events={noEvents}
        gl={{ alpha: true, antialias: true }}
        camera={{ position: [-0.15, 1.2, 0.8], fov: 60, near: 0.01, far: 30 }}
        onCreated={({ gl, scene }) => {
          gl.setClearColor(0x000000, 0)
          scene.background = null
        }}
        style={{ visibility: preview || session ? 'visible' : 'hidden' }}
      >
        <PointerEvents />
        <XR store={xrStore}>
          {(preview || session) && <MRScene stepId={stepId} preview={preview && !session} onExit={exit} />}
          {preview && !session && <OrbitControls target={[-0.15, 0.82, -0.5]} makeDefault />}
          {preview && !session && <gridHelper args={[4, 40, '#3a4255', '#222733']} />}
        </XR>
      </Canvas>

      {!session && !preview && (
        <>
          <TopBar title={<span>🥽 Mixed reality · {entry.step.title}</span>} onBack={() => go({ name: 'step', stepId })} />
          <main className="mr-body">
            <section className="card">
              <h2>Play on your real piano, with notes falling onto the keys</h2>
              <ol className="help">
                <li>
                  <strong>Plug in your piano:</strong> connect its USB port to the headset’s USB-C port and allow MIDI access if
                  asked.
                </li>
                <li>
                  <strong>Use your hands:</strong> put the controllers down so hand tracking takes over, then press{' '}
                  <em>Enter mixed reality</em>.
                </li>
                <li>
                  <strong>Line up:</strong> press the lowest white key of your piano, then the highest, then middle C, with one index finger.
                </li>
              </ol>
              {RELAY_AVAILABLE && (
                <details className="muted small">
                  <summary>Developing with the piano on your computer?</summary>
                  Keep KeyQuest open at <code>https://localhost:5174</code> on the computer with the piano connected; it relays your
                  playing through the dev server. On the Quest, open <code>https://&lt;computer IP&gt;:5174</code> and accept the
                  certificate warning once. This relay exists only under <code>npm run dev</code>.
                </details>
              )}
              <p className={pianoReady ? 'ok' : 'muted'}>
                {pianoReady
                  ? input.remoteSeen
                    ? '✓ Receiving your piano through the dev relay.'
                    : '✓ Piano connected to this headset.'
                  : 'Piano not detected yet: plug it into the headset’s USB-C port, then press a key.'}
              </p>
              <div className="row">
                <button
                  type="button"
                  className="primary big"
                  onClick={() => void enter()}
                  disabled={starting || support === 'checking' || support === 'none' || support === 'insecure'}
                >
                  {starting ? 'Starting…' : support === 'emulator' ? 'Enter mixed reality (emulator)' : 'Enter mixed reality'}
                </button>
                <button type="button" className="ghost big" onClick={() => setPreview(true)}>
                  Preview on this screen
                </button>
              </div>
              {support === 'none' && <p className="muted small">This browser can’t start mixed reality. Open this page on the Quest.</p>}
              {support === 'insecure' && <p className="error small">Mixed reality needs HTTPS: open the https:// address.</p>}
              {error && <p className="error small">Could not start: {error}</p>}
            </section>
          </main>
        </>
      )}

      {preview && !session && (
        <div className="mr-preview-bar">
          <span className="muted small">Desktop preview with a stand-in keyboard. Drag to look around; play with your piano or keys A–K.</span>
          <button type="button" onClick={() => setPreview(false)}>
            Close preview
          </button>
        </div>
      )}
    </div>
  )
}
