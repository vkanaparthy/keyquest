import { useEffect, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { PointerEvents, XR, createXRStore, noEvents } from '@react-three/xr'
import { useStore } from 'zustand'
import { TopBar } from '../components/Chrome'
import { findStep } from '../content/lessons'
import { useInputState } from '../hooks'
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
  frameRate: 'high',
  // The real hands are visible through passthrough; virtual hands would cover the keys.
  hand: { model: false, teleportPointer: false },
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
      // Each session starts with calibration (the headset's origin moves between sessions).
      if (!preview) useMRStore.getState().restartCalibration()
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
        camera={{ position: [0, 1.15, 0.25], fov: 55, near: 0.01, far: 30 }}
        onCreated={({ gl, scene }) => {
          gl.setClearColor(0x000000, 0)
          scene.background = null
        }}
        style={{ visibility: preview || session ? 'visible' : 'hidden' }}
      >
        <PointerEvents />
        <XR store={xrStore}>
          {(preview || session) && <MRScene stepId={stepId} preview={preview && !session} onExit={exit} />}
          {preview && !session && <OrbitControls target={[0, 0.72, -0.5]} makeDefault />}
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
                  <strong>On the Mac:</strong> keep KeyQuest open in Chrome at <code>https://localhost:5174</code> with the piano
                  connected. It relays your playing to the headset.
                </li>
                <li>
                  <strong>On the Quest:</strong> open <code>https://&lt;your Mac’s IP&gt;:5174</code> in Meta Quest Browser and accept the
                  certificate warning once.
                </li>
                <li>
                  <strong>In the headset:</strong> put the controllers down (hand tracking), press <em>Enter mixed reality</em>, then press
                  the lowest and the highest white key of your piano with one finger to line everything up.
                </li>
              </ol>
              <p className={pianoReady ? 'ok' : 'muted'}>
                {pianoReady
                  ? input.remoteSeen
                    ? '✓ Receiving your piano from the Mac.'
                    : '✓ Piano connected to this device.'
                  : 'Piano not detected yet: press a key on the piano. Notes appear here once the Mac relays them.'}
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
