# keyquest: code review against the v1 MVP brief

Reviewed: `~/Desktop/code/AI/keyquest` (2 commits, ~6.4k lines TS/TSX), December 2026.
I read the code but did not profile it on a headset. Any frame-time claims below come from reading the code, not from measurements.

---

## TL;DR

1. **The stack doesn't match the brief, and this matters most.** The brief assumes a native Horizon OS app (64-bit binaries, `android.media.midi`, Spatial Anchors). The prototype is a **WebXR page** (Vite + React 19 + three.js / R3F / @react-three/xr) that runs in Quest Browser. The piano is plugged into a **Mac**, and the Mac forwards notes to the headset through the Vite dev server's HMR websocket (`pianoRelay()` in `vite.config.ts`). That relay only exists under `npm run dev`. The AI coach also needs Ollama/MUSE running on the Mac. In its current form, none of this can ship to a Quest user.
2. **Your local install is broken.** `node_modules` is missing `three`, `@react-three/*`, `iwer*` and `vite-plugin-mkcert`, even though they're in `package.json` and the lockfile. `tsc --noEmit` fails with 15 errors, and mixed-reality mode won't load until you run `npm install`.
3. **The good parts carry over.** The scoring engine (`engine/playSession.ts`), the music theory helpers, the melody notation, and the calibration idea (MIDI note tells you *which* key, fingertip tells you *where*) are solid. Keep them as pure logic whichever platform you pick.
4. **Most of the v1 scope is missing:** grand staff, procedural sight-reading/chord drills, trouble-bar looping, finger numbers on the keys, sustain pedal (CC64), Acoustic Assist (mic), `.mid` import, persistent spatial anchors, and any entitlement gating.
5. **Quest 3S issues** (details in §4): virtual content draws over your real hands, with no occlusion; per-note textures and meshes won't scale to imported MIDI files; the control panel sits in the blurry Fresnel periphery; and the 9–11 mm text minimums are too small.

---

## 1. Platform decision (do this first)

| | A. Stay WebXR (PWA in the Horizon Store) | B. Go native (Unity + Meta XR SDK, or Meta Spatial SDK/Kotlin) |
|---|---|---|
| USB-C MIDI on the headset | Only if Quest Browser exposes Web MIDI for USB-class devices. **Not verified.** The Mac relay suggests it didn't work for you. | `android.media.midi` / `MidiManager`, exactly as the brief specifies, with ~1–5 ms latency. |
| Persistent anchors | WebXR `requestPersistentHandle` / `restorePersistentAnchor` (Quest Browser supports these, max 8 per origin, wiped when site data is cleared) | `OVRSpatialAnchor` / OpenXR spatial entity extensions. Survive reboots. |
| Mic onset/pitch off the main thread | AudioWorklet (real audio thread) | Oboe / AudioRecord on a native thread |
| Hand occlusion | Depth-only meshes on the hand joints (below), or WebXR depth sensing | Built-in hand meshes or occlusion from the Depth API |
| IAP / subscriptions | **Check** what IAP PWAs get on the store | Horizon Platform SDK subscriptions, well documented |
| Code reuse | ~100% | Engine and theory get ported (~1,000 lines, all pure logic) |

**Recommendation:** spend 30 minutes on the gate below before you refactor anything.

> **Gate test:** plug the NUVOLA-GX (or any class-compliant USB-MIDI keyboard) into the Quest 3S over USB-C. Open any Web MIDI monitor page in Quest Browser over HTTPS. If `navigator.requestMIDIAccess()` resolves and lists the device, **and** note-ons arrive, path A is viable. If not, the brief's core differentiator ("USB-C MIDI as the high-precision primary mode") forces path B.

If A passes, everything in §§2–6 applies directly. If you go with B, treat §§2–6 as the spec for the port, and port `core/` first.

Either way, restructure into:

```
src/core/      pure logic, no DOM/three: theory, song model, PlaySession, drill generators,
               trouble-bar loop, MIDI-file parser, entitlements          ← port target for B
src/input/     MidiInput, MicInput (AudioWorklet), DevRelayInput (dev only), unified NoteEvent bus
src/xr/        KeyboardAnchor, overlays (instanced), GrandStaff, HandOccluder, Panel
src/app/       screens, store, persistence
```

---

## 2. Keyboard calibration and anchor (`mr/keyboardFrame.ts`, `mr/mrStore.ts`, `MRScene.tsx`)

**What's good**
- Gating the fingertip sample on a MIDI note-on is the right design. The MIDI number identifies the key exactly, so no guessing from geometry. Scale comes from the white-key count between the two presses, and dividing over ~50 white keys averages out hand-tracking noise. The 19–28 mm plausibility check is nice.
- It accepts any two white keys at least an octave apart, so 61- and 76-key boards work too. Keep that; don't hard-code A0/C8.

**Problems**
1. **"Persistent" placement is just world coordinates in localStorage.** `setFrame` saves `origin` in the session's reference space. That origin changes between XR sessions, so "Use last placement" is wrong almost every time. `MRScreen.enter()` even works around this by forcing recalibration on every entry. → Use a real anchor (snippet below).
2. **The fingertip is sampled when the event *arrives*, not when the key was pressed.** Relayed notes cross Wi-Fi, and by the time they arrive the finger may already be lifting. → Keep a ~300 ms ring buffer of `{t, left, right}` tip samples. On a note-on, take the lowest tip in `[t-120 ms, t]`.
3. `pressingTip()` takes the lower of the two hands. That breaks if the free hand is resting on the fallboard or a lap below the keys. Prefer the tip nearest the previous calibration point, or require that exactly one tip is within ~5 cm of key height.
4. Yaw-only frame (`right.setY(0)`, a single averaged Y). That's fine for real pianos. Keep it, but expose a pitch nudge for portable keyboards sitting on tilted stands.

**Fix: persistent anchor (WebXR path)**

```ts
// mr/keyboardAnchor.ts. Enable the 'anchors' feature in the XR session init / createXRStore.
interface SavedKeyboard { handle: string; whiteWidth: number; refMidi: number; nudge: [number, number, number] }

export async function saveAnchor(frame: XRFrame, refSpace: XRReferenceSpace, kb: KeyboardFrame, prev?: string) {
  const { position: p, quaternion: q } = frameTransform({ ...kb, nudge: [0, 0, 0] })
  const anchor = await frame.createAnchor!(new XRRigidTransform(p, q), refSpace)
  const handle = await anchor.requestPersistentHandle()
  if (prev) await frame.session.deletePersistentAnchor?.(prev).catch(() => {}) // 8-anchor limit per origin
  localStorage.setItem('kq-anchor', JSON.stringify({ handle, whiteWidth: kb.whiteWidth, refMidi: kb.refMidi, nudge: kb.nudge }))
  return anchor
}

export async function restoreAnchor(session: XRSession): Promise<{ anchor: XRAnchor; saved: SavedKeyboard } | null> {
  const saved = JSON.parse(localStorage.getItem('kq-anchor') ?? 'null') as SavedKeyboard | null
  if (!saved) return null
  try { return { anchor: await session.restorePersistentAnchor!(saved.handle), saved } } catch { return null }
}

// Every frame: drive the keyboard group from the anchor, not from stored world coords.
// const pose = frame.getPose(anchor.anchorSpace, refSpace); group.matrix.fromArray(pose.transform.matrix); group.matrixAutoUpdate = false
```

The UX then becomes: enter MR → anchor restored → overlay appears immediately → a big **Re-align** button runs the two-press flow and replaces the anchor. Nudges stay as local offsets stored next to the handle.

---

## 3. Input pipeline (`services/input.ts`, `vite.config.ts`)

**Problems**
1. **No sustain pedal.** `handleMessage` only decodes 0x90/0x80. → Add `0xB0` with `data[1] === 64` and emit `{type:'cc', controller:64, value}`. In `PlaySession`, hold-scoring should treat "key released while the pedal is down" as still held, because that's how a teacher would judge it.
2. **Duplicate notes from the relay.** Every page that has MIDI access and `shareMidi: true` relays. Two KeyQuest tabs open on the Mac means the headset gets every note twice, and the second note-on is scored as a wrong press. → Tag relayed notes with a sender id and a per-sender sequence number, and drop duplicates. Better still, take the relay out of the product path entirely (it's dev-only by construction).
3. **Relay timing.** Relayed notes are stamped `performance.now()` on arrival. That bakes Wi-Fi jitter (variable, often tens of ms) into the timing scores. A constant latency offset can't remove jitter. That's fine for wait mode, but it isn't "precision mode".
4. **LAN exposure.** `server.host: true` exposes `/api/ollama` and `/api/muse` to every device on the network (it's an open proxy to your local LLM) and lets any LAN client inject notes. That's acceptable on a dev box, but document it.
5. **Main thread.** In a browser, Web MIDI callbacks always run on the main thread. That's acceptable because `message.timeStamp` is preserved and `PlaySession.noteOn` judges by event time, not frame time. Visual feedback can lag by up to one frame (~8–11 ms), which is fine. The real main-thread risk is the per-frame work in §4, not MIDI.
6. **Acoustic Assist doesn't exist.** Proposed design, built to match the brief's "gated by expected notes":

```ts
// input/micWorklet.ts: runs on the audio rendering thread, never on the main thread
class KqOnsetProcessor extends AudioWorkletProcessor {
  expected: number[] = []                      // MIDI notes, posted from main whenever the session's upcoming set changes
  constructor() { super(); this.port.onmessage = (e) => (this.expected = e.data.expected) }
  process([input]: Float32Array[][]) {
    // 1) Spectral-flux onset detection on 1024-sample frames, 256 hop (~5 ms @ 48 kHz)
    // 2) On an onset, run Goertzel at f0, 2·f0 and 3·f0 for ONLY the expected notes (+ ±1 semitone as rejection bins)
    // 3) Accept if the expected note's harmonic energy beats its neighbours by a margin; post {midi, t: currentTime}
    return true
  }
}
// Main thread: getUserMedia({audio:{echoCancellation:false, noiseSuppression:false, autoGainControl:false}})
// → emitNote({type:'on', midi, source:'mic', time: audioTimeToPerfNow(t)})
```

Matching against 1–6 expected notes with Goertzel filters is far cheaper and more robust to overtones than general polyphonic pitch tracking. Expect ~40–70 ms detection latency. In Acoustic mode, widen `PERFECT_MS` and the timing windows, or default to wait mode. Mic notes have no reliable note-off, so skip hold scoring.

---

## 4. Rendering, Quest 3S performance and UX (`MRScene.tsx`, `canvasTexture.ts`, `Button3D.tsx`)

**Performance (these break once user `.mid` imports arrive)**

| Where | Issue | Fix |
|---|---|---|
| `FingerLabel` / `useLabelTexture` | `useMemo` runs **per component instance**, so every song note allocates its own 128² canvas + `CanvasTexture`, and none are ever disposed. A 2,000-note import means 2,000 textures. | A module-level cache of 5 textures (digits 1–5), or one atlas, shared everywhere. |
| `Waterfall` | One `<group><mesh><boxGeometry>` per note: N React nodes, N geometries, N draw calls. Every frame loops over all N notes. | One `InstancedMesh` per hand plus a **cursor**: notes are sorted by `start`, so only walk `[firstVisible, lastVisible]`. Bounded by window size, not song length. |
| `KeyGlows` | Each frame builds a new `Set` and `Map` and scans all song notes. | Have `PlaySession` keep an incrementally updated `upcoming` array. Reuse collections. |
| `PlaySession.update` | Three `forEach` passes over every note per frame (missed check, holds, done check). | Cursor indices plus a list of "currently held" notes. O(active notes). |
| `Trackers` | Allocates `new Vector3` per hand per frame. | Write into preallocated vectors. |
| `createXRStore({frameRate:'high'})` | Asks for the highest refresh rate with passthrough on. That spends battery for no gain in a piano trainer. | Use 72 or 90 Hz plus fixed foveation. Measure with OVR Metrics Tool before and after. |
| `Panel` | Texture height depends on `rows.length`, so toggling "Adjust overlay" reallocates a ~1500 px canvas. | Fixed panel size. Hide rows instead of resizing. |

**Hand occlusion (brief §3 calls this out explicitly)**
Passthrough is the background, so every virtual pixel composites *on top of* your real hands. The key glows are flat on the keys (good), but they still paint over the finger pressing the key. The waterfall and its 55%-opacity dark backdrop (36 cm tall, 13.5 cm behind the keys) sit behind your hands physically, yet render over them from the player's eye. Cheapest fix: draw the 25 tracked joints of each hand as a depth-only mask first.

```tsx
// xr/HandOccluder.tsx: write depth only, so later overlays fail the depth test where the hand is
const mat = new MeshBasicMaterial({ colorWrite: false, depthWrite: true })
// InstancedMesh(sphereGeometry(1), mat, 50), renderOrder = -1; each frame:
// for each joint: pose = frame.getJointPose(joint, refSpace); scale = pose.radius * 1.3; set instance matrix
```

Then give the glow and waterfall materials `depthTest: true`. The pinky and the edge of the palm will be approximate, but that beats drawing over the fingers. WebXR depth sensing is the more accurate follow-up.

**Fresnel readability**
- Body text is 15 mm, shrinking to a 9 mm minimum; the footer is 11 mm; finger labels are 16 mm planes with ~9 mm glyphs. On a panel ~0.6–0.8 m away and off-axis, 9–11 mm is too small. → Floor of 18 mm for any text you must read, 30 mm+ for finger numbers. No auto-shrink: cut words instead.
- The panel is placed **left of the song's lowest note and rotated 0.35 rad**, which is the periphery, where Fresnel blur is worst. → Put state (stars, "Bar 3 ×2", mode) centred above the grand staff, near the gaze line. Shrink the side panel to ≤3 large buttons.
- **Finger numbers are only on the falling bars, not on the keys.** The brief wants numbers projected onto the physical keys. → Draw the finger number on the key glow for the *next* note, on the front 3 cm of the key, where the finger isn't covering it.

**Missing overlays**
- **Floating grand staff:** none exists. Render it as geometry, not as a canvas redrawn each frame: staff lines + clefs (SMuFL/Bravura glyphs through troika-three-text or a pre-baked atlas) + instanced noteheads, with a moving cursor mesh. Re-render a measure texture only when the measure changes. Place it ~10–15 cm above and behind the keybed, tilted toward the eye, ~30–40 cm wide, so it shares peripheral vision with the keys.

---

## 5. Practice engine (`engine/playSession.ts`)

**Keep:** it judges by event timestamps, handles chords in wait mode, scores per bar and per hand, and grades holds. All of it is solid and easy to test, so add unit tests before porting or refactoring.

**Add for v1:**
1. **Trouble-bar loop.** `result().perBar` already has the data. Add a `LoopSession` that builds a sub-song from bars where `missed + wrong > 0` (plus 1 beat of lead-in) and repeats it until it's clean twice in a row, then returns to the full piece. Wait mode → loop → practice tempo ramp (+10% each time it's clean).
2. **Procedural generators** (`core/drills/`), all deterministic from a seed so weak-spot tracking is reproducible:
   - Sight-reading: pick from a set of pitches constrained by level (C position → G position → ledger lines → key signatures), rhythmic cells by level, stepwise or skip motion weighting. Output the same `Song` type, so the engine and overlays need no changes.
   - Chord voicings: root + quality + inversion/voicing template (shell, drop-2, rootless A/B), with target midis per beat. Judge as a chord-set match in wait mode.
   - Scales/arpeggios: `pattern × key × hand × octaves`, with fingering tables (start with the 12 majors and natural/harmonic minors).
   - Weak-spot model: per (pitch, hand, interval, voicing), track an exponential moving average of error rate. Bias the generator toward the worst 20%.
3. **`.mid` import** → `core/midiFile.ts`. Parse SMF type 0/1, convert ticks to beats via tempo map, split hands by track or by a pitch threshold (split point user-adjustable), and infer finger numbers only for simple single lines (leave chords unfingered). Imported files stay on the device.
4. Cut from v1: the LLM coach (`services/coach.ts`, `localAiClient.ts`, the Vite proxies). It needs a Mac running Ollama/MUSE. `builtinTips()` already exists, so make it the only coach in v1 and put the LLM behind a dev flag.

---

## 6. Monetization gates (none exist today)

```ts
// core/entitlements.ts
export type Tier = 'free' | 'pro' | 'studio'
export type Feature = 'drills.full' | 'voicings' | 'weakSpotLoops' | 'analytics' | 'teacherAssign'
const MATRIX: Record<Feature, Tier[]> = {
  'drills.full': ['pro', 'studio'], voicings: ['pro', 'studio'], weakSpotLoops: ['pro', 'studio'],
  analytics: ['pro', 'studio'], teacherAssign: ['studio'],
}
export const FREE_IMPORT_LIMIT = 3
export const can = (tier: Tier, f: Feature) => MATRIX[f].includes(tier)
export const canImport = (tier: Tier, importedCount: number) => tier !== 'free' || importedCount < FREE_IMPORT_LIMIT
```

- Put a single `EntitlementProvider` in the app. Its source is the store's subscription status (Horizon Platform SDK on native, or whatever IAP the store offers PWAs), cached locally with an expiry so offline practice still works.
- The free tier per the brief: calibration, MIDI/mic test, C-major scale, beginner sight-reading levels 1–2, and 3 imports. Gate at the **generator level** (which levels are offered), not by hiding UI.
- The Studio/teacher tier requires a backend (assignments, summaries). That conflicts with "zero cloud at launch", so ship it post-v1. In v1, just keep practice logs in a shape you can sync later: append-only `{date, drillId, seed, accuracy, durationSec}`.

---

## 7. Smaller items

- `useAppStore` persists to `localStorage`. On Quest Browser, "clear site data" wipes progress *and* the persistent anchors. Warn users, or add export/import of progress JSON.
- `recordStep` updates the streak on every recorded run. Brief-aligned streaks should count practice **minutes** per day (for example, a streak day needs ≥5 min), not just one completed run.
- The lesson songs (Hot Cross Buns, Mary, Ode to Joy, Lightly Row, Twinkle) are traditional or public-domain melodies, which fits the zero-licensing positioning. Keep any future additions to that standard.
- There are no tests. Add Vitest for `core/` first (engine scoring, melody parser, keyboardFrame math, drill generators).
- `.env` is correctly gitignored.

---

## 8. Suggested order of work

| Phase | Work | Exit criterion |
|---|---|---|
| 0 | `npm install`; Web MIDI-over-USB-C gate test on the 3S; pick A or B | MR mode loads; platform decided |
| 1 | Restructure into `core/input/xr/app`; Vitest on `core/`; sustain CC64; relay → dev-only + dedupe | Engine tests green; pedal events scored |
| 2 | Persistent anchor + ring-buffer tip sampling + Re-align button | Overlay appears without recalibration after headset reboot |
| 3 | Hand occluder, instanced waterfall/glows, shared finger textures, 90 Hz, Fresnel text pass, finger numbers on keys | 2,000-note file holds frame rate; hands visible over overlays |
| 4 | Grand staff, sight-reading + scale generators, trouble-bar loop | Infinite drills, auto-loop of missed bars |
| 5 | `.mid` import + entitlements + store subscription | Free/Pro gates enforced; 3-import limit |
| 6 | Acoustic Assist (AudioWorklet or Oboe) | Expected-note detection works on an acoustic upright at normal room noise |
| post-v1 | Chord-voicing curriculum depth, analytics UI, Studio tier backend | |
