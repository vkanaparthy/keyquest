# KeyQuest

Beginner piano lessons for your **Roland NUVOLA-GX** (or any MIDI keyboard), for kids and adults. Notes fall onto an on-screen keyboard (a "piano roll"), the app hears what you play through **Web MIDI**, scores it, and a coach running on your Mac (**MUSE** or **Ollama**) gives friendly feedback and writes practice exercises.

Built with Vite, React 19, TypeScript and Zustand. No accounts, no cloud: progress is saved in the browser.

## What's inside

- **4 units, 21 steps**: Find your way → Fingers & hand position → Steady beat → First songs (Hot Cross Buns, Mary Had a Little Lamb, Ode to Joy, an echo song for both hands).
- **Step types**: short lessons, key-finding games, finger-number drills, and songs on the piano roll.
- **Three play modes** for every song:
  - **Wait**: the roll stops until you play the right key.
  - **Practice**: the roll keeps moving at a slower tempo you choose.
  - **Perform**: full speed.
- **Scoring**: right and wrong keys, timing (early, on time, late), whether long notes were held for their full length, and a breakdown per hand and per bar.
- **Stars**:
  - Wait and slowed-down Practice can earn up to 2 stars. Perform (or Practice at 100% tempo) can earn 3.
  - 2 stars unlock the next step.
- **Coach**: a 2–3 sentence debrief after each run, worded differently for kids and adults. **Make me an exercise** writes a short drill aimed at your mistakes, using only the notes of the song's hand position.
  - If the model can't be reached, built-in tips and exercises take over, so lessons always work.
- **Profiles**:
  - Several players, each with their own stars and daily streak.
  - **Kid mode**: bigger and rounder, with confetti, and the coach is "Coach Owl".
  - **Adult mode**: calmer, with more detail.
- **Free play**: notes rise up as you play, and chords are named (C, Am, G7…).
- **Metronome** with a count-in, and **Listen** to hear a song before you play it.
- **No piano needed for testing**: the computer keyboard plays notes (A W S E D F T G Y H U J K…, with Z/X to change octave), and you can click the on-screen keys.

## Setup (macOS)

```bash
cd ~/Desktop/code/AI/keyquest
npm install
cp .env.example .env       # set your MUSE / Ollama model names
npm run dev                # opens http://localhost:5174 in your browser
```

Use **Google Chrome**. Safari doesn't support Web MIDI. No HTTPS certificate is needed: `localhost` already counts as secure for Web MIDI. Chrome asks once for permission to use MIDI devices; click **Allow**.

### `.env`

| Key | Used by | Default |
| --- | --- | --- |
| `VITE_AI_PROVIDER` | browser | `muse` (or `ollama`) |
| `VITE_MUSE_MODEL` | browser | `glimmer` |
| `VITE_OLLAMA_MODEL` | browser | `llama3.2` |
| `MUSE_URL` | Vite proxy only | `http://127.0.0.1:8000/v1` |
| `OLLAMA_URL` | Vite proxy only | `http://127.0.0.1:11434/v1` |

Provider and model can also be switched in **Settings → AI coach**. The **Pick…** list shows the models the server reports, and **Test connection** checks it. Restart `npm run dev` after changing a `*_URL`.

To check that the model servers are up:

```bash
curl http://127.0.0.1:8000/v1/models      # MUSE (try 1234 or 8080 if 8000 fails)
curl http://127.0.0.1:11434/v1/models     # Ollama
```

## Connecting the NUVOLA-GX

**USB**: if your piano has a USB *computer* port (USB-B or USB-C), connect it to the Mac and press **Refresh** in Settings.

**Bluetooth MIDI**:
1. Close the Roland Piano App on your phone or tablet. The piano's Bluetooth MIDI connects to one device at a time.
2. On the Mac, open **Audio MIDI Setup** → **Window → Show MIDI Studio** → click the **Bluetooth** icon in the toolbar → **Connect** next to the piano.
3. In KeyQuest, open **Settings** → **Refresh**, and pick the piano if it isn't chosen automatically. The top-right pill turns green.

Press keys in **Settings** to test: the note name and velocity appear, and so does the range you've played. By default the app doesn't add its own sound for the real piano, since the NUVOLA-GX makes its own. There's a toggle if you want it.

## Adding songs

Lessons live in `src/content/lessons.ts`. Melodies use a short text notation:

```ts
rh('E4 q D4 q C4 h | E4 q D4 q C4 h')   // right hand, C position (finger numbers added automatically)
lh('C3 q G3 q C3 h', 4)                 // left hand, starting at beat 4
// durations: w=4 beats, dh=3, h=2, dq=1.5, q=1, e=0.5 ; r = rest ; | is only for readability
```

## Project structure

```
vite.config.ts                    dev server (port 5174) + /api/muse and /api/ollama proxies
src/content/lessons.ts            units, steps, songs, melody notation
src/engine/playSession.ts         wait / practice / perform engine and scoring
src/services/input.ts             Web MIDI, computer keyboard and on-screen keys as one input bus
src/services/audio.ts             metronome, synth, Listen playback
src/services/coach.ts             AI debrief + exercise generator, with built-in fallbacks
src/services/localAiClient.ts     OpenAI-compatible client (MUSE / Ollama)
src/store/useAppStore.ts          profiles, progress, streaks, settings (saved in localStorage)
src/components/KeyboardCanvas.tsx piano roll + keyboard canvas
src/screens/                      profiles, lesson map, steps, settings, free play
```

Scripts: `npm run dev`, `npm run build`, `npm run preview`, `npm run typecheck`.
