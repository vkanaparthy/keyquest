import { useEffect, useRef, useSyncExternalStore } from 'react'
import { getInputState, onNote, subscribeInputState, type InputState, type NoteEvent } from './services/input'

export function useInputState(): InputState {
  return useSyncExternalStore(subscribeInputState, getInputState, getInputState)
}

/** Calls `handler` for every note on/off from any source. The latest handler is always used. */
export function useNoteEvents(handler: (event: NoteEvent) => void): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => onNote((event) => ref.current(event)), [])
}
