import { constants, inflateRawSync } from 'node:zlib'

const mb = 1024 * 1024
/** Text and drawings of one page, a font, an attachment: none of them comes near the first, and no file people send near the second. */
const most = { stream: 64 * mb, file: 400 * mb }

/** Whether a PDF unpacks to more than any real one, read before pdf.js opens it: that library unpacks whatever a stream says. Pictures are left out, they are limited by their pixels. */
export function unpacksTooMuch(file: Uint8Array): boolean {
  const bytes = Buffer.from(file.buffer, file.byteOffset, file.byteLength)
  let left = most.file
  /** False when the limit is passed. Goes on inside: a stream can be packed several times. */
  const fits = (data: Buffer, depth: number): boolean => {
    if (data.length < 3 || (data[0]! & 15) !== 8 || ((data[0]! << 8) | data[1]!) % 31 !== 0) return true
    let out: Buffer
    try {
      // Without its head and checksum, and cut off where it ends: the library reads broken streams as well.
      out = inflateRawSync(data.subarray(2), { maxOutputLength: Math.max(1, Math.min(most.stream, left)), finishFlush: constants.Z_SYNC_FLUSH })
    } catch (error) {
      return (error as { code?: string }).code !== 'ERR_BUFFER_TOO_LARGE'
    }
    left -= out.length
    return left > 0 && (depth === 3 || fits(out, depth + 1))
  }
  for (let at = bytes.indexOf('stream'); at >= 0; at = bytes.indexOf('stream', at + 6)) {
    if (bytes.toString('latin1', Math.max(0, at - 3), at) === 'end') continue
    const start = at + 6 + (bytes[at + 6] === 13 ? 1 : 0) + (bytes[at + 6] === 10 || bytes[at + 7] === 10 ? 1 : 0)
    if (/\/Subtype\s*\/Image/.test(bytes.toString('latin1', Math.max(0, at - 600), at).split('obj').at(-1)!)) continue
    if (!fits(bytes.subarray(start), 0)) return true
  }
  return false
}
