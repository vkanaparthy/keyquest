import { MIDDLE_C, parseNote } from '../music/theory'
import type { FingerStep, Hand, Song, SongNote, SongStep, Step, Unit } from '../music/types'
import { importedEntry } from '../store/useSongLibrary'
import { READING_LEVELS, generateReadingDrill, parseReadingStepId } from '../core/drills/reading'

/* ------------------------------------------------------------------ */
/* Tiny melody notation                                               */
/*   "E4 q D4 q C4 h | r q G4 dh"                                     */
/*   w=4 beats, dh=3, h=2, dq=1.5, q=1, e=0.5 ; r = rest ; | ignored  */
/*   "F4/1 q"        explicit finger number (thumb-under, stretches)  */
/*   "C4+E4+G4 h"    chord: notes played together                     */
/*   "B3/1+D4/2+G4/5 w"  chord with explicit fingers                  */
/* ------------------------------------------------------------------ */

const DURATIONS: Record<string, number> = { w: 4, dh: 3, h: 2, dq: 1.5, q: 1, e: 0.5 }

/** Key under each finger (index 0 = thumb). */
type Position = [number, number, number, number, number]

/** Right hand, thumb on Middle C. */
export const RH_C_POSITION: Position = [60, 62, 64, 65, 67]
/** Left hand one octave lower, little finger on C3, thumb on G3. */
export const LH_C_POSITION: Position = [55, 53, 52, 50, 48]

export function melody(hand: Hand, position: Position, text: string, startBeat = 0): SongNote[] {
  const tokens = text.replace(/\|/g, ' ').split(/\s+/).filter(Boolean)
  if (tokens.length % 2 !== 0) throw new Error(`Melody needs note/duration pairs: "${text}"`)
  const notes: SongNote[] = []
  let beat = startBeat
  for (let i = 0; i < tokens.length; i += 2) {
    const [pitch, durToken] = [tokens[i], tokens[i + 1]]
    const dur = DURATIONS[durToken]
    if (dur === undefined) throw new Error(`Unknown duration "${durToken}" in "${text}"`)
    if (pitch !== 'r') {
      for (const part of pitch.split('+')) {
        const [name, fingerText] = part.split('/')
        const midi = parseNote(name)
        if (midi === null) throw new Error(`Unknown note "${part}" in "${text}"`)
        const fingerIndex = position.indexOf(midi)
        const finger = fingerText ? Number(fingerText) : fingerIndex >= 0 ? fingerIndex + 1 : undefined
        if (finger !== undefined && !(finger >= 1 && finger <= 5)) throw new Error(`Bad finger "${part}" in "${text}"`)
        notes.push({ midi, start: beat, dur, hand, finger })
      }
    }
    beat += dur
  }
  return notes
}

function song(id: string, title: string, bpm: number, notes: SongNote[]): Song {
  return { id, title, bpm, beatsPerBar: 4, notes: [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi) }
}

function rh(text: string, startBeat = 0): SongNote[] {
  return melody('R', RH_C_POSITION, text, startBeat)
}

function lh(text: string, startBeat = 0): SongNote[] {
  return melody('L', LH_C_POSITION, text, startBeat)
}

function fingerStep(step: Omit<FingerStep, 'kind' | 'range'>): FingerStep {
  return { ...step, kind: 'finger', range: [step.hand === 'R' ? 48 : 36, step.hand === 'R' ? 72 : 60] }
}

function songStep(step: Omit<SongStep, 'kind'>): SongStep {
  return { ...step, kind: 'song' }
}

const C_RANGE: [number, number] = [48, 72]

/** Right hand, thumb on D4. */
const RH_D_POSITION: Position = [62, 64, 65, 67, 69]

/* "Drunken Sailor": a traditional shanty, in D Dorian so it stays on the white keys. */
const SAILOR_ENDING = 'C5/5 q A4/4 q G4/3 q E4/2 q | D4/1 h D4/1 h'
const SAILOR_MELODY = [
  // Verse
  'A4 q A4 e A4 e A4 q A4 e A4 e | A4 q D4 q F4 q A4 q',
  'G4/5 q G4/5 e G4/5 e G4/5 q G4/5 e G4/5 e | G4/5 q C4/1 q E4/3 q G4/5 q',
  'A4/2 q A4/2 e A4/2 e A4/2 q A4/2 e A4/2 e | A4/2 q B4/3 q C5/4 q D5/5 q',
  SAILOR_ENDING,
  // Chorus
  'A4 h A4 q A4 q | A4 q D4 q F4 q A4 q',
  'G4/5 h G4/5 q G4/5 q | G4/5 q C4/1 q E4/3 q G4/5 q',
  'A4/2 h A4/2 q A4/2 q | A4/2 q B4/3 q C5/4 q D5/5 q',
  SAILOR_ENDING,
].join(' | ')

const SAILOR_D = 'D3/5 h A3/1 h'
const SAILOR_C = 'C3/5 h G3/1 h'
const SAILOR_VERSE_BASS = [SAILOR_D, SAILOR_D, SAILOR_C, SAILOR_C, SAILOR_D, SAILOR_D, SAILOR_C, 'D3/5 w'].join(' | ')
const SAILOR_BASS = `${SAILOR_VERSE_BASS} | ${SAILOR_VERSE_BASS}`

/* ------------------------------------------------------------------ */
/* Units                                                              */
/* ------------------------------------------------------------------ */

export const UNITS: Unit[] = [
  {
    id: 'u1',
    number: 1,
    title: 'Find your way',
    kidTitle: 'Keyboard explorer',
    emoji: '🧭',
    summary: 'Black-key groups, every C, and the names of all the white keys.',
    steps: [
      {
        kind: 'intro',
        id: 'u1-map',
        title: 'The keyboard map',
        text: 'Piano keys repeat in a pattern. Learn the pattern once and you can find any note.',
        kidText: 'The piano has a secret pattern. Let’s crack it!',
        range: C_RANGE,
        highlight: [
          { midi: 48, label: 'C' },
          { midi: MIDDLE_C, label: 'Middle C' },
          { midi: 72, label: 'C' },
        ],
        points: [
          'Black keys come in groups of two and three, all the way up the keyboard.',
          'C is the white key just to the left of every group of two black keys.',
          'Middle C is the C nearest the centre of the piano. Sit facing it, an arm’s length from the keys.',
          'Going right, notes get higher; going left, they get lower.',
        ],
        kidPoints: [
          'Look at the black keys: they hide in groups of 2 and 3, like twins and triplets.',
          'C lives just to the left of the black-key twins. Every one of them!',
          'Middle C is the C in the middle of the piano. That’s your home base.',
          'Right is high and squeaky like a bird; left is low and growly like a bear.',
        ],
      },
      {
        kind: 'findKey',
        id: 'u1-c',
        title: 'Find the Cs',
        text: 'C is just left of each pair of black keys. Press the key on your piano.',
        kidText: 'Find C: the key just left of the black-key twins!',
        range: C_RANGE,
        rounds: [
          { prompt: 'Press any C', midi: 60, accept: 'pitchClass' },
          { prompt: 'Press Middle C', kidPrompt: 'Press Middle C, home base!', midi: 60, accept: 'exact' },
          { prompt: 'Press the C above Middle C', midi: 72, accept: 'exact' },
          { prompt: 'Press the C below Middle C', midi: 48, accept: 'exact' },
          { prompt: 'Press any C, as fast as you can', kidPrompt: 'Speed round: any C!', midi: 60, accept: 'pitchClass' },
        ],
      },
      {
        kind: 'findKey',
        id: 'u1-de',
        title: 'D and E',
        text: 'D sits between the two black keys. E is just to the right of them.',
        kidText: 'D hides between the black twins. E is just to their right.',
        range: C_RANGE,
        rounds: [
          { prompt: 'Press a D', midi: 62, accept: 'pitchClass' },
          { prompt: 'Press an E', midi: 64, accept: 'pitchClass' },
          { prompt: 'Press a C', midi: 60, accept: 'pitchClass' },
          { prompt: 'Press the D right after Middle C', midi: 62, accept: 'exact' },
          { prompt: 'Press the E right after that D', midi: 64, accept: 'exact' },
          { prompt: 'Press any D', midi: 62, accept: 'pitchClass' },
        ],
      },
      {
        kind: 'findKey',
        id: 'u1-fgab',
        title: 'F, G, A and B',
        text: 'F is just left of the three black keys. G and A are inside the group; B is just right of it.',
        kidText: 'F is just left of the black triplets. G and A hide inside, and B is on the right.',
        range: C_RANGE,
        rounds: [
          { prompt: 'Press an F', midi: 65, accept: 'pitchClass' },
          { prompt: 'Press a G', midi: 67, accept: 'pitchClass' },
          { prompt: 'Press an A', midi: 69, accept: 'pitchClass' },
          { prompt: 'Press a B', midi: 71, accept: 'pitchClass' },
          { prompt: 'Press the F above Middle C', midi: 65, accept: 'exact' },
          { prompt: 'Press any B', midi: 71, accept: 'pitchClass' },
        ],
      },
      {
        kind: 'findKey',
        id: 'u1-quiz',
        title: 'Name-the-key challenge',
        text: 'All seven letters, mixed up. Use the black-key groups to find each one.',
        kidText: 'Mystery keys! Use the twins and triplets to find each one.',
        range: C_RANGE,
        rounds: ['E', 'A', 'C', 'G', 'D', 'B', 'F', 'C'].map((letter) => ({
          prompt: `Press ${/[AEF]/.test(letter) ? 'an' : 'a'} ${letter}`,
          midi: parseNote(`${letter}4`) ?? 60,
          accept: 'pitchClass' as const,
        })),
      },
    ],
  },
  {
    id: 'u2',
    number: 2,
    title: 'Fingers & hand position',
    kidTitle: 'Finger friends',
    emoji: '🖐️',
    summary: 'Finger numbers, the C position for each hand, and your first five-finger walk.',
    steps: [
      {
        kind: 'intro',
        id: 'u2-numbers',
        title: 'Finger numbers',
        text: 'Every finger has a number. Music for beginners shows which finger to use on each note.',
        kidText: 'Your fingers have numbers, like players on a team!',
        range: [43, 72],
        highlight: [
          ...RH_C_POSITION.map((midi, i) => ({ midi, label: String(i + 1), hand: 'R' as Hand })),
          ...LH_C_POSITION.map((midi, i) => ({ midi, label: String(i + 1), hand: 'L' as Hand })),
        ],
        points: [
          'In both hands the thumb is 1 and the little finger is 5.',
          'Right-hand C position: thumb (1) on Middle C, then one finger per white key up to G (5).',
          'Left-hand C position: little finger (5) on the C below Middle C, thumb (1) on G.',
          'Keep your fingers gently curved, as if holding a ball, and play on the fingertips.',
        ],
        kidPoints: [
          'Thumbs are number 1. Little fingers are number 5. Same for both hands!',
          'Right hand: put your thumb on Middle C, and each finger gets its own white key.',
          'Left hand: little finger on the C below, thumb on G.',
          'Make your hand round like you’re holding a tiny ball.',
        ],
      },
      fingerStep({
        id: 'u2-rh-walk',
        title: 'Right hand: 1 to 5',
        text: 'Thumb on Middle C. Play the finger number shown.',
        kidText: 'Thumb on Middle C. Wiggle the finger the number says!',
        hand: 'R',
        position: RH_C_POSITION,
        sequence: [1, 2, 3, 4, 5, 5, 4, 3, 2, 1],
      }),
      fingerStep({
        id: 'u2-rh-mix',
        title: 'Right hand: mix it up',
        text: 'Same position, fingers out of order. Keep your hand still and let the fingers move.',
        kidText: 'The numbers are jumbled now. Keep your hand still!',
        hand: 'R',
        position: RH_C_POSITION,
        sequence: [1, 3, 5, 3, 1, 2, 4, 2, 1, 5],
      }),
      fingerStep({
        id: 'u2-lh-walk',
        title: 'Left hand: 5 to 1',
        text: 'Little finger on the C below Middle C, thumb on G.',
        kidText: 'Left hand: little finger on low C, thumb on G.',
        hand: 'L',
        position: LH_C_POSITION,
        sequence: [5, 4, 3, 2, 1, 1, 2, 3, 4, 5],
      }),
      songStep({
        id: 'u2-walk-r',
        title: 'Five-finger walk (right hand)',
        text: 'Your first piano roll! Press each note as it reaches the line. In Wait mode the music waits for you.',
        kidText: 'Notes fall down. Press each one when it touches the line!',
        defaultMode: 'wait',
        song: song('walk-r', 'Five-finger walk (right)', 72, rh('C4 q D4 q E4 q F4 q | G4 w | G4 q F4 q E4 q D4 q | C4 w')),
      }),
      songStep({
        id: 'u2-walk-l',
        title: 'Five-finger walk (left hand)',
        text: 'Same walk with the left hand: little finger on C, up to the thumb on G, and back.',
        kidText: 'Now the left hand takes a walk!',
        defaultMode: 'wait',
        song: song('walk-l', 'Five-finger walk (left)', 72, lh('C3 q D3 q E3 q F3 q | G3 w | G3 q F3 q E3 q D3 q | C3 w')),
      }),
    ],
  },
  {
    id: 'u3',
    number: 3,
    title: 'Steady beat',
    kidTitle: 'Beat keeper',
    emoji: '🥁',
    summary: 'Quarter, half and whole notes played in time with the metronome.',
    steps: [
      {
        kind: 'intro',
        id: 'u3-beat',
        title: 'Feel the beat',
        text: 'Music moves to a steady pulse called the beat. Now the roll keeps moving, so timing counts.',
        kidText: 'Music has a heartbeat. Let’s keep it steady!',
        range: C_RANGE,
        highlight: [{ midi: MIDDLE_C, label: 'Middle C' }],
        points: [
          'The metronome clicks once per beat, louder on beat 1 of each bar.',
          'A short bar on the roll is a quarter note: 1 beat. A long bar is a half note: 2 beats. A very long bar is a whole note: 4 beats.',
          'Hold each key until its bar has passed the line, then let go.',
          'In Practice mode the roll slows down but doesn’t wait. Count “1 2 3 4” out loud to help.',
        ],
        kidPoints: [
          'Tick, tick, tick: the metronome is the music’s heartbeat. The loud tick means “1”.',
          'Short bar = quick note (1 tick). Long bar = hold for 2 ticks. Super-long bar = 4 ticks!',
          'Keep your finger down until the bar has gone past the line.',
          'Count out loud: “1, 2, 3, 4”. Musicians do it too!',
        ],
      },
      songStep({
        id: 'u3-quarters',
        title: 'Quarter-note beat',
        text: 'Eight quarter notes on Middle C. Play exactly on each click.',
        kidText: 'Play Middle C on every tick!',
        defaultMode: 'practice',
        metronome: true,
        song: song('quarters', 'Quarter-note beat', 70, rh('C4 q C4 q C4 q C4 q | C4 q C4 q C4 q C4 q')),
      }),
      songStep({
        id: 'u3-long-short',
        title: 'Long and short',
        text: 'Quarter notes and half notes. Hold the half notes for two full beats.',
        kidText: 'Short, short, looong. Hold the long ones!',
        defaultMode: 'practice',
        metronome: true,
        song: song('long-short', 'Long and short', 70, rh('C4 q C4 q C4 h | C4 q C4 q C4 h | C4 h C4 h | C4 w')),
      }),
      songStep({
        id: 'u3-steps',
        title: 'Steps with rhythm',
        text: 'Move between C, D, E and G while keeping the beat.',
        kidText: 'Now hop between keys and keep the beat!',
        defaultMode: 'practice',
        metronome: true,
        song: song('steps-rhythm', 'Steps with rhythm', 72, rh('C4 q D4 q E4 h | E4 q D4 q C4 h | C4 q E4 q G4 h | G4 q E4 q C4 h')),
      }),
      songStep({
        id: 'u3-left-beat',
        title: 'Left-hand beat',
        text: 'Little finger on C and thumb on G. Keep the beat with your left hand.',
        kidText: 'Left hand’s turn to keep the beat!',
        defaultMode: 'practice',
        metronome: true,
        song: song('left-beat', 'Left-hand beat', 70, lh('C3 q C3 q C3 h | G3 q G3 q G3 h | C3 q G3 q C3 h | C3 w')),
      }),
    ],
  },
  {
    id: 'u4',
    number: 4,
    title: 'First songs',
    kidTitle: 'Song time',
    emoji: '🎵',
    summary: 'Real melodies in C position: each with the right hand, then the left, then hands taking turns.',
    steps: [
      songStep({
        id: 'u4-buns',
        title: 'Hot Cross Buns',
        text: 'Only three notes: E, D, C. Fingers 3, 2, 1. Learn it in Wait mode, then try Practice.',
        kidText: 'A song with just three notes. You’ve got this!',
        defaultMode: 'wait',
        song: song('hot-cross-buns', 'Hot Cross Buns', 84, rh('E4 q D4 q C4 h | E4 q D4 q C4 h | C4 q C4 q D4 q D4 q | E4 q D4 q C4 h')),
      }),
      songStep({
        id: 'u4-buns-left',
        title: 'Hot Cross Buns (left hand)',
        text: 'The same song an octave lower with the left hand: E, D, C are fingers 3, 4, 5.',
        kidText: 'Same song, bear voice: left hand!',
        defaultMode: 'wait',
        optional: true,
        song: song('hot-cross-buns-left', 'Hot Cross Buns (left hand)', 80, lh('E3 q D3 q C3 h | E3 q D3 q C3 h | C3 q C3 q D3 q D3 q | E3 q D3 q C3 h')),
      }),
      songStep({
        id: 'u4-mary',
        title: 'Mary Had a Little Lamb',
        text: 'Four notes this time, and one jump up to G with finger 5.',
        kidText: 'Mary’s little lamb! Watch out for the jump to G.',
        defaultMode: 'wait',
        song: song(
          'mary',
          'Mary Had a Little Lamb',
          88,
          rh('E4 q D4 q C4 q D4 q | E4 q E4 q E4 h | D4 q D4 q D4 h | E4 q G4 q G4 h | E4 q D4 q C4 q D4 q | E4 q E4 q E4 q E4 q | D4 q D4 q E4 q D4 q | C4 w'),
        ),
      }),
      songStep({
        id: 'u4-mary-left',
        title: 'Mary Had a Little Lamb (left hand)',
        text: 'The same tune an octave lower. Start on E with finger 3; the jump up to G is your thumb.',
        kidText: 'Mary’s lamb with your left hand! Your thumb gets the jump to G.',
        defaultMode: 'wait',
        optional: true,
        song: song(
          'mary-left',
          'Mary Had a Little Lamb (left hand)',
          80,
          lh('E3 q D3 q C3 q D3 q | E3 q E3 q E3 h | D3 q D3 q D3 h | E3 q G3 q G3 h | E3 q D3 q C3 q D3 q | E3 q E3 q E3 q E3 q | D3 q D3 q E3 q D3 q | C3 w'),
        ),
      }),
      songStep({
        id: 'u4-ode',
        title: 'Ode to Joy',
        text: 'Beethoven’s famous tune uses all five fingers. Watch the dotted rhythm at the end of each line.',
        kidText: 'A super-famous song by Beethoven. All five fingers get a turn!',
        defaultMode: 'wait',
        song: song(
          'ode-to-joy',
          'Ode to Joy',
          84,
          rh(
            'E4 q E4 q F4 q G4 q | G4 q F4 q E4 q D4 q | C4 q C4 q D4 q E4 q | E4 dq D4 e D4 h | E4 q E4 q F4 q G4 q | G4 q F4 q E4 q D4 q | C4 q C4 q D4 q E4 q | D4 dq C4 e C4 h',
          ),
        ),
      }),
      songStep({
        id: 'u4-ode-left',
        title: 'Ode to Joy (left hand)',
        text: 'All five left-hand fingers. Start on E with finger 3 and keep your little finger resting on C.',
        kidText: 'Beethoven again, this time with your left hand!',
        defaultMode: 'wait',
        optional: true,
        song: song(
          'ode-to-joy-left',
          'Ode to Joy (left hand)',
          76,
          lh(
            'E3 q E3 q F3 q G3 q | G3 q F3 q E3 q D3 q | C3 q C3 q D3 q E3 q | E3 dq D3 e D3 h | E3 q E3 q F3 q G3 q | G3 q F3 q E3 q D3 q | C3 q C3 q D3 q E3 q | D3 dq C3 e C3 h',
          ),
        ),
      }),
      songStep({
        id: 'u4-echo',
        title: 'Echo song: hands take turns',
        text: 'Keep both hands in C position. The right hand plays a phrase, then the left hand echoes it.',
        kidText: 'Right hand sings, left hand copies, like an echo in a cave!',
        defaultMode: 'wait',
        song: song('echo', 'Echo song', 80, [
          ...rh('C4 q D4 q E4 h', 0),
          ...lh('C3 q D3 q E3 h', 4),
          ...rh('E4 q F4 q G4 h', 8),
          ...lh('E3 q F3 q G3 h', 12),
          ...rh('G4 q E4 q C4 h', 16),
          ...lh('G3 q E3 q C3 h', 20),
        ]),
      }),
    ],
  },
  {
    id: 'u5',
    number: 5,
    title: 'Hands together',
    kidTitle: 'Team hands',
    emoji: '🤝',
    summary: 'Both hands at once: matching notes, then a melody over long bass notes.',
    steps: [
      {
        kind: 'intro',
        id: 'u5-together',
        title: 'Two hands at once',
        text: 'Playing with both hands is a new skill on its own. Start slowly and let each hand do one simple job.',
        kidText: 'Time for your hands to work as a team!',
        range: [43, 72],
        highlight: [
          ...RH_C_POSITION.map((midi, i) => ({ midi, label: String(i + 1), hand: 'R' as Hand })),
          ...LH_C_POSITION.map((midi, i) => ({ midi, label: String(i + 1), hand: 'L' as Hand })),
        ],
        points: [
          'Put both hands in C position: right thumb on Middle C, left little finger on the C below.',
          'When an orange and a blue bar reach the line together, press both keys at the same moment.',
          'Use Wait mode first. The music waits until both keys are down.',
          'In these songs the left hand mostly holds long notes while the right hand plays the tune. Keep the left key down for the whole bar.',
        ],
        kidPoints: [
          'Both hands go home: right thumb on Middle C, left pinky on the C below.',
          'Orange and blue bars landing together? Press both at the same time, like a high five!',
          'Wait mode is your friend. The music waits for both hands.',
          'The left hand plays loooong notes. Keep it pressed down while the right hand sings.',
        ],
      },
      songStep({
        id: 'u5-mirror',
        title: 'Walking together',
        text: 'Both hands play the same notes, an octave apart. Thumbs and little fingers do different jobs!',
        kidText: 'Both hands walk together: same notes, low and high.',
        defaultMode: 'wait',
        song: song('walk-together', 'Walking together', 66, [
          ...rh('C4 h D4 h | E4 h D4 h | E4 h F4 h | E4 w'),
          ...lh('C3 h D3 h | E3 h D3 h | E3 h F3 h | E3 w'),
        ]),
      }),
      songStep({
        id: 'u5-buns-drone',
        title: 'Hot Cross Buns with a bass note',
        text: 'The right hand plays the tune. The left hand holds one long note in each bar.',
        kidText: 'Right hand sings the song, left hand hums along!',
        defaultMode: 'wait',
        song: song('buns-bass', 'Hot Cross Buns with bass', 76, [
          ...rh('E4 q D4 q C4 h | E4 q D4 q C4 h | C4 q C4 q D4 q D4 q | E4 q D4 q C4 h'),
          ...lh('C3 w | C3 w | C3 h G3 h | C3 w'),
        ]),
      }),
      songStep({
        id: 'u5-mary-bass',
        title: 'Mary Had a Little Lamb with bass',
        text: 'Left hand plays C (finger 5) or G (thumb) at the start of each bar and holds it.',
        kidText: 'Mary’s lamb, now with a bass part. Low C or low G at the start of each bar!',
        defaultMode: 'wait',
        song: song('mary-bass', 'Mary with bass', 80, [
          ...rh(
            'E4 q D4 q C4 q D4 q | E4 q E4 q E4 h | D4 q D4 q D4 h | E4 q G4 q G4 h | E4 q D4 q C4 q D4 q | E4 q E4 q E4 q E4 q | D4 q D4 q E4 q D4 q | C4 w',
          ),
          ...lh('C3 w | C3 w | G3 w | C3 w | C3 w | C3 w | G3 w | C3 w'),
        ]),
      }),
      songStep({
        id: 'u5-ode-bass',
        title: 'Ode to Joy with bass',
        text: 'The bass alternates between C and G. In the last bar of each line the left hand changes halfway.',
        kidText: 'Beethoven with both hands. You’re a real pianist now!',
        defaultMode: 'wait',
        song: song('ode-bass', 'Ode to Joy with bass', 80, [
          ...rh(
            'E4 q E4 q F4 q G4 q | G4 q F4 q E4 q D4 q | C4 q C4 q D4 q E4 q | E4 dq D4 e D4 h | E4 q E4 q F4 q G4 q | G4 q F4 q E4 q D4 q | C4 q C4 q D4 q E4 q | D4 dq C4 e C4 h',
          ),
          ...lh('C3 w | G3 w | C3 w | G3 w | C3 w | G3 w | C3 w | G3 h C3 h'),
        ]),
      }),
    ],
  },
  {
    id: 'u6',
    number: 6,
    title: 'Rests & eighth notes',
    kidTitle: 'Stop and go',
    emoji: '⏯️',
    summary: 'Silent beats, quick pairs of notes, and the real rhythm of Hot Cross Buns.',
    steps: [
      {
        kind: 'intro',
        id: 'u6-rhythm',
        title: 'Silence and quick notes',
        text: 'Music is made of sound and silence. Rests are counted silences; eighth notes are two quick notes in one beat.',
        kidText: 'Sometimes music stops for a moment, and sometimes it runs!',
        range: C_RANGE,
        highlight: [{ midi: MIDDLE_C, label: 'Middle C' }],
        points: [
          'A rest is a beat where you play nothing. On the roll it’s an empty gap. Keep counting through it.',
          'An eighth note lasts half a beat. Two of them fit in one click: count “1 and 2 and 3 and 4 and”.',
          'Eighth notes look like short bars, half the length of a quarter note.',
          'Use Practice mode with the metronome. Rhythm is what these steps are about.',
        ],
        kidPoints: [
          'A rest means “shh!”: no playing, but keep counting in your head.',
          'Eighth notes are speedy: two of them squeeze into one tick. Say “1-and, 2-and”.',
          'Short bars on the roll are the speedy notes.',
          'Turn on the metronome and feel the tick-tock.',
        ],
      },
      songStep({
        id: 'u6-rests',
        title: 'Rest stop',
        text: 'Play, rest, play, rest. Lift your finger off during each rest and keep counting.',
        kidText: 'Play, shh, play, shh!',
        defaultMode: 'practice',
        metronome: true,
        song: song('rest-stop', 'Rest stop', 72, rh('C4 q r q E4 q r q | G4 q r q E4 q r q | C4 q E4 q G4 q r q | C4 h r h')),
      }),
      songStep({
        id: 'u6-eighths',
        title: 'Eighth-note steps',
        text: 'Pairs of eighth notes walk up and down the five-finger position. Count “1 and 2 and”.',
        kidText: 'Speedy fingers! Two quick notes on every tick.',
        defaultMode: 'practice',
        metronome: true,
        song: song(
          'eighth-steps',
          'Eighth-note steps',
          66,
          rh('C4 e D4 e E4 q E4 e D4 e C4 q | C4 e D4 e E4 e F4 e G4 h | G4 e F4 e E4 e D4 e C4 h | C4 e E4 e G4 e E4 e C4 h'),
        ),
      }),
      songStep({
        id: 'u6-buns-real',
        title: 'Hot Cross Buns (real rhythm)',
        text: 'Now with the real rhythm: “one a-penny, two a-penny” is eight quick eighth notes.',
        kidText: 'The real Hot Cross Buns, with the speedy “one a-penny, two a-penny” part!',
        defaultMode: 'practice',
        metronome: true,
        song: song(
          'buns-real',
          'Hot Cross Buns (real rhythm)',
          80,
          rh('E4 q D4 q C4 h | E4 q D4 q C4 h | C4 e C4 e C4 e C4 e D4 e D4 e D4 e D4 e | E4 q D4 q C4 h'),
        ),
      }),
      songStep({
        id: 'u6-lightly-row',
        title: 'Lightly Row',
        text: 'A folk song with rests at the end of some lines. Keep the beat going through the silence.',
        kidText: 'A sailing song! Rest at the end of some lines, like taking a breath.',
        defaultMode: 'wait',
        song: song(
          'lightly-row',
          'Lightly Row',
          88,
          rh(
            'G4 q E4 q E4 h | F4 q D4 q D4 h | C4 q D4 q E4 q F4 q | G4 q G4 q G4 q r q | G4 q E4 q E4 h | F4 q D4 q D4 h | C4 q E4 q G4 q G4 q | C4 h r h',
          ),
        ),
      }),
    ],
  },
  {
    id: 'u7',
    number: 7,
    title: 'First chords',
    kidTitle: 'Chord crew',
    emoji: '🎶',
    summary: 'The C, F and G chords, then chords in the left hand under a melody.',
    steps: [
      {
        kind: 'intro',
        id: 'u7-chords',
        title: 'What is a chord?',
        text: 'A chord is three or more notes played together. Three chords (C, F and G) can accompany thousands of songs.',
        kidText: 'A chord is when three notes sing together, like a little choir!',
        range: [55, 72],
        highlight: [
          { midi: 60, label: '1', hand: 'R' },
          { midi: 64, label: '3', hand: 'R' },
          { midi: 67, label: '5', hand: 'R' },
        ],
        points: [
          'C chord: C, E and G, with right-hand fingers 1, 3 and 5. Skip a white key between each note.',
          'F chord (in this position): C, F and A, fingers 1, 3 and 5. The thumb stays on C; the other fingers move up.',
          'G chord (in this position): B, D and G, fingers 1, 2 and 5. The thumb slides down to B.',
          'Press all three keys at exactly the same time, with a relaxed, round hand.',
        ],
        kidPoints: [
          'C chord: thumb, middle finger and pinky on C, E and G. Skip a key between each one.',
          'F chord: thumb stays on C, the other two fingers hop up to F and A.',
          'G chord: thumb slides down to B, then D and G.',
          'All three keys go down together, BOOM, like one big sound!',
        ],
      },
      songStep({
        id: 'u7-c-chord',
        title: 'C chord blocks',
        text: 'Only the C chord, in different rhythms. All three keys go down and up together.',
        kidText: 'Boom, boom, booooom: C chords only!',
        defaultMode: 'wait',
        song: song('c-blocks', 'C chord blocks', 66, rh('C4+E4+G4 h C4+E4+G4 h | C4+E4+G4 w | C4+E4+G4 q C4+E4+G4 q C4+E4+G4 h | C4+E4+G4 w')),
      }),
      songStep({
        id: 'u7-c-f',
        title: 'C and F',
        text: 'Switch between C and F. The thumb stays on C. Only fingers 3 and 5 move.',
        kidText: 'C to F and back. Your thumb stays home on C!',
        defaultMode: 'wait',
        song: song(
          'c-and-f',
          'C and F',
          66,
          rh('C4+E4+G4 w | C4/1+F4/3+A4/5 w | C4+E4+G4 h C4/1+F4/3+A4/5 h | C4+E4+G4 w'),
        ),
      }),
      songStep({
        id: 'u7-c-f-g',
        title: 'C, F and G',
        text: 'All three chords. For G, slide the thumb down to B. This order (C F G C) is one of the most common in music.',
        kidText: 'The three-chord adventure: C, F, G and home to C!',
        defaultMode: 'wait',
        song: song(
          'c-f-g',
          'C, F and G',
          66,
          rh('C4+E4+G4 w | C4/1+F4/3+A4/5 w | B3/1+D4/2+G4/5 w | C4+E4+G4 w | C4+E4+G4 h C4/1+F4/3+A4/5 h | B3/1+D4/2+G4/5 h C4+E4+G4 h'),
        ),
      }),
      songStep({
        id: 'u7-buns-chords',
        title: 'Hot Cross Buns with left-hand chords',
        text: 'The left hand plays chords: C (C E G, fingers 5 3 1) and G (B D G, fingers 5 3 1). The right hand plays the tune.',
        kidText: 'Left hand plays chords, right hand plays the song. Teamwork!',
        defaultMode: 'wait',
        song: song('buns-chords', 'Hot Cross Buns with chords', 72, [
          ...rh('E4 q D4 q C4 h | E4 q D4 q C4 h | C4 q C4 q D4 q D4 q | E4 q D4 q C4 h'),
          ...lh('C3+E3+G3 w | C3+E3+G3 w | C3+E3+G3 h B2/5+D3/3+G3/1 h | C3+E3+G3 w'),
        ]),
      }),
    ],
  },
  {
    id: 'u8',
    number: 8,
    title: 'Beyond five fingers',
    kidTitle: 'Explorer hands',
    emoji: '🚀',
    summary: 'Thumb-under, the C major scale, Twinkle Twinkle with a stretch to A, and a sea shanty.',
    steps: [
      {
        kind: 'intro',
        id: 'u8-thumb',
        title: 'Thumb under, finger over',
        text: 'Five fingers can play more than five notes. The trick: tuck your thumb under to keep going.',
        kidText: 'Your thumb has a secret move: it can sneak under your hand!',
        range: [55, 76],
        highlight: [
          { midi: 60, label: '1', hand: 'R' },
          { midi: 62, label: '2', hand: 'R' },
          { midi: 64, label: '3', hand: 'R' },
          { midi: 65, label: '1', hand: 'R' },
          { midi: 67, label: '2', hand: 'R' },
          { midi: 69, label: '3', hand: 'R' },
          { midi: 71, label: '4', hand: 'R' },
          { midi: 72, label: '5', hand: 'R' },
        ],
        points: [
          'The C major scale is all the white keys from C to the next C: 8 notes.',
          'Going up with the right hand: fingers 1 2 3 on C D E, then tuck the thumb under finger 3 to play F with 1, then 2 3 4 5 on G A B C.',
          'Going down: 5 4 3 2 1 on C B A G F, then cross finger 3 over the thumb to E, then 2 1 on D C.',
          'Keep the wrist level and let the hand glide sideways. Don’t twist the elbow.',
        ],
        kidPoints: [
          'A scale is a staircase of white keys, from C up to the next C.',
          'Going up: 1, 2, 3, then your thumb sneaks under to F, then 2, 3, 4, 5!',
          'Coming down: 5, 4, 3, 2, 1, then finger 3 hops over your thumb to E, then 2, 1.',
          'Glide your hand sideways, smooth like a skater.',
        ],
      },
      songStep({
        id: 'u8-thumb-under',
        title: 'Thumb-under practice',
        text: 'Just the tricky move: C D E with 1 2 3, thumb under to F, then back the same way.',
        kidText: 'Practise the sneaky thumb move, slowly!',
        defaultMode: 'wait',
        song: song(
          'thumb-under',
          'Thumb-under practice',
          66,
          rh('C4/1 q D4/2 q E4/3 q F4/1 q | E4/3 q D4/2 q C4/1 h | C4/1 q D4/2 q E4/3 q F4/1 q | G4/2 q F4/1 q E4/3 h'),
        ),
      }),
      songStep({
        id: 'u8-scale-up',
        title: 'C major scale, going up',
        text: 'All eight notes from Middle C to the C above. Watch for the thumb on F.',
        kidText: 'Climb the staircase from Middle C all the way up!',
        defaultMode: 'wait',
        song: song('scale-up', 'C major scale up', 72, rh('C4/1 q D4/2 q E4/3 q F4/1 q | G4/2 q A4/3 q B4/4 q C5/5 q | C5/5 w')),
      }),
      songStep({
        id: 'u8-scale-both',
        title: 'C major scale, up and down',
        text: 'Up with the thumb under, down with finger 3 crossing over. Try it in Practice mode once it feels smooth.',
        kidText: 'Up the stairs and back down again!',
        defaultMode: 'wait',
        song: song(
          'scale-both',
          'C major scale up and down',
          72,
          rh('C4/1 q D4/2 q E4/3 q F4/1 q | G4/2 q A4/3 q B4/4 q C5/5 q | B4/4 q A4/3 q G4/2 q F4/1 q | E4/3 q D4/2 q C4/1 h'),
        ),
      }),
      songStep({
        id: 'u8-twinkle',
        title: 'Twinkle Twinkle Little Star',
        text: 'Thumb on C. The first line stretches finger 5 up to A, then the hand settles back into C position.',
        kidText: 'Twinkle, twinkle! Stretch your pinky up to A for the “little star” part.',
        defaultMode: 'wait',
        song: song(
          'twinkle',
          'Twinkle Twinkle Little Star',
          88,
          rh(
            'C4/1 q C4/1 q G4/4 q G4/4 q | A4/5 q A4/5 q G4/4 h | F4/4 q F4/4 q E4/3 q E4/3 q | D4/2 q D4/2 q C4/1 h | G4/5 q G4/5 q F4/4 q F4/4 q | E4/3 q E4/3 q D4/2 h | G4/5 q G4/5 q F4/4 q F4/4 q | E4/3 q E4/3 q D4/2 h | C4/1 q C4/1 q G4/4 q G4/4 q | A4/5 q A4/5 q G4/4 h | F4/4 q F4/4 q E4/3 q E4/3 q | D4/2 q D4/2 q C4/1 h',
          ),
        ),
      }),
      songStep({
        id: 'u8-sailor',
        title: 'Drunken Sailor',
        text: 'A traditional sea shanty. Start with your thumb on D and finger 5 on A. The second line moves the whole hand one key down, and the third moves it up to finish on high D.',
        kidText: 'Ahoy! A real sailor song. Put your thumb on D and your pinky on A, then set sail!',
        defaultMode: 'wait',
        song: song('drunken-sailor', 'Drunken Sailor', 92, melody('R', RH_D_POSITION, SAILOR_MELODY)),
      }),
      songStep({
        id: 'u8-sailor-both',
        title: 'Drunken Sailor with bass',
        text: 'The left hand rocks between two notes, like a ship: D and A, then C and G. Learn each hand by itself first.',
        kidText: 'Now your left hand rocks like a ship on the waves!',
        defaultMode: 'wait',
        song: song('drunken-sailor-both', 'Drunken Sailor with bass', 80, [...melody('R', RH_D_POSITION, SAILOR_MELODY), ...melody('L', LH_C_POSITION, SAILOR_BASS)]),
      }),
    ],
  },
]

/* ------------------------------------------------------------------ */
/* Lookups                                                            */
/* ------------------------------------------------------------------ */

export const ALL_STEPS: Array<{ unit: Unit; step: Step; index: number }> = UNITS.flatMap((unit) =>
  unit.steps.map((step, index) => ({ unit, step, index })),
)

/** The Reading track's drills are generated, so they live outside UNITS. */
export const READING_UNIT: Unit = {
  id: 'reading',
  number: 0,
  title: 'Reading',
  kidTitle: 'Note reading',
  emoji: '📖',
  summary: 'Generated sight-reading drills: a new one every time.',
  steps: [],
}

const readingEntries = new Map<string, { unit: Unit; step: Step; index: number }>()

/** Builds (once, then cached) the step for a drill id like "reading:R3:12345". */
function readingEntry(stepId: string): { unit: Unit; step: Step; index: number } | undefined {
  const cached = readingEntries.get(stepId)
  if (cached) return cached
  const parsed = parseReadingStepId(stepId)
  if (!parsed) return undefined
  const drill = generateReadingDrill(parsed.level, parsed.seed)
  const where = drill.key === 'G' ? `${drill.positionName}, key of G` : drill.positionName
  const step: SongStep = {
    id: stepId,
    kind: 'song',
    title: drill.song.title,
    text: `${drill.level.instructions} (${where}.)`,
    song: drill.song,
    defaultMode: 'wait',
  }
  const entry = { unit: READING_UNIT, step, index: READING_LEVELS.indexOf(drill.level) }
  readingEntries.set(stepId, entry)
  return entry
}

export function findStep(stepId: string): { unit: Unit; step: Step; index: number } | undefined {
  return ALL_STEPS.find((entry) => entry.step.id === stepId) ?? readingEntry(stepId) ?? importedEntry(stepId)
}

export function nextStepId(stepId: string): string | null {
  const i = ALL_STEPS.findIndex((entry) => entry.step.id === stepId)
  return i >= 0 && i + 1 < ALL_STEPS.length ? ALL_STEPS[i + 1].step.id : null
}

/** The step that has to be passed to open this one (optional practice steps never block the way). */
export function requiredBefore(stepId: string): Step | null {
  let i = ALL_STEPS.findIndex((entry) => entry.step.id === stepId) - 1
  while (i >= 0) {
    const { step } = ALL_STEPS[i]
    if (!(step.kind === 'song' && step.optional)) return step
    i -= 1
  }
  return null
}

/** Stars needed on a step to unlock the next one. */
export const STARS_TO_UNLOCK = 2
