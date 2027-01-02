# KeyQuest

Beginner piano lessons for your **Roland NUVOLA-GX** (or any MIDI keyboard), for kids and adults. Notes fall onto an on-screen keyboard (a "piano roll"), the app hears what you play through **Web MIDI**, scores it, and a coach gives friendly feedback and writes practice exercises: a local model on your computer (**MUSE** or **Ollama**) during development, built-in tips otherwise.

Built with Vite, React 19, TypeScript and Zustand. No accounts, no cloud: progress is saved in the browser.

## What's inside

- **8 units, 43 steps**:
  1. Find your way
  2. Fingers & hand position
  3. Steady beat
  4. First songs: Hot Cross Buns, Mary Had a Little Lamb, Ode to Joy, each with a left-hand version (optional practice)
  5. Hands together: melodies over bass notes
  6. Rests & eighth notes, with Lightly Row
  7. First chords: C, F and G, including left-hand chords under a melody
  8. Beyond five fingers: thumb-under, the C major scale, Twinkle Twinkle Little Star
- **Step types**: short lessons, key-finding games, finger-number drills, and songs on the piano roll.
- **Three play modes** for every song:
  - **Wait**: the roll stops until you play the right key. Play ahead and it hurries to catch up.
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
- **Mixed reality on Meta Quest**: notes fall onto your real piano keys. Plug the piano into the headset's USB-C port: no computer needed. Works offline once loaded.
- **Metronome** with a count-in, and **Listen** to hear a song before you play it.
- **No piano needed for testing**: the computer keyboard plays notes (A W S E D F T G Y H U J K…, with Z/X to change octave), and you can click the on-screen keys.

## Setup (macOS)

```bash
cd ~/Desktop/code/AI/keyquest-webxr
npm install
cp .env.example .env       # set your MUSE / Ollama model names
npm run dev                # opens https://localhost:5174 in your browser
```

Use **Google Chrome**. Safari doesn't support Web MIDI. The dev server uses HTTPS (mkcert) because the Quest needs it for mixed reality. If you already installed the mkcert certificate authority for Pinboard XR, there's no password prompt. Chrome asks once for permission to use MIDI devices; click **Allow**.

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

**USB**: if your piano has a USB *computer* port (USB-B or USB-C), connect it to the Quest's USB-C port (or to your computer) and press **Refresh** in Settings.

**Bluetooth MIDI**:
1. Close the Roland Piano App on your phone or tablet. The piano's Bluetooth MIDI connects to one device at a time.
2. On the Mac, open **Audio MIDI Setup** → **Window → Show MIDI Studio** → click the **Bluetooth** icon in the toolbar → **Connect** next to the piano.
3. In KeyQuest, open **Settings** → **Refresh**, and pick the piano if it isn't chosen automatically. The top-right pill turns green.

### Timing calibration

Bluetooth MIDI and audio output add a small delay, so without correction you can be marked "late" when you were on time. In **Settings → Timing calibration**, press **Start calibration**. After a 4-click count-in, tap any piano key along with the next 12 clicks. KeyQuest measures the median delay and subtracts it when scoring. It takes about 15 seconds; redo it if you switch between USB and Bluetooth. You can also adjust the correction with the slider.

Press keys in **Settings** to test: the note name and velocity appear, and so does the range you've played. By default the app doesn't add its own sound for the real piano, since the NUVOLA-GX makes its own. There's a toggle if you want it.

## Mixed reality (Meta Quest 3 / 3S)

Notes fall onto your **real** piano keys, keys glow in the hand color just before you play them, and they flash green or red when you do. A floating panel beside the keyboard has the controls, the score and the coach.

1. **Plug in the piano:** connect its USB computer port to the Quest's USB-C port. Allow MIDI access when Quest Browser asks. To keep the headset charging while you play, use a USB-C hub with power pass-through (check that MIDI still works through it).
2. Open KeyQuest in **Meta Quest Browser** (or the installed app), pick a song step, then press **🥽 Mixed reality** → **Enter mixed reality**.
3. **Line up with the piano**: put the controllers down so hand tracking takes over. With one index finger, press the **lowest white key** on the far left, then the **highest white key** on the far right, then **middle C** in the centre of the key, sitting as you do when you play (this one sets the exact position). Press and hold each key for a moment. KeyQuest reads your fingertip position at each press and fits the overlay to your keys. If it's slightly off, open **Adjust overlay** and use **Snap to a key**: press one white key near the middle with your index finger and the overlay moves to match. The same panel has arrows, height, turn and key width, in steps of 1 to 20 mm. The panel stands right behind the keys, and every key is outlined in blue while it's open: match the lines to the gaps between the real keys; **Undo all** puts back what you had.
   - KeyQuest then saves a **persistent spatial anchor** at your piano, so next time the overlay appears on your keys straight away. Press **Re-align** if you moved the piano or the glow is off. (Quest Browser keeps anchors per site: they're lost if you clear the site's data, and aren't saved in private browsing.)
4. Choose Wait / Practice / Perform on the panel and press **Start**. Poke the buttons with a fingertip, or pinch from a distance.

Tips:
- Calibrate the timing **in the headset** (Settings → Timing calibration in Quest Browser).
- No piano nearby? **Stand-in keyboard** on the calibration panel draws virtual keys in front of you.
- **Falling notes / Both / Sheet only** on the floating panel chooses what stands behind the keys. **Sheet only** shows full pages of the song with no falling notes, for learning to read music: the bar you're playing is shaded, notes turn green or red as you play, and the other page turns ahead to the next one. In Wait mode, **Key hint** lights the key if you're stuck for 4 seconds; switch it off for pure reading.
- **♫ Songs** on the floating panel lets you pick another song or reading drill without leaving mixed reality. It is hidden while a song is playing.
- On a computer, **Preview on this screen** shows the scene with a stand-in keyboard. **Enter mixed reality (emulator)** starts Meta's Quest emulator at `https://localhost:5174`.
- Bluetooth MIDI pianos connecting straight to the headset are untested; USB is the supported path.

### Developing with the piano on your computer (dev only)

Under `npm run dev` only, a page with the piano connected relays every note to the other KeyQuest pages through the dev server, so you can keep the piano on your computer while testing in the headset:

1. Keep KeyQuest open at `https://localhost:5174` on the computer with the piano connected. **Settings → Piano** shows "Share this piano with the headset" and how many pages are connected.
2. On the Quest, open `https://<computer IP>:5174` (on a Mac: `ipconfig getifaddr en0`). Choose **Advanced → Proceed** on the certificate warning, once. Keep both devices on the same Wi-Fi.

The relay adds Wi-Fi delay and jitter, so timing scores are less precise than with the piano plugged into the headset. Production builds don't include it.

## Production build and offline use

```bash
npm run build      # writes dist/: the app, manifest.webmanifest, icons and sw.js
npm run preview    # serves dist/ at https://localhost:5174 to try it
```

Host `dist/` on any static HTTPS server; for Cloudflare Pages, see [docs/hosting.md](docs/hosting.md). The build includes a web app manifest (for installing and for Bubblewrap packaging) and a service worker generated in `vite.config.ts`. The service worker caches the app (about 1.4 MB; the desktop-only Quest emulator is left out), so after the first load KeyQuest starts and plays with no network. Pages load network-first, so a new release shows up the next time the headset is online. The AI coach needs the local model servers and the dev proxy, so a production build hides its settings and uses the built-in tips.

## Seasonal themes

**Settings → Theme** gives each player a look of their own: **Plain**, one of eight holidays, or **Auto**, which follows the calendar: Valentine’s Day (February 7–14), Easter (the week before, to Easter Monday), Memorial Day (that long weekend), the 4th of July (July 1–5), Halloween (October 17–31), Veterans Day (November 8–11), Christmas (December 1–26) and New Year (December 27 to January 6). A theme changes the page colours and scenery, the confetti, and the panels in mixed reality, and puts a scene behind the piano. Memorial Day and Veterans Day are kept quiet: no fireworks, and no confetti at all on Memorial Day.

Themes never change the note colours, and nothing decorative is drawn over the keys or in front of the music. Movement is turned off if the device asks for reduced motion. To add a theme, describe it in `src/themes/seasons.ts`, draw it in `src/themes/scenery.ts`, and give it page colours in `src/styles.css`.

## Importing MIDI files

On the main page, **My songs → Import MIDI** (or drag a `.mid` file onto that section) turns a MIDI file into a song you can play in every mode, in 2D and in mixed reality (**♫ Songs → My songs**).

- Choose which part each hand plays. KeyQuest suggests a choice, and can split a single part between the hands.
- Files exported from notation software work best. Timing is rounded to sixteenth notes, so triplets and live recordings are approximate.
- One steady tempo and one time signature are used. Songs longer than 4,000 notes are cut at a bar line.
- MIDI files don't contain finger numbers, so imported songs don't show them.
- Songs are saved in the browser on that device. To play one in the headset, import it in Quest Browser; clearing the site's data deletes it.

## Adding songs to the course

Lessons live in `src/content/lessons.ts`. Melodies use a short text notation:

```ts
rh('E4 q D4 q C4 h | E4 q D4 q C4 h')   // right hand, C position (finger numbers added automatically)
lh('C3 q G3 q C3 h', 4)                 // left hand, starting at beat 4
rh('C4/1 q D4/2 q E4/3 q F4/1 q')       // explicit finger numbers (thumb-under, stretches)
rh('C4+E4+G4 h B3/1+D4/2+G4/5 h')       // chords: notes joined with +
// durations: w=4 beats, dh=3, h=2, dq=1.5, q=1, e=0.5 ; r = rest ; | is only for readability
```

## Project structure

```
vite.config.ts                    HTTPS dev server (port 5174), /api/muse + /api/ollama proxies, dev-only piano relay, offline service worker
public/                           web app manifest and icons
src/content/lessons.ts            units, steps, songs, melody notation
src/engine/playSession.ts         wait / practice / perform engine and scoring
src/core/midi/                    MIDI file reader, and conversion to a KeyQuest song
src/store/useSongLibrary.ts       imported songs (saved in localStorage)
src/themes/                       seasonal themes: dates and colours, scenery, picker
src/services/input.ts             Web MIDI, computer keyboard and on-screen keys as one input bus
src/services/audio.ts             metronome, synth, Listen playback
src/services/coach.ts             AI debrief + exercise generator, with built-in fallbacks
src/services/localAiClient.ts     OpenAI-compatible client (MUSE / Ollama)
src/store/useAppStore.ts          profiles, progress, streaks, settings (saved in localStorage)
src/components/KeyboardCanvas.tsx piano roll + keyboard canvas
src/components/LatencyCalibration.tsx  tap-along timing calibration
src/screens/                      profiles, lesson map, steps, settings, free play
src/mr/                           mixed reality: calibration, key glows, falling notes, floating panel, Quest emulator
```

Scripts: `npm run dev`, `npm run build`, `npm run preview`, `npm run typecheck`.
