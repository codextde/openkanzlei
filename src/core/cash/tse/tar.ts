/** Something about the export of a TSE that the person who sent it can understand. */
export class TseError extends Error {}
export interface TarFile {
  name: string
  bytes: Uint8Array
}
const latin = new TextDecoder('latin1')
const utf8 = new TextDecoder()
const field = (b: Uint8Array, from: number, length: number) => latin.decode(b.subarray(from, from + length)).split('\0')[0]!.trim()

/** A ustar header has "ustar" at 257; the oldest format has only its checksum. */
export function isTar(b: Uint8Array): boolean {
  if (b.length < 512) return false
  if (field(b, 257, 5) === 'ustar') return true
  let sum = 0
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : b[i]!
  return Boolean(b[0]) && Number.parseInt(field(b, 148, 8), 8) === sum
}

/** Files of a TAR archive one after the other (POSIX.1-2001, as BSI TR-03151-1 appendix B asks for), without copying them. */
export function* tarFiles(b: Uint8Array): Generator<TarFile> {
  let longName: string | null = null
  const cut = () => new TseError('Das TAR-Archiv ist unvollständig. Bitte noch einmal exportieren.')
  for (let at = 0; at < b.length; ) {
    if (at + 512 > b.length) throw cut()
    const head = b.subarray(at, at + 512)
    if (head[0] === 0) return
    // Sizes from 8 GB on are binary; no till export is that large.
    const size = Number.parseInt(field(head, 124, 12) || '0', 8)
    const type = String.fromCharCode(head[156]!)
    const bytes = b.subarray(at + 512, at + 512 + size)
    if (!Number.isFinite(size) || bytes.length < size) throw cut()
    at += 512 + Math.ceil(size / 512) * 512
    if (type === 'x') longName = /(?:^|\n)\d+ path=(.*)\n/.exec(utf8.decode(bytes))?.[1] ?? null
    else if (type === 'L') longName = utf8.decode(bytes).split('\0')[0]!
    else if (type === '0' || type === '\0') {
      const prefix = field(head, 345, 155)
      yield { name: longName ?? (prefix ? `${prefix}/` : '') + field(head, 0, 100), bytes }
      longName = null
    }
  }
}
