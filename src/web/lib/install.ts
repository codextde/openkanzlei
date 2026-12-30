import { useSyncExternalStore } from 'react'

interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>
}
let offer: InstallPrompt | null = null
const listeners = new Set<() => void>()
const set = (value: InstallPrompt | null) => {
  offer = value
  listeners.forEach((l) => l())
}
// The browser says it once, before any page is on the screen.
addEventListener('beforeinstallprompt', (e) => (e.preventDefault(), set(e as InstallPrompt)))
addEventListener('appinstalled', () => set(null))

const installed = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
/** Also iPads, which call themselves a Mac. */
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)

export type InstallWay = 'installed' | 'button' | 'byHand' | 'none'
export function useInstall(): { way: InstallWay; install: () => void } {
  const now = useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => offer)
  return {
    way: installed() ? 'installed' : now ? 'button' : apple ? 'byHand' : 'none',
    install: () => void now?.prompt().then(() => set(null)),
  }
}
