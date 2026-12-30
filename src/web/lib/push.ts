import { useEffect } from 'react'
import { navigate } from 'wouter/use-browser-location'
import { api, ApiError } from '../api.ts'

/** The browser can show notices; on an iPhone only once the app is on the home screen. */
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const wish = (userId: number) => `push:${userId}`

async function subscription(key: string): Promise<PushSubscription> {
  const registration = await navigator.serviceWorker.getRegistration()
  if (!registration?.active) throw new Error('Die Seite ist noch nicht ganz geladen. Bitte gleich noch einmal versuchen.')
  const current = await registration.pushManager.getSubscription()
  const boundTo = current?.options.applicationServerKey
  if (current && boundTo && btoa(String.fromCharCode(...new Uint8Array(boundTo))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === key) return current
  await current?.unsubscribe()
  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
}

async function connect(): Promise<void> {
  const { key } = await api.system.push.call()
  const save = (s: PushSubscription) => {
    const { endpoint, keys } = s.toJSON()
    return api.system.savePush.call({ endpoint: endpoint!, p256dh: keys!.p256dh!, auth: keys!.auth! })
  }
  const first = await subscription(key)
  try {
    await save(first)
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 409) throw error
    // The address still belongs to the person before. A new one ends theirs on this browser.
    await first.unsubscribe()
    await save(await subscription(key))
  }
}

export async function turnPushOn(userId: number): Promise<void> {
  // Asked first: iPhones accept the question only directly after the tap.
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Der Browser erlaubt keine Mitteilungen. Bitte in seinen Einstellungen für diese Seite freigeben.')
  await connect()
  localStorage.setItem(wish(userId), '1')
}
export async function turnPushOff(userId: number): Promise<void> {
  localStorage.removeItem(wish(userId))
  await api.system.removePush.call()
  await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe()
}

/** A session that ended took the notices with it. Whoever wanted them on this device gets them back after signing in. */
export function usePush(userId: number): void {
  useEffect(() => {
    if (pushSupported() && Notification.permission === 'granted' && localStorage.getItem(wish(userId))) void connect().catch(() => {})
  }, [userId])
}

/** Installs the worker for notices and offline use; it opens what was tapped in the page that is already there. */
export function startWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  navigator.serviceWorker.register('/sw.js').catch((error: unknown) => console.warn('Service worker', error))
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent<{ open?: string }>) => e.data.open && navigate(e.data.open))
}
