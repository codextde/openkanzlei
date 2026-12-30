import { AppError } from '../../module.ts'
import type { MailPart, ParsedMail } from './mime.ts'

/**
 * Outlook messages (.msg): a compound file ([MS-CFB]) whose streams are named after MAPI properties ([MS-OXMSG]).
 * Files come from strangers, so every chain of sectors has an end and nothing is read twice.
 */
const broken = () => new AppError('Die Outlook-Nachricht ist beschädigt und lässt sich nicht lesen.')
const maxEntries = 20_000
/** Bytes of the text that are kept. */
const longest = 2 * 1024 * 1024
const [endOfChain, none] = [0xfffffffe, 0xffffffff]

interface Entry {
  name: string
  type: number
  start: number
  size: number
  children: Entry[]
}

class Compound {
  readonly root: Entry
  #bytes: Uint8Array
  #view: DataView
  #sector: number
  #fat: Uint32Array
  #miniFat: Uint32Array
  #mini: Uint8Array

  constructor(bytes: Uint8Array) {
    this.#bytes = bytes
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const v = this.#view
    if (bytes.length < 1024 || v.getUint32(0) !== 0xd0cf11e0 || ![9, 12].includes(v.getUint16(30, true))) throw broken()
    this.#sector = 1 << v.getUint16(30, true)

    // The table of sectors is itself spread over sectors; the first 109 are named in the header.
    const parts: number[] = []
    const most = Math.ceil(bytes.length / this.#sector)
    const add = (nr: number) => nr < most && parts.length <= most && parts.push(nr)
    for (let i = 0; i < 109; i++) add(v.getUint32(76 + 4 * i, true))
    let next = v.getUint32(68, true)
    for (let n = 0; next < most && n < most; n++) {
      const at = this.#place(next)
      for (let i = 0; i < this.#sector / 4 - 1; i++) add(v.getUint32(at + 4 * i, true))
      next = v.getUint32(at + this.#sector - 4, true)
    }
    this.#fat = this.#numbers(parts.map((nr) => this.#piece(nr)))
    this.#miniFat = this.#numbers([this.#chain(v.getUint32(60, true))])
    this.#mini = new Uint8Array(0)
    this.root = this.#directory(this.#chain(v.getUint32(48, true)))
    this.#mini = this.#chain(this.root.start)
  }
  #place(nr: number): number {
    const at = (nr + 1) * this.#sector
    if (at + this.#sector > this.#bytes.length) throw broken()
    return at
  }
  #piece = (nr: number) => this.#bytes.subarray(this.#place(nr), this.#place(nr) + this.#sector)
  #numbers(pieces: Uint8Array[]): Uint32Array {
    const all = join(pieces)
    return new Uint32Array(all.buffer, 0, all.length >> 2)
  }
  #chain(start: number, size = Number.POSITIVE_INFINITY): Uint8Array {
    const pieces: Uint8Array[] = []
    for (let nr = start, n = 0; nr < endOfChain && n * this.#sector < size; nr = this.#fat[nr] ?? none, n++) {
      if (n > this.#fat.length) throw broken()
      pieces.push(this.#piece(nr))
    }
    return join(pieces, size)
  }
  /** `most`: what is read of it at all. Many names may point to the same large piece. */
  read(e: Entry, most = Number.POSITIVE_INFINITY): Uint8Array {
    const size = Math.min(e.size, most)
    // Small streams lie in pieces of 64 bytes inside the stream of the root.
    if (e.size >= 4096) return this.#chain(e.start, size)
    const pieces: Uint8Array[] = []
    for (let nr = e.start, n = 0; nr < endOfChain && n * 64 < size; nr = this.#miniFat[nr] ?? none, n++) {
      if ((nr + 1) * 64 > this.#mini.length + 63) throw broken()
      pieces.push(this.#mini.subarray(nr * 64, nr * 64 + 64))
    }
    return join(pieces, size)
  }
  /** Brothers form a tree by their left and right neighbour; the order does not matter here. */
  #directory(bytes: Uint8Array): Entry {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const count = Math.min(bytes.length >> 7, maxEntries)
    const entries = Array.from({ length: count }, (_, i): Entry & { left: number; right: number; child: number } => {
      const at = i * 128
      const length = Math.min(64, v.getUint16(at + 64, true))
      return {
        name: new TextDecoder('utf-16le').decode(bytes.subarray(at, at + Math.max(0, length - 2))), type: bytes[at + 66]!, left: v.getUint32(at + 68, true), right: v.getUint32(at + 72, true), child: v.getUint32(at + 76, true),
        start: v.getUint32(at + 116, true), size: v.getUint32(at + 120, true), children: [],
      }
    })
    const seen = new Set<number>([0])
    for (const parent of entries) {
      const todo = [parent.child]
      while (todo.length > 0) {
        const id = todo.pop()!
        const e = entries[id]
        if (!e || seen.has(id)) continue
        seen.add(id)
        parent.children.push(e)
        todo.push(e.left, e.right)
      }
    }
    if (!entries[0]) throw broken()
    return entries[0]
  }
}
function join(pieces: Uint8Array[], size = Number.POSITIVE_INFINITY): Uint8Array {
  const all = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of pieces) (all.set(p, at), (at += p.length))
  return size < all.length ? all.slice(0, size) : all
}

/** Code pages Outlook writes, by the names the decoder knows. */
const codePages: Record<number, string> = { 65001: 'utf-8', 28591: 'latin1', 28592: 'iso-8859-2', 28605: 'iso-8859-15', 20127: 'latin1', 932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5' }
const decoder = (page: number) => {
  try {
    return new TextDecoder(codePages[page] ?? (page >= 1250 && page <= 1258 ? `windows-${page}` : 'windows-1252'))
  } catch {
    return new TextDecoder('windows-1252')
  }
}

/** One message or attachment: a storage with its properties. */
class Item {
  #file: Compound
  #streams: Map<string, Entry>
  #fixed = new Map<number, DataView>()
  #page: number

  constructor(file: Compound, storage: Entry, head: number) {
    this.#file = file
    this.#streams = new Map(storage.children.map((e) => [e.name.toLowerCase(), e]))
    const entry = this.#streams.get('__properties_version1.0')
    if (entry) {
      const bytes = file.read(entry, 16_384)
      const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      for (let at = head; at + 16 <= bytes.length; at += 16) this.#fixed.set(v.getUint16(at + 2, true), new DataView(bytes.buffer, bytes.byteOffset + at + 8, 8))
    }
    this.#page = this.number(0x3fde) ?? this.number(0x3ffd) ?? 1252
  }
  stream = (id: number, type: string): Entry | undefined => this.#streams.get(`__substg1.0_${id.toString(16).padStart(4, '0')}${type}`)
  number = (id: number): number | undefined => this.#fixed.get(id)?.getUint32(0, true)
  bytes(id: number, most?: number): Uint8Array | null {
    const entry = this.stream(id, '0102')
    return entry ? this.#file.read(entry, most) : null
  }
  text(id: number, most = 4096): string {
    const wide = this.stream(id, '001f')
    if (wide) return new TextDecoder('utf-16le').decode(this.#file.read(wide, most)).replace(/\0+$/, '')
    const narrow = this.stream(id, '001e')
    return narrow ? decoder(this.#page).decode(this.#file.read(narrow, most)).replace(/\0+$/, '') : ''
  }
  /** 100 nanoseconds since 1601. */
  time(id: number): string {
    const raw = this.#fixed.get(id)
    const ms = raw ? Number(raw.getBigUint64(0, true) / 10_000n) - 11_644_473_600_000 : 0
    return ms > 0 && ms < 4_102_444_800_000 ? new Date(ms).toISOString() : ''
  }
}

const storages = (e: Entry, start: string) => e.children.filter((c) => c.type === 1 && c.name.toLowerCase().startsWith(start))

/** Reads a message with its attachments, also those of messages attached to it. `room`: bytes that may still be unpacked. */
export function parseMsg(bytes: Uint8Array, room = { bytes: 300 * 1024 * 1024 }): ParsedMail {
  try {
    const file = new Compound(bytes)
    const attachments: MailPart[] = []
    const visit = (storage: Entry, head: number, depth: number): Item => {
      const item = new Item(file, storage, head)
      for (const s of storages(storage, '__attach_version1.0_')) {
        const a = new Item(file, s, 8)
        const inner = a.stream(0x3701, '000d')
        if (inner && depth < 8) visit(inner, 24, depth + 1)
        // Pictures the text shows in place are part of it, not papers of their own.
        const hidden = (a.number(0x7ffe) ?? 0) & 1
        const size = a.stream(0x3701, '0102')?.size ?? 0
        if (inner || hidden || size === 0) continue
        if ((room.bytes -= size) < 0) throw new AppError('Der Inhalt der Outlook-Nachricht ist zu groß. Bitte in Teilen hochladen.')
        const content = a.bytes(0x3701)!
        attachments.push({ name: a.text(0x3707) || a.text(0x3704) || a.text(0x3001) || `Anhang ${attachments.length + 1}`, mime: a.text(0x370e) || 'application/octet-stream', bytes: content })
      }
      return item
    }
    const m = visit(file.root, 32, 0)
    const [name, address] = [m.text(0x0c1a) || m.text(0x0042), m.text(0x5d01) || m.text(0x0c1f)]
    const html = m.bytes(0x1013, longest)
    const text = m.text(0x1000, longest) || (html ? plain(decoder(m.number(0x3fde) ?? 65001).decode(html)) : '')
    return { from: address.includes('@') && address !== name ? `${name} <${address}>`.trim() : name || address, subject: m.text(0x0037), date: m.time(0x0039) || m.time(0x0e06), text: text.trim(), attachments }
  } catch (error) {
    throw error instanceof AppError ? error : broken()
  }
}

function plain(html: string): string {
  const parts: string[] = []
  let at = 0
  const small = html.toLowerCase()
  for (let open = html.indexOf('<'); open >= 0; open = html.indexOf('<', at)) {
    parts.push(html.slice(at, open))
    const hidden = /^<(style|script|head)\b/.exec(small.slice(open, open + 8))?.[1]
    const end = hidden ? small.indexOf(`</${hidden}`, open) : open
    const close = end < 0 ? -1 : html.indexOf('>', end)
    if (close < 0) return parts.join('')
    if (/^<\/?(p|div|br|tr|li|h\d)\b/.test(small.slice(open, open + 6))) parts.push('\n')
    at = close + 1
  }
  parts.push(html.slice(at))
  const named: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"' }
  return parts.join('').replace(/&(?:#(\d{1,6})|(\w{2,5}));/g, (all, code: string, word: string) => (code ? String.fromCodePoint(Math.min(0x10ffff, Number(code))) : (named[word] ?? all))).replace(/[^\S\n]+/g, ' ').replace(/\n\s+/g, '\n')
}
