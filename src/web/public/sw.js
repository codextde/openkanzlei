// The app shell for a start without connection, receipts that wait for one, and notices.
// Answers of the API are never stored here.

/** Must open without connection; other parts of the app are kept once they were used. */
const wanted = ['index.html', 'shell/Offline.tsx', 'pages/home/ClientHome.tsx', 'pages/documents/Belege.tsx']
const isHtml = (response) => (response.headers.get('content-type') ?? '').startsWith('text/html')

/** Keeps index.html and what belongs to it, and drops the files of older versions. */
async function keepShell(html, headers) {
  const cache = await caches.open('shell')
  const parts = await (await fetch('/assets.json', { cache: 'no-cache' })).json()
  const filesOf = (part) => [part.file, ...(part.css ?? []), ...(part.assets ?? [])].map((file) => `/${file}`)
  const seen = new Set()
  const collect = (key) => {
    if (!parts[key] || seen.has(key)) return
    seen.add(key)
    parts[key].imports?.forEach(collect)
  }
  wanted.forEach(collect)
  const needed = [...new Set([...seen].flatMap((key) => filesOf(parts[key])))]
  const there = new Set((await cache.keys()).map((request) => new URL(request.url).pathname))
  await cache.addAll([...needed.filter((file) => file.startsWith('/assets/') && !there.has(file)), '/icon.svg'])
  await cache.put('/index.html', new Response(html, { headers }))
  const current = new Set(Object.values(parts).flatMap(filesOf))
  for (const file of there) if (file.startsWith('/assets/') && !current.has(file)) await cache.delete(file)
}

addEventListener('install', (event) => {
  skipWaiting()
  event.waitUntil(fetch('/', { cache: 'no-cache' }).then(async (response) => keepShell(await response.text(), response.headers)))
})
addEventListener('activate', (event) => event.waitUntil(clients.claim()))

/** From the server when it answers soon, otherwise the kept one. */
async function page(event) {
  const kept = await caches.match('/index.html')
  try {
    const slow = new Promise((_, fail) => kept && setTimeout(() => fail(new Error('slow')), 6000))
    const response = await Promise.race([fetch(event.request), slow])
    if (response.status >= 500 && kept) return kept
    if (response.ok && isHtml(response)) {
      const html = await response.clone().text()
      if (!kept || html !== (await kept.text())) event.waitUntil(keepShell(html, response.headers).catch(() => {}))
    }
    return response
  } catch {
    return kept ?? Response.error()
  }
}

/** The name of these files carries a hash, so a kept one is always right. */
async function asset(request) {
  const kept = await caches.match(request)
  if (kept) return kept
  const response = await fetch(request)
  // A file of an older version is gone from the server, which then answers with index.html.
  if (response.ok && !isHtml(response)) {
    const copy = response.clone()
    void caches.open('shell').then((cache) => cache.put(request, copy))
  }
  return response
}

addEventListener('fetch', (event) => {
  const { method, url, mode } = event.request
  const { origin, pathname } = new URL(url)
  if (method !== 'GET' || origin !== location.origin || pathname.startsWith('/api/')) return
  if (mode === 'navigate') event.respondWith(page(event))
  else if (pathname.startsWith('/assets/')) event.respondWith(asset(event.request))
  else if (pathname === '/icon.svg') event.respondWith(fetch(event.request).catch(() => caches.match('/icon.svg')))
})

// Receipts. The page puts them into the database of lib/offline.ts; only this worker sends them, one after the other.

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})
async function database() {
  const request = indexedDB.open('openkanzlei', 1)
  request.onupgradeneeded = () => {
    request.result.createObjectStore('receipts', { keyPath: 'id', autoIncrement: true })
    request.result.createObjectStore('person')
  }
  return done(request)
}
/** The next receipt of the person who is signed in; those of others stay where they are. */
function next(db, tried) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['person', 'receipts'])
    tx.onerror = () => reject(tx.error)
    tx.objectStore('person').get('me').onsuccess = (person) => {
      const me = person.target.result
      if (!me) return resolve(null)
      tx.objectStore('receipts').openCursor().onsuccess = (event) => {
        const cursor = event.target.result
        if (!cursor || (cursor.value.userId === me.id && !cursor.value.refused && !tried.has(cursor.value.id))) resolve(cursor?.value ?? null)
        else cursor.continue()
      }
    }
  })
}
/** Notes why the server does not want it, unless the person deleted it meanwhile. */
async function refuse(db, id, refused) {
  const store = db.transaction('receipts', 'readwrite').objectStore('receipts')
  const receipt = await done(store.get(id))
  if (receipt) await done(store.put({ ...receipt, refused }))
}

async function sendAll() {
  const db = await database()
  const channel = new BroadcastChannel('receipts')
  const tried = new Set()
  try {
    for (let r = await next(db, tried); r; r = await next(db, tried)) {
      const form = new FormData()
      form.append('file', new File([r.bytes], r.name, { type: r.type }))
      for (const [key, value] of Object.entries(r.fields)) form.append(key, value)
      // The server refuses the file when somebody else is signed in by now.
      const response = await fetch(`/api/documents/${r.clientId}/upload`, { method: 'POST', body: form, headers: { 'x-openkanzlei-user': String(r.userId) } })
      const answer = await response.json().catch(() => null)
      if (response.ok && answer) {
        const reason = answer.refused[0]?.reason
        // Should the answer have got lost before, the server knew the file by its hash and did not store it twice.
        if (reason) await refuse(db, r.id, reason)
        else await done(db.transaction('receipts', 'readwrite').objectStore('receipts').delete(r.id))
        channel.postMessage({ sent: reason ? 0 : 1 })
      } else if ([400, 403, 404, 413, 415].includes(response.status)) {
        await refuse(db, r.id, answer?.error ?? 'Der Server hat die Datei nicht angenommen.')
        channel.postMessage({ sent: 0 })
      } else if (response.status >= 500) tried.add(r.id)
      else throw new Error(`Antwort ${response.status}`)
    }
  } finally {
    channel.close()
    db.close()
  }
  if (tried.size) throw new Error('Der Server hat nicht alles angenommen.')
}
let sending = null
const send = () => (sending ??= sendAll().finally(() => (sending = null)))

addEventListener('sync', (event) => event.tag === 'receipts' && event.waitUntil(send()))
addEventListener('message', (event) => event.data === 'send' && event.waitUntil(send().catch(() => {})))

addEventListener('push', (event) => {
  const { title, href } = event.data?.json() ?? { title: 'Neue Mitteilung', href: '/ich/mitteilungen' }
  event.waitUntil(registration.showNotification(title, { lang: 'de', icon: '/icon-192.png', badge: '/badge-96.png', data: href }))
})
addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(event.notification.data, location.origin)
  if (target.origin !== location.origin) return
  event.waitUntil((async () => {
    const [open] = await clients.matchAll({ type: 'window' })
    if (!open) return clients.openWindow(target.href)
    open.postMessage({ open: target.pathname + target.search })
    return open.focus()
  })())
})
