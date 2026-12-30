import { useSyncExternalStore } from 'react'

/** Help stays open while people go from page to page, so its state lives outside of the pages. */
interface HelpState {
  open: boolean
  /** Chosen by hand; null: whatever fits the page. */
  chapter: string | null
  anchor: string
}
let state: HelpState = { open: false, chapter: null, anchor: '' }
const listeners = new Set<() => void>()
function set(change: Partial<HelpState>) {
  state = { ...state, ...change }
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener))

export const useHelp = (): HelpState => useSyncExternalStore(subscribe, () => state)
export const openHelp = (chapter: string | null = null, anchor = '') => set({ open: true, chapter, anchor })
export const closeHelp = () => set({ open: false })
export const toggleHelp = () => (state.open ? closeHelp() : openHelp())
