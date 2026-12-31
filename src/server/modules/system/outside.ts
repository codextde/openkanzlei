import { lookup } from 'node:dns/promises'
import { BlockList, connect as connectPlain, isIP, type Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { connect } from 'node:tls'
import { everything, mayFetch, readRobots, type Robots } from '../../../core/legal/library/robots.ts'
import { AppError } from '../../module.ts'

/** Everything that is not a public address: own network, this machine, cloud metadata, documentation, multicast. */
const closed = new BlockList()
for (const net of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']) {
  const [address, bits] = net.split('/') as [string, string]
  closed.addSubnet(address, Number(bits), 'ipv4')
}
const global6 = new BlockList()
global6.addSubnet('2000::', 3, 'ipv6')
const closed6 = new BlockList()
for (const net of ['2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20']) {
  const [address, bits] = net.split('/') as [string, string]
  closed6.addSubnet(address, Number(bits), 'ipv6')
}

export function isPublicAddress(ip: string): boolean {
  const version = isIP(ip)
  if (version === 4) return !closed.check(ip, 'ipv4')
  return version === 6 && global6.check(ip, 'ipv6') && !closed6.check(ip, 'ipv6')
}

/** `plain`: http as well, for files that carry their own signature. */
export function checkTarget(url: string, plain = false): URL {
  const target = URL.canParse(url) ? new URL(url) : null
  if (!target || (target.protocol !== 'https:' && !(plain && target.protocol === 'http:'))) throw new AppError('Die Adresse muss mit https:// beginnen.', 'url')
  if (target.username || target.password) throw new AppError('Bitte keine Zugangsdaten in die Adresse schreiben.', 'url')
  const host = target.hostname.replace(/^\[|\]$/g, '')
  if ((isIP(host) && !isPublicAddress(host)) || /(^|\.)(localhost|local|internal|lan|home\.arpa)$/i.test(host)) throw new AppError('Diese Adresse liegt im eigenen Netz. Erlaubt sind nur öffentliche Server.', 'url')
  return target
}

/** The public address of a host. All of its addresses must be public, and the caller connects to exactly the one returned. */
export async function publicAddress(host: string, resolve: (host: string) => Promise<{ address: string }[]> = (h) => lookup(h, { all: true })): Promise<string> {
  const name = host.replace(/^\[|\]$/g, '')
  const all = isIP(name) ? [name] : (await resolve(name)).map((a) => a.address)
  if (all.length === 0) throw new Error('Der Server wurde nicht gefunden.')
  if (!all.every(isPublicAddress)) throw new Error('Diese Adresse liegt im eigenen Netz. Erlaubt sind nur öffentliche Server.')
  return all[0]!
}

/** This machine, and what only the same cable reaches, such as the service that hands out the keys of a cloud server. */
const here = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16]] as const) here.addSubnet(net, bits, 'ipv4')
const here6 = new BlockList()
for (const [net, bits] of [['::', 96], ['::ffff:0:0', 96], ['fe80::', 10]] as const) here6.addSubnet(net, bits, 'ipv6')
/** The address of a mail server. It may stand in the own network, because firms run their own, but never on this machine. */
export async function mailServer(host: string, resolve: (host: string) => Promise<{ address: string }[]> = (h) => lookup(h, { all: true })): Promise<string> {
  // IPv4 first: not every machine gets out over IPv6.
  const all = (isIP(host) ? [host] : (await resolve(host)).map((a) => a.address)).sort((a, b) => isIP(a) - isIP(b))
  const own = Object.values(networkInterfaces()).flatMap((list) => (list ?? []).map((n) => n.address))
  if (all.some((ip) => own.includes(ip) || (isIP(ip) === 4 ? here.check(ip, 'ipv4') : here6.check(ip, 'ipv6')))) throw new AppError('Dieser Server läuft auf diesem Rechner. Möglich sind Mailserver im Internet und im eigenen Netz.', 'host')
  if (!all[0]) throw new Error('Der Server wurde nicht gefunden.')
  return all[0]
}

const lines = (first: string, headers: Record<string, string>) => Buffer.from(`${first}\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`)

const longestHead = 64_000
/** Size of a chunk with everything a server may write behind it. */
const longestLine = 1000
/** An answer as it comes in. The server is a stranger's: every byte is looked at once, however small the packets are. */
export class Incoming {
  #bytes = Buffer.alloc(16_384)
  #length = 0
  /** Up to here everything is read. */
  #at = 0
  #body = { from: 0, to: 0 }
  #chunked = false
  /** What the server says about the length; NaN when the end of the connection is the end of the text. */
  #promised = Number.NaN
  /** Status line and fields; null until the empty line behind them is there. */
  head: string | null = null

  constructor(readonly most: number) {}

  add(part: Uint8Array): this {
    const length = this.#length + part.length
    if (length > this.most) throw new Error('Die Antwort ist zu groß.')
    if (length > this.#bytes.length) {
      const wider = Buffer.alloc(Math.max(length, 2 * this.#bytes.length))
      wider.set(this.#bytes.subarray(0, this.#length))
      this.#bytes = wider
    }
    this.#bytes.set(part, this.#length)
    this.#length = length
    return this
  }
  get status(): number | undefined {
    const status = this.#bytes.toString('latin1', 0, Math.min(40, this.#length)).match(/^HTTP\/1\.[01] (\d{3})/)?.[1]
    if (!status && this.#length >= 40) throw new Error('Der Server antwortet nicht mit HTTP.')
    return status ? Number(status) : undefined
  }
  /** The body once it is whole; undefined while something is missing. */
  body(ended: boolean): Uint8Array | undefined {
    if (this.head === null) {
      const end = this.#bytes.subarray(0, this.#length).indexOf('\r\n\r\n', this.#at)
      if (end < 0) {
        if (this.#length > longestHead) throw new Error('Der Server antwortet nicht mit HTTP.')
        this.#at = Math.max(0, this.#length - 3)
        return undefined
      }
      this.head = this.#bytes.toString('latin1', 0, end)
      this.#at = end + 4
      this.#body = { from: this.#at, to: this.#at }
      this.#chunked = /\r\ntransfer-encoding:.*chunked/i.test(this.head)
      this.#promised = Number(/\r\ncontent-length: *(\d+)/i.exec(this.head)?.[1] ?? Number.NaN)
    }
    if (this.status === 304) return new Uint8Array()
    if (this.#chunked) return this.#chunks()
    const { from } = this.#body
    const to = Number.isNaN(this.#promised) && ended ? this.#length : from + this.#promised
    return this.#length >= to ? new Uint8Array(this.#bytes.subarray(from, to)) : undefined
  }
  /** Moves the chunks together, right behind the head. */
  #chunks(): Uint8Array | undefined {
    const got = this.#bytes.subarray(0, this.#length)
    for (;;) {
      const line = got.subarray(this.#at, this.#at + longestLine).indexOf('\r\n')
      if (line < 0 && got.length - this.#at < longestLine) return undefined
      const digits = line < 0 ? null : /^([0-9a-f]{1,8})[ \t]*(?:;.*)?$/i.exec(got.toString('latin1', this.#at, this.#at + line))?.[1]
      if (!digits) throw new Error('Die Antwort des Servers ist beschädigt.')
      const [from, size] = [this.#at + line + 2, Number.parseInt(digits, 16)]
      if (size === 0) return new Uint8Array(got.subarray(this.#body.from, this.#body.to))
      if (got.length < from + size + 2) return undefined
      if (got[from + size] !== 13 || got[from + size + 1] !== 10) throw new Error('Die Antwort des Servers ist beschädigt.')
      got.copyWithin(this.#body.to, from, from + size)
      this.#body.to += size
      this.#at = from + size + 2
    }
  }
}

/**
 * One request, over TLS unless the address says http, to an address checked before, so that the name cannot point elsewhere in between. Follows no redirects.
 * `take` sees what has arrived so far and says when it is enough.
 */
async function talk<T>(url: URL, request: Uint8Array[], take: (got: Incoming, ended: boolean) => T | undefined, { seconds = 10, most = 1_000_000 } = {}): Promise<T> {
  const address = await publicAddress(url.hostname)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  return new Promise((done, fail) => {
    const send = () => request.forEach((part) => socket.write(part))
    const socket: Socket = url.protocol === 'http:' ? connectPlain({ host: address, port: Number(url.port || 80) }, send) : connect({ host: address, port: Number(url.port || 443), servername: isIP(host) ? undefined : host }, send)
    const got = new Incoming(most)
    const end = Date.now() + seconds * 1000
    const tooLate = () => new Error('Der Server antwortet nicht.')
    let open = true
    const look = (part: Uint8Array, ended: boolean) => {
      if (!open) return
      try {
        if (Date.now() > end) throw tooLate()
        const result = take(got.add(part), ended)
        if (result === undefined) return
        done(result)
      } catch (error) {
        fail(error)
      }
      open = false
      socket.destroy()
    }
    // For everything together: a server that sends one byte now and then must not hold the line.
    const late = setTimeout(() => socket.destroy(tooLate()), seconds * 1000)
    socket.on('data', (d: Buffer) => look(d, false))
    socket.on('end', () => look(new Uint8Array(), true))
    socket.on('error', fail)
    socket.on('close', () => (clearTimeout(late), fail(new Error('Der Server hat die Verbindung beendet.'))))
  })
}

/** Returns the status and does not wait for the rest of the answer. */
export async function postOutside(url: URL, body: string | Uint8Array, headers: Record<string, string>): Promise<number> {
  const bytes = Buffer.from(body)
  return talk(url, [lines(`POST ${url.pathname}${url.search} HTTP/1.1`, { Host: url.host, 'Content-Type': 'application/json', 'Content-Length': String(bytes.length), 'User-Agent': 'OpenKanzlei', Connection: 'close', ...headers }), bytes], (got) => got.status)
}

/** The whole answer once it is there; undefined while something is missing. */
const textIn = (got: Incoming, ended: boolean): { status: number; body: string } | undefined => {
  const [status, body] = [got.status, got.body(ended)]
  return status && body ? { status, body: new TextDecoder().decode(body) } : undefined
}
export const readAnswer = (got: Uint8Array, ended: boolean) => textIn(new Incoming(got.length).add(got), ended)

/** GET of a small text. Says nothing about this installation but the name of the program. */
export async function getOutside(url: URL): Promise<{ status: number; body: string }> {
  return talk(url, [lines(`GET ${url.pathname}${url.search} HTTP/1.1`, { Host: url.host, Accept: 'application/json', 'User-Agent': 'OpenKanzlei', Connection: 'close' })], textIn)
}

/** Name under which the server asks for public texts. It says what the program does and nothing about whose server it is. */
const reader = 'document-reader'
export interface Reply {
  status: number
  body: Uint8Array
  type: string
  /** Last-Modified, to ask for changes later. */
  modified: string | null
  location: string | null
}
async function read(url: URL, since?: string | null): Promise<Reply> {
  return talk(url, [lines(`GET ${url.pathname}${url.search} HTTP/1.1`, { Host: url.host, Accept: '*/*', 'User-Agent': `Mozilla/5.0 (compatible; ${reader}/1.0)`, Connection: 'close', ...(since ? { 'If-Modified-Since': since } : {}) })], (got, ended) => {
    const [status, body] = [got.status, got.body(ended)]
    if (!status || !body) return undefined
    const field = (name: string) => new RegExp(`\\r\\n${name}: *([^\\r]+)`, 'i').exec(got.head!)?.[1]?.trim() ?? null
    return { status, body, type: field('content-type') ?? '', modified: field('last-modified'), location: field('location') }
  }, { seconds: 60, most: 30_000_000 })
}

/** Public law in formats made for programs; both sites allow them in robots.txt (29 December 2026). rechtsprechung-im-internet.de does not and is missing here for that reason. */
const publicLaw = new Set(['www.gesetze-im-internet.de', 'www.bundesfinanzhof.de'])
/** GET of a file from one of the sites above. `since` is the date of the copy we have; the answer to an unchanged file is 304 without a body. */
export async function getPublicLaw(address: string, since?: string | null): Promise<Pick<Reply, 'status' | 'body' | 'modified'>> {
  const url = checkTarget(address)
  if (!publicLaw.has(url.host)) throw new Error('Diese Quelle ist nicht vorgesehen.')
  return read(url, since)
}

/** The site asks for a pause between two visits. */
export class TooSoon extends AppError {
  constructor(readonly host: string, readonly seconds: number) {
    super(`${host} bittet um eine Pause zwischen zwei Abrufen. Der nächste geht in ${seconds < 120 ? `${seconds} Sekunden` : `${Math.ceil(seconds / 60)} Minuten`}.`, 'url')
  }
}
/** An address from a stranger, typed or by redirect: only the usual port, also for robots.txt. */
function webTarget(address: string, from?: URL, plain = false): URL {
  const url = checkTarget(URL.canParse(address, from?.href) ? new URL(address, from?.href).href : '', plain)
  if (url.port) throw new AppError('Bitte eine Adresse ohne Portnummer eingeben.', 'url')
  url.hash = ''
  return url
}
const day = 86_400_000
const known = new Map<string, { at: number; robots: Robots | null }>()
const visits = new Map<string, number>()
/** Null when nobody can say what is allowed: then nothing is (RFC 9309, 2.3.1.4). */
async function robotsOf({ origin, protocol }: URL, get: typeof read): Promise<Robots | null> {
  const plain = protocol === 'http:'
  const have = known.get(origin)
  if (have && Date.now() - have.at < (have.robots ? day : 600_000)) return have.robots
  let robots: Robots | null = null
  try {
    let url = webTarget(`${origin}/robots.txt`, undefined, plain)
    for (let hop = 0; hop < 5; hop++) {
      const answer = await get(url)
      if (answer.location && answer.status >= 300 && answer.status < 400) url = webTarget(answer.location, url, plain)
      else {
        robots = answer.status === 200 ? readRobots(new TextDecoder().decode(answer.body.subarray(0, 500_000)), reader) : answer.status >= 400 && answer.status < 500 ? everything : null
        break
      }
    }
  } catch {
    // Stays null.
  }
  known.set(origin, { at: Date.now(), robots })
  return robots
}
/**
 * GET of a page or file whose address a person entered: only public servers, on every redirect again, and only what robots.txt allows, with the pause it asks for.
 */
export const getDocument = (address: string, since?: string | null, get: typeof read = read): Promise<Reply & { url: string }> => visit(address, since, get, false)
/**
 * The same for a file with a signature of its own, such as a revocation list: certificates name it with http on purpose (RFC 5280 section 8), and whoever changes it on the way breaks the signature.
 */
export const getSigned = (address: string, get: typeof read = read): Promise<Reply & { url: string }> => visit(address, null, get, true)

async function visit(address: string, since: string | null | undefined, get: typeof read, plain: boolean): Promise<Reply & { url: string }> {
  let url = webTarget(address, undefined, plain)
  const start = url.host
  for (let hop = 0; hop < 5; hop++) {
    const robots = await robotsOf(url, get)
    if (!robots) throw new AppError(`${url.host} sagt nicht, was Programme lesen dürfen (robots.txt nicht erreichbar). Bitte später noch einmal versuchen oder die Datei im Browser speichern und hochladen.`, 'url')
    if (!mayFetch(robots, url.pathname + url.search)) throw new AppError(`${url.host} erlaubt Programmen diese Seite nicht (robots.txt). Bitte im Browser speichern und hochladen.`, 'url')
    const wait = (visits.get(url.host) ?? 0) + robots.delay * 1000 - Date.now()
    if (wait > 0 && (hop === 0 || url.host !== start)) throw new TooSoon(url.host, Math.ceil(wait / 1000))
    visits.set(url.host, Date.now())
    const answer = await get(url, hop === 0 ? since : null)
    if (!answer.location || answer.status < 300 || answer.status >= 400 || answer.status === 304) return { ...answer, url: url.href }
    url = webTarget(answer.location, url, plain)
  }
  throw new AppError('Diese Adresse leitet immer weiter.', 'url')
}
