import { useCallback, useEffect, useState } from 'react'
import { queryClient } from '../api.ts'
import type { Me } from '../context.tsx'
import { toast } from '../kit/toast.tsx'

/** A receipt that waits on this device for a connection. */
export interface Receipt {
  id: number
  /** Whose it is: nobody else sees it here, and it goes out only while this person is signed in. */
  userId: number
  clientId: number
  clientName: string
  name: string
  type: string
  size: number
  at: string
  fields: Record<string, string>
  /** Why the server did not take it. */
  refused?: string
}
export interface Place {
  id: number
  name: string
}
/** What a start without connection may know: who was signed in here last, and where they may hand in receipts. */
interface Person {
  id: number
  clients: Place[]
}

const done = <T,>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})
/** The service worker (public/sw.js) opens the same database; both create it. */
async function store<T>(name: 'receipts' | 'person', mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const request = indexedDB.open('openkanzlei', 1)
  request.onupgradeneeded = () => {
    request.result.createObjectStore('receipts', { keyPath: 'id', autoIncrement: true })
    request.result.createObjectStore('person')
  }
  const db = await done(request)
  try {
    const tx = db.transaction(name, mode)
    const finished = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    const [result] = await Promise.all([run(tx.objectStore(name)), finished])
    return result
  } finally {
    db.close()
  }
}

const channel = 'BroadcastChannel' in window ? new BroadcastChannel('receipts') : null
const worker = async () => (await navigator.serviceWorker?.getRegistration())?.active ?? null

export const remembered = () => store('person', 'readonly', (s) => done<Person | undefined>(s.get('me')))
/** Another person replaces the one before. */
const remember = (id: number, client?: Place) =>
  store('person', 'readwrite', async (s) => {
    const before = await done<Person | undefined>(s.get('me'))
    const clients = before?.id === id ? before.clients.filter((c) => c.id !== client?.id) : []
    await done(s.put({ id, clients: client ? [...clients, client] : clients } satisfies Person, 'me'))
  })
export const forget = () => store('person', 'readwrite', (s) => done(s.delete('me'))).catch(() => {})

export function receiptsOf(userId: number): Promise<Receipt[]> {
  return store('receipts', 'readonly', (s) => new Promise((resolve, reject) => {
    const list: Receipt[] = []
    const request = s.openCursor()
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return resolve(list)
      const { bytes: _, ...receipt } = cursor.value as Receipt & { bytes: ArrayBuffer }
      if (receipt.userId === userId) list.push(receipt)
      cursor.continue()
    }
  }))
}
export async function removeReceipt(id: number): Promise<void> {
  await store('receipts', 'readwrite', (s) => done(s.delete(id)))
  channel?.postMessage({ sent: 0 })
}

/** Asks the worker to send what waits. */
export const sendReceipts = async () => (await worker())?.postMessage('send')

/** Keeps files on this device until there is a connection. False when this browser cannot. */
export async function keepReceipts(userId: number, client: Place, files: File[], fields: Record<string, string>): Promise<boolean> {
  if (!(await worker()) || !channel) return false
  // The bytes, not the file: a phone may clear away the photo behind it.
  const rows = await Promise.all(files.map(async (f) => ({ userId, clientId: client.id, clientName: client.name, name: f.name, type: f.type, size: f.size, at: new Date().toISOString(), fields, bytes: await f.arrayBuffer() })))
  try {
    await store('receipts', 'readwrite', (s) => Promise.all(rows.map((row) => done(s.add(row)))))
  } catch {
    return false
  }
  channel.postMessage({ sent: 0 })
  toast(rows.length === 1 ? 'Der Beleg wartet auf diesem Gerät und wird hochgeladen, sobald der Server erreichbar ist.' : `${rows.length} Belege warten auf diesem Gerät und werden hochgeladen, sobald der Server erreichbar ist.`)
  void navigator.storage?.persist?.()
  const registration = (await navigator.serviceWorker.ready) as ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } }
  await registration.sync?.register('receipts').catch(() => {})
  return true
}

export function useReceipts(userId: number | undefined): Receipt[] {
  const [list, setList] = useState<Receipt[]>([])
  const load = useCallback(() => void (userId === undefined ? setList([]) : receiptsOf(userId).then(setList, () => setList([]))), [userId])
  useEffect(() => {
    load()
    if (!channel) return
    const listen = new BroadcastChannel('receipts')
    listen.onmessage = load
    return () => listen.close()
  }, [load])
  return list
}

/** While somebody is signed in: remembers who, and sends what waits, at the start, when the connection is back and once a minute. */
export function useSending(me: Me): void {
  useEffect(() => {
    if (!channel) return
    void remember(me.id).then(sendReceipts, () => {})
    const again = () => void sendReceipts()
    const timer = setInterval(again, 60_000)
    addEventListener('online', again)
    const listen = new BroadcastChannel('receipts')
    listen.onmessage = (e: MessageEvent<{ sent: number }>) => {
      if (!e.data.sent) return
      void queryClient.invalidateQueries()
      if (document.visibilityState === 'visible') toast('Ein wartender Beleg ist hochgeladen.')
    }
    return () => (clearInterval(timer), removeEventListener('online', again), listen.close())
  }, [me.id])
}

/** Where this person may hand in receipts, for a start without connection. Only for people outside: the firm's list of clients stays on the server. */
export function useRememberedClient(me: Me, client: (Place & { access: { belege: string } }) | undefined): void {
  const place = me.kind === 'client' && client && ['write', 'commit'].includes(client.access.belege) ? client : undefined
  useEffect(() => {
    if (place) void remember(me.id, { id: place.id, name: place.name }).catch(() => {})
  }, [me.id, place?.id, place?.name])
}
