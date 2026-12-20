/**
 * One input bus for every way of playing a note:
 *  - MIDI from the piano (Web MIDI: USB or Bluetooth MIDI paired in macOS Audio MIDI Setup)
 *  - the computer keyboard (A W S E D F T G Y H U J K …), handy for testing without the piano
 *  - clicks/taps on the on-screen keyboard
 *  - "remote": DEV ONLY. The piano connected to another device (e.g. a Mac running
 *    `npm run dev`), relayed through the dev server to this one (the headset). See
 *    pianoRelay() in vite.config.ts. Production builds read the piano directly over Web MIDI
 *    (USB-C on the Quest), so the relay is compiled out.
 */

/** True only under `npm run dev`: the dev-server piano relay exists only there. */
export const RELAY_AVAILABLE = import.meta.env.DEV

export type InputSource = 'midi' | 'computer' | 'screen' | 'remote'

export interface NoteEvent {
  type: 'on' | 'off'
  midi: number
  velocity: number
  source: InputSource
  /** performance.now() timestamp. */
  time: number
}

export interface MidiDeviceInfo {
  id: string
  name: string
  manufacturer: string
}

export type MidiStatus = 'unsupported' | 'idle' | 'requesting' | 'denied' | 'ready'

export interface InputState {
  status: MidiStatus
  devices: MidiDeviceInfo[]
  /** null = listen to all devices */
  selectedId: string | null
  error: string | null
  /** Bottom note of the computer-keyboard mapping ("A" key). */
  computerBase: number
  /** Number of KeyQuest pages connected to the dev server (this one included). */
  peers: number
  /** True once a note relayed from another device has arrived. */
  remoteSeen: boolean
  /** Send this device's MIDI notes to the other connected pages. */
  shareMidi: boolean
}

type NoteListener = (event: NoteEvent) => void
type StateListener = (state: InputState) => void

const noteListeners = new Set<NoteListener>()
const stateListeners = new Set<StateListener>()

/** Keys currently held, from any source (read by the canvases every frame). */
export const heldNotes = new Map<number, { velocity: number; source: InputSource; since: number }>()

let state: InputState = {
  status: typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator ? 'idle' : 'unsupported',
  devices: [],
  selectedId: null,
  error: null,
  computerBase: 60,
  peers: 0,
  remoteSeen: false,
  shareMidi: true,
}

let access: MIDIAccess | null = null

function setState(patch: Partial<InputState>): void {
  state = { ...state, ...patch }
  stateListeners.forEach((fn) => fn(state))
}

export function getInputState(): InputState {
  return state
}

export function subscribeInputState(fn: StateListener): () => void {
  stateListeners.add(fn)
  return () => {
    stateListeners.delete(fn)
  }
}

export function onNote(fn: NoteListener): () => void {
  noteListeners.add(fn)
  return () => {
    noteListeners.delete(fn)
  }
}

/** Sends a note event to every listener and keeps `heldNotes` in sync. */
export function emitNote(event: NoteEvent): void {
  if (event.type === 'on') {
    heldNotes.set(event.midi, { velocity: event.velocity, source: event.source, since: event.time })
  } else {
    if (!heldNotes.has(event.midi)) return
    heldNotes.delete(event.midi)
  }
  noteListeners.forEach((fn) => fn(event))
}

/* ------------------------------------------------------------------ */
/* Web MIDI                                                           */
/* ------------------------------------------------------------------ */

const PREFERRED = /roland|nuvola|piano|fp-|rd-|go:?piano/i

function refreshDevices(): void {
  if (!access) return
  const devices: MidiDeviceInfo[] = []
  access.inputs.forEach((input) => {
    devices.push({ id: input.id, name: input.name ?? 'MIDI input', manufacturer: input.manufacturer ?? '' })
  })
  let selectedId = state.selectedId
  if (selectedId && !devices.some((d) => d.id === selectedId)) selectedId = null
  setState({ devices, selectedId })
  attachHandlers()
}

function handleMessage(this: MIDIInput, message: MIDIMessageEvent): void {
  if (state.selectedId && this.id !== state.selectedId) return
  const data = message.data
  if (!data || data.length < 3) return
  const command = data[0] & 0xf0
  const midi = data[1]
  const velocity = data[2]
  const time = message.timeStamp || performance.now()
  if (command === 0x90 && velocity > 0) {
    emitNote({ type: 'on', midi, velocity, source: 'midi', time })
    relay('on', midi, velocity)
  } else if (command === 0x80 || (command === 0x90 && velocity === 0)) {
    emitNote({ type: 'off', midi, velocity: 0, source: 'midi', time })
    relay('off', midi, 0)
  }
}

/* ------------------------------------------------------------------ */
/* Relay between devices (dev server websocket)                       */
/* ------------------------------------------------------------------ */

interface RelayedNote {
  type: 'on' | 'off'
  midi: number
  velocity: number
}

function relay(type: 'on' | 'off', midi: number, velocity: number): void {
  if (!RELAY_AVAILABLE || !state.shareMidi || !import.meta.hot) return
  import.meta.hot.send('keyquest:midi', { type, midi, velocity } satisfies RelayedNote)
}

export function setShareMidi(enabled: boolean): void {
  if (state.shareMidi !== enabled) setState({ shareMidi: enabled })
}

let relayInstalled = false

/** Listens for notes relayed from other devices and for the connected-page count. */
export function installRelay(): void {
  if (!RELAY_AVAILABLE || relayInstalled || !import.meta.hot) return
  relayInstalled = true
  const hot = import.meta.hot
  hot.on('keyquest:midi', (data: RelayedNote) => {
    if (!data || typeof data.midi !== 'number') return
    if (!state.remoteSeen) setState({ remoteSeen: true })
    // Use this device's clock: the sender's timestamps are on a different clock.
    emitNote({ type: data.type, midi: data.midi, velocity: data.velocity, source: 'remote', time: performance.now() })
  })
  hot.on('keyquest:peers', (data: { count: number }) => {
    if (typeof data?.count === 'number') setState({ peers: data.count })
  })
  hot.send('keyquest:hello', {})
}

function attachHandlers(): void {
  if (!access) return
  access.inputs.forEach((input) => {
    input.onmidimessage = handleMessage
  })
}

/** Asks the browser for MIDI access (Chrome shows a one-time permission prompt). */
export async function connectMidi(preferredId?: string | null): Promise<void> {
  if (state.status === 'unsupported') return
  if (access) {
    if (preferredId !== undefined) selectMidiDevice(preferredId)
    return
  }
  setState({ status: 'requesting', error: null })
  try {
    access = await navigator.requestMIDIAccess({ sysex: false })
    access.onstatechange = () => refreshDevices()
    refreshDevices()
    const devices = state.devices
    const keep = preferredId && devices.some((d) => d.id === preferredId) ? preferredId : null
    const auto = devices.find((d) => PREFERRED.test(`${d.name} ${d.manufacturer}`))
    setState({ status: 'ready', selectedId: keep ?? auto?.id ?? null })
  } catch (error) {
    access = null
    setState({
      status: 'denied',
      error: error instanceof Error ? error.message : 'MIDI access was blocked.',
    })
  }
}

export function selectMidiDevice(id: string | null): void {
  setState({ selectedId: id })
}

export function selectedDeviceName(): string | null {
  if (state.status !== 'ready') return state.remoteSeen ? 'Piano via Mac' : null
  if (state.selectedId) return state.devices.find((d) => d.id === state.selectedId)?.name ?? null
  if (state.devices.length === 1) return state.devices[0].name
  if (state.devices.length > 1) return 'All MIDI inputs'
  return state.remoteSeen ? 'Piano via Mac' : null
}

/* ------------------------------------------------------------------ */
/* Computer keyboard                                                  */
/* ------------------------------------------------------------------ */

/** Semitone offsets from the base note, laid out like a piano on the home row. */
export const COMPUTER_KEYMAP: Record<string, number> = {
  KeyA: 0,
  KeyW: 1,
  KeyS: 2,
  KeyE: 3,
  KeyD: 4,
  KeyF: 5,
  KeyT: 6,
  KeyG: 7,
  KeyY: 8,
  KeyH: 9,
  KeyU: 10,
  KeyJ: 11,
  KeyK: 12,
  KeyO: 13,
  KeyL: 14,
  KeyP: 15,
  Semicolon: 16,
  Quote: 17,
}

const computerHeld = new Map<string, number>()

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return
  if (event.code === 'KeyZ' || event.code === 'KeyX') {
    if (event.repeat) return
    const shift = event.code === 'KeyZ' ? -12 : 12
    const next = Math.min(84, Math.max(36, state.computerBase + shift))
    releaseComputerKeys()
    setState({ computerBase: next })
    event.preventDefault()
    return
  }
  const offset = COMPUTER_KEYMAP[event.code]
  if (offset === undefined) return
  event.preventDefault()
  if (event.repeat || computerHeld.has(event.code)) return
  const midi = state.computerBase + offset
  computerHeld.set(event.code, midi)
  emitNote({ type: 'on', midi, velocity: 90, source: 'computer', time: performance.now() })
}

function onKeyUp(event: KeyboardEvent): void {
  const midi = computerHeld.get(event.code)
  if (midi === undefined) return
  computerHeld.delete(event.code)
  emitNote({ type: 'off', midi, velocity: 0, source: 'computer', time: performance.now() })
}

function releaseComputerKeys(): void {
  computerHeld.forEach((midi) => emitNote({ type: 'off', midi, velocity: 0, source: 'computer', time: performance.now() }))
  computerHeld.clear()
}

export function setComputerBase(midi: number): void {
  releaseComputerKeys()
  setState({ computerBase: Math.min(84, Math.max(36, midi)) })
}

let computerInstalled = false

export function installComputerKeyboard(): void {
  if (computerInstalled || typeof window === 'undefined') return
  computerInstalled = true
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', releaseComputerKeys)
}
