/**
 * Reads Standard MIDI Files (.mid): just the parts KeyQuest needs (notes, tempo, time and key
 * signature, track names, instruments). Times are in beats (quarter notes).
 */

export interface MidiNote {
  midi: number
  start: number
  dur: number
}

/** One instrument line: the notes of one channel in one track. */
export interface MidiPart {
  id: string
  name: string
  /** General MIDI instrument, 0-127 (0-7 are pianos). */
  program: number
  drums: boolean
  notes: MidiNote[]
}

export interface MidiFile {
  parts: MidiPart[]
  tempos: Array<{ beat: number; bpm: number }>
  timeSignatures: Array<{ beat: number; num: number; den: number }>
  /** Sharps (positive) or flats (negative) of the first key signature, if the file has one. */
  keySharps: number | null
}

/** A problem worth showing to the player as is. */
export class MidiFileError extends Error {}

const DRUM_CHANNEL = 9
const FAMILIES = [
  'Piano', 'Bells', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass',
  'Reed', 'Pipe', 'Synth lead', 'Synth pad', 'Effects', 'World', 'Percussion', 'Sound effects',
]

class Reader {
  private readonly view: DataView
  pos: number
  readonly end: number
  constructor(view: DataView, pos: number, end: number) {
    this.view = view
    this.pos = pos
    this.end = end
  }

  get more(): boolean {
    return this.pos < this.end
  }

  u8(): number {
    if (this.pos >= this.end) throw new RangeError('past the end')
    return this.view.getUint8(this.pos++)
  }

  /** Variable-length number (up to 4 bytes). */
  vlq(): number {
    let value = 0
    for (let i = 0; i < 4; i++) {
      const b = this.u8()
      value = (value << 7) | (b & 0x7f)
      if (!(b & 0x80)) return value
    }
    throw new RangeError('bad number')
  }

  bytes(length: number): Uint8Array {
    if (this.pos + length > this.end) throw new RangeError('past the end')
    const out = new Uint8Array(this.view.buffer, this.view.byteOffset + this.pos, length)
    this.pos += length
    return out
  }
}

function tag(view: DataView, pos: number): string {
  return pos + 4 <= view.byteLength ? String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(pos + i))) : ''
}

function decodeText(bytes: Uint8Array): string {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes)
  }
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 80)
}

export function parseMidiFile(data: ArrayBuffer): MidiFile {
  const view = new DataView(data)
  // Some .mid files are wrapped in a RIFF container; the MIDI data starts a little further in.
  let pos = 0
  if (tag(view, 0) === 'RIFF' && tag(view, 8) === 'RMID') pos = 20
  if (tag(view, pos) !== 'MThd' || pos + 14 > view.byteLength) throw new MidiFileError('That isn’t a MIDI file. Choose a file ending in .mid or .midi.')
  const headerLength = view.getUint32(pos + 4)
  const division = view.getUint16(pos + 12)
  if (division & 0x8000 || division === 0) throw new MidiFileError('This file is timed in video frames rather than beats, so it can’t be turned into bars.')
  pos += 8 + headerLength

  const parts: MidiPart[] = []
  const channelOf = new Map<MidiPart, number>()
  const programs = new Map<string, number>()
  const channelPrograms = new Map<number, number>()
  const file: MidiFile = { parts, tempos: [], timeSignatures: [], keySharps: null }

  for (let track = 0; pos + 8 <= view.byteLength; ) {
    const isTrack = tag(view, pos) === 'MTrk'
    const length = view.getUint32(pos + 4)
    const start = pos + 8
    const end = Math.min(view.byteLength, start + length)
    pos = start + length
    if (!isTrack) continue
    readTrack(new Reader(view, start, end), track++)
  }

  function readTrack(r: Reader, track: number): void {
    let tick = 0
    let status = 0
    let name = ''
    const mine = new Map<number, MidiPart>()
    /** Notes being held: channel * 128 + key -> start ticks, oldest first. */
    const open = new Map<number, number[]>()

    const close = (channel: number, midi: number) => {
      const from = open.get(channel * 128 + midi)?.shift()
      if (from === undefined || tick <= from) return
      let part = mine.get(channel)
      if (!part) {
        part = { id: `${track}:${channel}`, name: '', program: 0, drums: channel === DRUM_CHANNEL, notes: [] }
        mine.set(channel, part)
        channelOf.set(part, channel)
      }
      part.notes.push({ midi, start: from / division, dur: (tick - from) / division })
    }

    try {
      while (r.more) {
        tick += r.vlq()
        let byte = r.u8()
        if (byte < 0x80) {
          // Running status: the previous message type repeats and this byte is its first value.
          if (status < 0x80) throw new RangeError('data without a message')
          r.pos -= 1
          byte = status
        }
        if (byte === 0xff) {
          const type = r.u8()
          const body = r.bytes(r.vlq())
          if (type === 0x2f) break
          if (type === 0x03 && !name) name = decodeText(body)
          else if (type === 0x51 && body.length === 3) {
            const micros = (body[0] << 16) | (body[1] << 8) | body[2]
            if (micros > 0) file.tempos.push({ beat: tick / division, bpm: 60_000_000 / micros })
          } else if (type === 0x58 && body.length >= 2 && body[0] > 0 && body[1] <= 6) {
            file.timeSignatures.push({ beat: tick / division, num: body[0], den: 2 ** body[1] })
          } else if (type === 0x59 && body.length >= 1 && file.keySharps === null) {
            const sharps = (body[0] << 24) >> 24
            if (Math.abs(sharps) <= 7) file.keySharps = sharps
          }
          continue
        }
        if (byte === 0xf0 || byte === 0xf7) {
          r.bytes(r.vlq())
          status = 0
          continue
        }
        if (byte >= 0xf0) throw new RangeError('unexpected message')
        status = byte
        const channel = byte & 0x0f
        const kind = byte & 0xf0
        const a = r.u8()
        const b = kind === 0xc0 || kind === 0xd0 ? 0 : r.u8()
        if (kind === 0x90 && b > 0) {
          const key = channel * 128 + a
          const starts = open.get(key)
          if (starts) starts.push(tick)
          else open.set(key, [tick])
        } else if (kind === 0x80 || kind === 0x90) {
          close(channel, a)
        } else if (kind === 0xc0) {
          if (!programs.has(`${track}:${channel}`)) programs.set(`${track}:${channel}`, a)
          if (!channelPrograms.has(channel)) channelPrograms.set(channel, a)
        }
      }
    } catch (error) {
      // A damaged or cut-off track: keep what was read up to that point.
      if (!(error instanceof RangeError)) throw error
    }
    for (const [key, starts] of open) while (starts.length) {
      const before = starts.length
      close(Math.floor(key / 128), key % 128)
      if (starts.length === before) break
    }
    for (const part of mine.values()) {
      part.name = name
      part.notes.sort((x, y) => x.start - y.start || x.midi - y.midi)
      parts.push(part)
    }
  }

  for (const part of parts) {
    const channel = channelOf.get(part)!
    part.program = programs.get(part.id) ?? channelPrograms.get(channel) ?? 0
    if (!part.name) part.name = part.drums ? 'Drums' : FAMILIES[part.program >> 3]
  }
  if (!parts.some((p) => !p.drums)) throw new MidiFileError('There are no notes to play in this file.')
  file.tempos.sort((a, b) => a.beat - b.beat)
  file.timeSignatures.sort((a, b) => a.beat - b.beat)
  return file
}
