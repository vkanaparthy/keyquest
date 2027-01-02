/**
 * The AI coach: turns a play-through's numbers into a short, friendly debrief, and
 * writes targeted practice exercises. Uses the local model (MUSE or Ollama) when it is
 * reachable and falls back to built-in tips and exercises when it is not.
 */

import type { PlayResult } from '../engine/playSession'
import { melody } from '../content/lessons'
import { asciiNoteName, noteName, parseNote } from '../music/theory'
import type { Hand, Song, SongNote } from '../music/types'
import { PROVIDERS, chatCompletion, describeAiError, stripReasoning, type Provider } from './localAiClient'
import type { ProfileKind } from '../store/useAppStore'

/** The models are only reachable through the dev server's proxy; the published app uses built-in tips. */
export const AI_AVAILABLE = import.meta.env.DEV

export interface CoachConfig {
  provider: Provider
  model: string
  kind: ProfileKind
  name: string
}

export interface CoachReply {
  text: string
  /** 'ai' when the local model answered, 'builtin' when the fallback was used. */
  source: 'ai' | 'builtin'
  note?: string
}

const MODE_LABEL = { wait: 'Wait mode (the music waits for each note)', practice: 'Practice mode', perform: 'Perform mode' }

/** Compact, model-friendly description of the result. */
export function describeResult(result: PlayResult): string {
  const lines: string[] = []
  lines.push(`Song: ${result.songTitle}. ${MODE_LABEL[result.mode]} at ${result.bpm} BPM (${Math.round(result.tempoScale * 100)}% speed).`)
  lines.push(`Score: ${result.accuracy}% accuracy, ${result.stars} of ${result.maxStars} possible stars.`)
  lines.push(`Notes: ${result.hits} of ${result.total} played correctly, ${result.missed} missed, ${result.wrongPresses} wrong keys pressed.`)
  if (!result.hasFingers) lines.push('This song has no finger numbers, so don’t mention them.')
  for (const hand of ['R', 'L'] as Hand[]) {
    const h = result.perHand[hand]
    if (h.total > 0) lines.push(`${hand === 'R' ? 'Right' : 'Left'} hand: ${h.hit}/${h.total} correct.`)
  }
  if (result.mode !== 'wait') {
    if (result.avgOffsetMs !== null) {
      const tendency = result.avgOffsetMs > 40 ? 'late (behind the beat)' : result.avgOffsetMs < -40 ? 'early (rushing)' : 'well on the beat'
      lines.push(`Timing: on average ${Math.abs(result.avgOffsetMs)} ms ${tendency}. ${result.early} notes clearly early, ${result.late} clearly late.`)
    }
    if (result.shortHolds > 0) {
      const which = result.shortHoldNotes.slice(0, 4).map((n) => `${asciiNoteName(n.midi)} in bar ${n.bar}`)
      lines.push(`Long notes released too early: ${result.shortHolds} (${which.join(', ')}).`)
    }
  }
  if (result.missedNotes.length) {
    lines.push(`Missed notes: ${result.missedNotes.slice(0, 6).map((n) => `${asciiNoteName(n.midi)} (bar ${n.bar})`).join(', ')}.`)
  }
  const swaps = result.wrongDetails.filter((w) => w.expected !== undefined).slice(0, 5)
  if (swaps.length) {
    lines.push(`Wrong keys: ${swaps.map((w) => `played ${asciiNoteName(w.midi)} instead of ${asciiNoteName(w.expected!)}`).join('; ')}.`)
  }
  const hardBars = result.perBar.filter((b) => b.missed + b.wrong > 0).slice(0, 4)
  if (hardBars.length) {
    lines.push(`Trickiest bars: ${hardBars.map((b) => `bar ${b.bar} (${b.missed} missed, ${b.wrong} wrong)`).join(', ')}.`)
  }
  return lines.join('\n')
}

function systemPrompt(kind: ProfileKind, name: string): string {
  const voice =
    kind === 'kid'
      ? `You are a warm, playful piano teacher talking to a child named ${name} (about 6 to 12 years old). Use simple words, be encouraging, and use at most one emoji.`
      : `You are a calm, encouraging piano teacher talking to an adult beginner named ${name}. Be specific and practical, without jargon.`
  return (
    `${voice} You get the numbers from one practice run on a digital piano. ` +
    'Reply with exactly 2 or 3 short sentences: first how it went, then the single most useful thing to fix, ' +
    'with a concrete way to practise it (for example: slow the tempo, count out loud, practise one bar, watch a finger number). ' +
    'Be honest and match the score: praise only what the numbers support. Below 50% accuracy, say kindly that it needs more work and never call it a good job. ' +
    'Mention bar numbers or note names when they help. No lists, no headings, no markdown.'
  )
}

/** Built-in debrief when no model is available. */
export function builtinTips(result: PlayResult, kind: ProfileKind, name: string): string {
  const kid = kind === 'kid'
  const praise =
    result.accuracy >= 90
      ? kid
        ? `Wow, ${name}, that was amazing!`
        : `Excellent run, ${name}.`
      : result.accuracy >= 70
        ? kid
          ? `Nice work, ${name}! You’re getting it.`
          : `Good progress, ${name}.`
        : result.accuracy >= 50
          ? kid
            ? `You’re on your way, ${name}, but some notes got away.`
            : `You’re getting there, ${name}, with some slips to clean up.`
          : kid
            ? `That was a tricky one, ${name}. Let’s slow down and try again.`
            : `This one isn’t there yet, ${name}: ${result.hits} of ${result.total} notes, ${result.wrongPresses} wrong keys.`

  const swaps = result.wrongDetails.filter((w) => w.expected !== undefined)
  let fix: string
  if (result.missed + result.wrongPresses === 0 && result.shortHolds === 0 && (result.avgOffsetMs === null || Math.abs(result.avgOffsetMs) < 60)) {
    fix =
      result.mode === 'wait'
        ? kid
          ? 'Ready for a challenge? Try Practice mode where the music keeps going!'
          : 'You’re ready for Practice mode, where the roll keeps moving.'
        : kid
          ? 'Try it a little faster next time!'
          : 'Next, nudge the tempo up a little or try Perform mode.'
  } else if (swaps.length > 0) {
    const w = swaps[0]
    fix = kid
      ? `Watch out for ${noteName(w.expected!)}: you played ${noteName(w.midi)} instead.${result.hasFingers ? ' Look at the finger number on the falling bar.' : ' Go slowly and look before you press!'}`
      : `The most common slip was ${noteName(w.midi)} instead of ${noteName(w.expected!)}. ${result.hasFingers ? 'Check the finger number and keep your hand in position.' : 'Slow down there and find the key before you press it.'}`
  } else if (result.shortHolds > 0) {
    fix = kid
      ? 'Keep your finger down on the long notes until the bar goes all the way past the line.'
      : 'Hold the half and whole notes for their full length: count the beats while the key is down.'
  } else if (result.avgOffsetMs !== null && result.avgOffsetMs > 60) {
    fix = kid ? 'You were a little slow. Listen to the clicks and play right on them.' : 'You tended to play late. Count “1 2 3 4” with the clicks and play on the count.'
  } else if (result.avgOffsetMs !== null && result.avgOffsetMs < -60) {
    fix = kid ? 'You were in a hurry! Wait for each note to touch the line.' : 'You were rushing a little. Let each note reach the line before you play it.'
  } else {
    const bar = result.perBar.find((b) => b.missed > 0)
    fix = bar
      ? kid
        ? `Bar ${bar.bar} was the tricky part. Try that bit slowly a few times.`
        : `Bar ${bar.bar} needs attention. Practise it on its own at a slower tempo.`
      : kid
        ? 'Try it again slowly, then speed up.'
        : 'Repeat it at a slower tempo, then build back up.'
  }
  return `${praise} ${fix}`
}

export async function coachFeedback(result: PlayResult, config: CoachConfig, signal?: AbortSignal): Promise<CoachReply> {
  if (!AI_AVAILABLE) return { text: builtinTips(result, config.kind, config.name), source: 'builtin' }
  try {
    const text = await chatCompletion({
      provider: config.provider,
      model: config.model,
      temperature: 0.5,
      maxTokens: 220,
      signal,
      messages: [
        { role: 'system', content: systemPrompt(config.kind, config.name) },
        { role: 'user', content: describeResult(result) },
      ],
    })
    const clean = stripReasoning(text).replace(/\*\*/g, '').replace(/^#+\s*/gm, '').trim()
    return { text: clean, source: 'ai' }
  } catch (error) {
    return {
      text: builtinTips(result, config.kind, config.name),
      source: 'builtin',
      note: `${PROVIDERS[config.provider].label} unavailable: ${describeAiError(error)}`,
    }
  }
}

/* ------------------------------------------------------------------ */
/* Exercises                                                          */
/* ------------------------------------------------------------------ */

type Position = [number, number, number, number, number]

/** Works out which hand and five-finger position a song uses. */
function positionFor(song: Song): { hand: Hand; position: Position } {
  const counts = { L: 0, R: 0 }
  song.notes.forEach((n) => counts[n.hand]++)
  const hand: Hand = counts.L > counts.R ? 'L' : 'R'
  const notes = song.notes.filter((n) => n.hand === hand)
  const position: Position = [0, 0, 0, 0, 0]
  notes.forEach((n) => {
    if (n.finger) position[n.finger - 1] = n.midi
  })
  if (position.some((m) => m === 0)) {
    // Fill gaps with the C-position defaults for that hand.
    const base: Position = hand === 'R' ? [60, 62, 64, 65, 67] : [55, 53, 52, 50, 48]
    position.forEach((m, i) => {
      if (m === 0) position[i] = base[i]
    })
  }
  return { hand, position }
}

const BEATS: Record<string, string> = { '4': 'w', '2': 'h', '1': 'q' }

function toSong(title: string, hand: Hand, position: Position, items: Array<{ midi: number; beats: number }>, bpm: number): Song {
  const text = items.map((i) => `${asciiNoteName(i.midi)} ${BEATS[String(i.beats)] ?? 'q'}`).join(' ')
  const notes: SongNote[] = melody(hand, position, text)
  return { id: `exercise-${Date.now()}`, title, bpm, beatsPerBar: 4, notes }
}

/** Pads a list of notes to whole bars of 4 beats by stretching the last note. */
function fitBars(items: Array<{ midi: number; beats: number }>): Array<{ midi: number; beats: number }> {
  const total = items.reduce((s, i) => s + i.beats, 0)
  const rem = total % 4
  if (rem === 0 || items.length === 0) return items
  const last = items[items.length - 1]
  const need = 4 - rem
  const beats = last.beats + need
  if (beats === 2 || beats === 4) return [...items.slice(0, -1), { midi: last.midi, beats }]
  return [...items, ...Array.from({ length: need }, () => ({ midi: last.midi, beats: 1 }))]
}

/** Built-in exercise: short patterns around the notes that caused trouble. */
export function builtinExercise(result: PlayResult, song: Song): Song {
  const { hand, position } = positionFor(song)
  const allowed = new Set(position)
  const trouble = [
    ...result.wrongDetails.map((w) => w.expected).filter((m): m is number => m !== undefined),
    ...result.missedNotes.map((n) => n.midi),
    ...result.shortHoldNotes.map((n) => n.midi),
  ].filter((m) => allowed.has(m))
  const sorted = [...position].sort((a, b) => a - b)
  const focus = trouble.length ? trouble[0] : sorted[2]
  const idx = sorted.indexOf(focus)
  const below = sorted[Math.max(0, idx - 1)]
  const above = sorted[Math.min(sorted.length - 1, idx + 1)]
  const items = [
    { midi: below, beats: 1 },
    { midi: focus, beats: 1 },
    { midi: above, beats: 1 },
    { midi: focus, beats: 1 },
    { midi: focus, beats: 1 },
    { midi: below, beats: 1 },
    { midi: focus, beats: 2 },
    { midi: above, beats: 1 },
    { midi: focus, beats: 1 },
    { midi: below, beats: 1 },
    { midi: focus, beats: 1 },
    { midi: focus, beats: 4 },
  ]
  return toSong(`Focus on ${noteName(focus)}`, hand, position, items, Math.max(60, Math.round(song.bpm * 0.85)))
}

export interface ExerciseReply {
  song: Song
  source: 'ai' | 'builtin'
  note?: string
}

/** Asks the model for a short drill limited to the song's five-finger position. */
export async function generateExercise(result: PlayResult, song: Song, config: CoachConfig): Promise<ExerciseReply> {
  if (!AI_AVAILABLE) return { song: builtinExercise(result, song), source: 'builtin' }
  const { hand, position } = positionFor(song)
  const allowedNames = [...position].sort((a, b) => a - b).map(asciiNoteName)
  try {
    const answer = await chatCompletion({
      provider: config.provider,
      model: config.model,
      temperature: 0.6,
      maxTokens: 400,
      messages: [
        {
          role: 'system',
          content:
            'You write very short piano practice exercises for beginners. Reply with ONLY JSON in this shape: ' +
            '{"title": "short name", "notes": [{"note": "E4", "beats": 1}, ...]}. ' +
            `Use only these notes: ${allowedNames.join(', ')}. Beats must be 1, 2 or 4. ` +
            'Write 10 to 16 notes that add up to whole bars of 4 beats, moving mostly by step, and focus on the problems described.',
        },
        {
          role: 'user',
          content: `${hand === 'R' ? 'Right' : 'Left'} hand, five-finger position ${allowedNames.join(' ')}.\n${describeResult(result)}`,
        },
      ],
    })
    const parsed = parseExercise(answer, new Set(position))
    if (!parsed) throw new Error('the model reply was not a usable exercise')
    const items = fitBars(parsed.items)
    return {
      song: toSong(parsed.title || 'Coach exercise', hand, position, items, Math.max(60, Math.round(song.bpm * 0.85))),
      source: 'ai',
    }
  } catch (error) {
    return {
      song: builtinExercise(result, song),
      source: 'builtin',
      note: `${PROVIDERS[config.provider].label} unavailable (${describeAiError(error)}). Here is a built-in exercise.`,
    }
  }
}

function parseExercise(raw: string, allowed: Set<number>): { title: string; items: Array<{ midi: number; beats: number }> } | null {
  const text = stripReasoning(raw).replace(/```(?:json)?/gi, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let data: unknown
  try {
    data = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  if (!data || typeof data !== 'object') return null
  const obj = data as { title?: unknown; notes?: unknown }
  if (!Array.isArray(obj.notes)) return null
  const items: Array<{ midi: number; beats: number }> = []
  for (const entry of obj.notes.slice(0, 24)) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as { note?: unknown; beats?: unknown }
    const midi = typeof e.note === 'string' ? parseNote(e.note) : null
    const beats = Number(e.beats)
    if (midi === null || !allowed.has(midi)) continue
    items.push({ midi, beats: beats === 2 || beats === 4 ? beats : 1 })
  }
  if (items.length < 6) return null
  return { title: typeof obj.title === 'string' ? obj.title.slice(0, 40) : 'Coach exercise', items }
}
