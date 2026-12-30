import { inflateRawSync } from 'node:zlib'

/** The message is a German sentence for the person who sent the file. */
export class ZipError extends Error {}

/** What may still be unpacked. One object for a whole upload: all its archives, and archives inside archives, draw from it. */
export interface ZipBudget {
  bytes: number
  files: number
  /** The limit in MB, for the message. */
  mb?: number
}
export const zipBudget = (mb = 200, files = 20_000): ZipBudget => ({ bytes: mb * 1024 * 1024, files, mb })

export interface ZipLimits {
  budget: ZipBudget
  /** Largest size of one unpacked file in bytes. */
  perFile?: number | ((name: string) => number)
  /** Files to look at; the others are neither unpacked nor counted. Folders and system files never come. */
  accept?: (name: string) => boolean
}
export interface ZipFile {
  /** With folders, as in the archive. */
  name: string
  /** What the archive says; `bytes()` counts itself. */
  size: number
  /** Unpacks now and draws from the budget. */
  bytes: () => Uint8Array
}

export const isZip = (bytes: Uint8Array): boolean => bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5)

const broken = () => new ZipError('Das Archiv ist beschädigt und lässt sich nicht öffnen.')
const megabytes = (bytes: number) => Math.floor(bytes / 1024 / 1024).toLocaleString('de-DE')
const system = /\/$|(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)(\/|$)/i

/** Lists an archive. Nothing is unpacked before `bytes()`, so a large one can be worked through file by file. */
export function openZip(zip: Uint8Array, limits: ZipLimits): ZipFile[] {
  const { budget, accept, perFile = Number.POSITIVE_INFINITY } = limits
  const files: ZipFile[] = []
  for (const e of directory(zip)) {
    if (system.test(e.name) || (accept && !accept(e.name))) continue
    if (--budget.files < 0) throw new ZipError('Das Archiv enthält zu viele Dateien. Bitte in Teilen hochladen.')
    const most = typeof perFile === 'function' ? perFile(e.name) : perFile
    files.push({ name: e.name, size: e.size, bytes: () => unpack(zip, e, most, budget) })
  }
  return files
}

/** Unpacks everything at once. For large archives take `openZip` and store one file after the other. */
export const unzipLimited = (zip: Uint8Array, limits: ZipLimits): { name: string; bytes: Uint8Array }[] => openZip(zip, limits).map((f) => ({ name: f.name, bytes: f.bytes() }))

interface Entry {
  name: string
  size: number
  packed: number
  method: number
  locked: boolean
  offset: number
}
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const names = { utf8: new TextDecoder(), old: new TextDecoder('windows-1252') }

function directory(zip: Uint8Array): Entry[] {
  const v = view(zip)
  let end = zip.length - 22
  while (end >= 0 && end > zip.length - 65_558 && v.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0 || v.getUint32(end, true) !== 0x06054b50) throw broken()
  let [count, at] = [v.getUint16(end + 10, true), v.getUint32(end + 16, true)]
  if ((count === 0xffff || at === 0xffffffff) && end >= 20 && v.getUint32(end - 20, true) === 0x07064b50) {
    const wide = Number(v.getBigUint64(end - 12, true))
    if (wide + 56 > zip.length || v.getUint32(wide, true) !== 0x06064b50) throw broken()
    ;[count, at] = [Number(v.getBigUint64(wide + 32, true)), Number(v.getBigUint64(wide + 48, true))]
  }
  const entries: Entry[] = []
  for (let n = 0; n < count; n++) {
    if (at + 46 > zip.length || v.getUint32(at, true) !== 0x02014b50) throw broken()
    const [flags, nameLength, extra, comment] = [v.getUint16(at + 8, true), v.getUint16(at + 28, true), v.getUint16(at + 30, true), v.getUint16(at + 32, true)]
    if (at + 46 + nameLength + extra > zip.length) throw broken()
    const raw = zip.subarray(at + 46, at + 46 + nameLength)
    const name = (flags & 0x800 ? names.utf8 : legacy(raw)).decode(raw).replaceAll('\\', '/')
    const entry: Entry = { name, method: v.getUint16(at + 10, true), packed: v.getUint32(at + 20, true), size: v.getUint32(at + 24, true), offset: v.getUint32(at + 42, true), locked: (flags & 1) === 1 }
    if (entry.packed === 0xffffffff || entry.size === 0xffffffff || entry.offset === 0xffffffff) widen(v, at + 46 + nameLength, extra, entry)
    entries.push(entry)
    at += 46 + nameLength + extra + comment
  }
  return entries
}
/** Many programs write UTF-8 without saying so. */
function legacy(raw: Uint8Array): TextDecoder {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(raw)
    return names.utf8
  } catch {
    return names.old
  }
}
/** Sizes beyond 4 GB stand in an extra field. */
function widen(v: DataView, start: number, length: number, e: Entry): void {
  for (let p = start; p + 4 <= start + length; p += 4 + v.getUint16(p + 2, true)) {
    if (v.getUint16(p, true) !== 1) continue
    let q = p + 4
    for (const key of ['size', 'packed', 'offset'] as const) {
      if (e[key] !== 0xffffffff) continue
      if (q + 8 > v.byteLength) throw broken()
      e[key] = Number(v.getBigUint64(q, true))
      q += 8
    }
  }
}

function unpack(zip: Uint8Array, e: Entry, perFile: number, budget: ZipBudget): Uint8Array {
  const short = e.name.split('/').at(-1)!.slice(0, 80)
  const most = Math.min(perFile, budget.bytes)
  const over = () => new ZipError(perFile <= budget.bytes ? `„${short}“ ist entpackt größer als ${megabytes(perFile)} MB.` : `Der Inhalt ist entpackt größer als ${budget.mb === undefined ? 'erlaubt' : `${budget.mb.toLocaleString('de-DE')} MB`}. Bitte in Teilen hochladen.`)
  if (e.locked) throw new ZipError('Das Archiv ist mit einem Kennwort geschützt. Bitte ohne Kennwort packen.')
  if (e.size > most) throw over()
  const v = view(zip)
  if (e.offset + 30 > zip.length || v.getUint32(e.offset, true) !== 0x04034b50) throw broken()
  const start = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true)
  if (start + e.packed > zip.length) throw broken()
  const data = zip.subarray(start, start + e.packed)
  let bytes: Uint8Array
  if (e.method === 0) bytes = data.slice()
  else if (e.method !== 8) throw new ZipError(`„${short}“ ist mit einem Verfahren gepackt, das hier nicht geht. Bitte als gewöhnliches ZIP packen.`)
  else if (e.packed === 0) bytes = new Uint8Array(0)
  else {
    try {
      // The library stops as soon as the output passes the limit, whatever the archive said before.
      const out = inflateRawSync(data, { maxOutputLength: Math.max(1, Math.min(most, 2 ** 31)) })
      bytes = new Uint8Array(out.buffer, out.byteOffset, out.byteLength)
    } catch (error) {
      throw (error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' ? over() : broken()
    }
  }
  if (bytes.length > most) throw over()
  budget.bytes -= bytes.length
  return bytes
}
