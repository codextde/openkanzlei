import { createCipheriv, createDecipheriv, createHmac, type Hmac, pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto'
import { createReadStream, createWriteStream, statSync } from 'node:fs'
import { once } from 'node:events'
import { Readable, type Transform } from 'node:stream'
import { createGunzip, createGzip } from 'node:zlib'

/**
 * A backup is a gzipped tar, encrypted the way `openssl enc` does it, so that it opens without OpenKanzlei:
 * openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in FILE | tar xz
 * The HMAC over the whole file is kept beside it (FILE.mac) and tells whether anything was changed.
 */
const iterations = 600_000
const magic = Buffer.from('Salted__')

function keys(password: string, salt: Buffer) {
  const bytes = pbkdf2Sync(password, salt, iterations, 48, 'sha256')
  const mac = pbkdf2Sync(password, Buffer.concat([salt, Buffer.from('mac')]), iterations, 32, 'sha256')
  return { key: bytes.subarray(0, 32), iv: bytes.subarray(32), mac }
}

const block = 512
function tarHeader(name: string, size: number): Buffer {
  const head = Buffer.alloc(block)
  head.write(name, 0, 100)
  head.write('0000600\0', 100)
  head.write('0000000\0', 108)
  head.write('0000000\0', 116)
  // Sizes from 8 GB on do not fit into octal digits; GNU tar writes them in binary.
  if (size < 8 ** 11) head.write(`${size.toString(8).padStart(11, '0')}\0`, 124)
  else (head.writeUInt8(0x80, 124), head.writeBigUInt64BE(BigInt(size), 128))
  head.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136)
  head.write('        ', 148)
  head.write('0', 156)
  head.write('ustar\0', 257)
  head.write('00', 263)
  head.write(`${head.reduce((n, b) => n + b, 0).toString(8).padStart(6, '0')}\0 `, 148)
  return head
}

export interface ArchiveEntry {
  name: string
  /** Bytes, or the path of a file. */
  from: Uint8Array | string
}

/** Writes the archive piece by piece; returns size and HMAC. */
export async function writeArchive(path: string, password: string, entries: Iterable<ArchiveEntry>): Promise<{ size: number; mac: string }> {
  const salt = randomBytes(8)
  const k = keys(password, salt)
  const mac: Hmac = createHmac('sha256', k.mac)
  const out = createWriteStream(path, { mode: 0o600 })
  const gzip = createGzip({ level: 5 })
  const cipher = createCipheriv('aes-256-cbc', k.key, k.iv)
  const failure = new Promise<never>((_, reject) => [out, gzip, cipher].forEach((s) => s.on('error', reject)))
  failure.catch(() => {})
  const write = async (stream: { write(b: Uint8Array): boolean } & NodeJS.EventEmitter, bytes: Uint8Array) => {
    if (bytes.length && !stream.write(bytes)) await once(stream, 'drain')
  }
  const head = Buffer.concat([magic, salt])
  mac.update(head)
  out.write(head)
  gzip.pipe(cipher)
  const encrypted = (async () => {
    for await (const chunk of cipher) {
      mac.update(chunk as Buffer)
      await write(out, chunk as Buffer)
    }
  })()
  const work = async () => {
    for (const entry of entries) {
      const size = typeof entry.from === 'string' ? statSync(entry.from).size : entry.from.byteLength
      await write(gzip, tarHeader(entry.name, size))
      if (typeof entry.from === 'string') for await (const chunk of createReadStream(entry.from)) await write(gzip, chunk as Buffer)
      else await write(gzip, entry.from)
      await write(gzip, Buffer.alloc((block - (size % block)) % block))
    }
    await write(gzip, Buffer.alloc(block * 2))
    gzip.end()
    await encrypted
    out.end()
    await once(out, 'close')
  }
  await Promise.race([work(), failure])
  return { size: statSync(path).size, mac: mac.digest('hex') }
}

/** Reads the archive from start to end and hands over each file as a stream of its bytes. Throws when the password or the HMAC is wrong. */
export async function readArchive(path: string, password: string, onFile: (name: string, size: number, data: AsyncIterable<Buffer>) => Promise<void>, expectedMac?: string): Promise<void> {
  const size = statSync(path).size
  const file = createReadStream(path)[Symbol.asyncIterator]() as AsyncIterator<Buffer>
  let first: Buffer = Buffer.alloc(0)
  while (first.length < 16) {
    const next = await file.next()
    if (next.done) break
    first = Buffer.concat([first, next.value])
  }
  if (size < 32 || !first.subarray(0, 8).equals(magic)) throw new Error('Das ist keine Sicherung von OpenKanzlei.')
  const k = keys(password, first.subarray(8, 16))
  const mac = createHmac('sha256', k.mac)
  const source = async function* () {
    mac.update(first)
    yield first.subarray(16)
    for (;;) {
      const next = await file.next()
      if (next.done) return
      mac.update(next.value)
      yield next.value
    }
  }
  const decipher = createDecipheriv('aes-256-cbc', k.key, k.iv)
  const gunzip = createGunzip()
  const input = Readable.from(source())
  input.on('error', (e) => gunzip.destroy(e))
  decipher.on('error', (e) => gunzip.destroy(e))
  input.pipe(decipher).pipe(gunzip)

  const reader = blocks(gunzip)
  for (;;) {
    const head = await reader.take(block)
    if (!head || head.every((b) => b === 0)) break
    const name = head.subarray(0, 100).toString().replace(/\0.*$/s, '')
    const length = head[124]! & 0x80 ? Number(head.readBigUInt64BE(128)) : Number.parseInt(head.subarray(124, 135).toString(), 8)
    if (head.subarray(257, 262).toString() !== 'ustar' || !Number.isSafeInteger(length)) throw new Error('Die Sicherung ist beschädigt.')
    const data = reader.stream(length)
    await onFile(name, length, data)
    for await (const _ of data) { /* whatever the caller left unread */ }
    await reader.take((block - (length % block)) % block)
  }
  await reader.rest()
  if (expectedMac && !timingSafeEqual(Buffer.from(mac.digest('hex')), Buffer.from(expectedMac.trim().padEnd(64).slice(0, 64)))) throw new Error('Die Sicherung wurde nach dem Schreiben verändert.')
}

function blocks(stream: Transform) {
  const source = stream[Symbol.asyncIterator]() as AsyncIterator<Buffer>
  let buffer: Buffer = Buffer.alloc(0)
  const fill = async () => {
    const next = await source.next().catch(() => {
      throw new Error('Das Passwort stimmt nicht, oder die Datei ist beschädigt.')
    })
    if (next.done) return false
    buffer = buffer.length ? Buffer.concat([buffer, next.value]) : next.value
    return true
  }
  return {
    async take(length: number): Promise<Buffer | null> {
      while (buffer.length < length) if (!(await fill())) return null
      const part = buffer.subarray(0, length)
      buffer = buffer.subarray(length)
      return part
    },
    async *stream(length: number): AsyncGenerator<Buffer> {
      let left = length
      while (left > 0) {
        if (buffer.length === 0 && !(await fill())) throw new Error('Die Sicherung ist unvollständig.')
        const part = buffer.subarray(0, left)
        buffer = buffer.subarray(part.length)
        left -= part.length
        yield part
      }
    },
    async rest() {
      buffer = Buffer.alloc(0)
      while (await fill()) buffer = Buffer.alloc(0)
    },
  }
}
