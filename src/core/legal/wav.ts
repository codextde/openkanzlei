/** Speech needs no more, and every transcription service takes it. */
export const speechRate = 16_000
/** About 38 MB, below what the server takes in one file. */
export const longestDictation = 20 * 60

/** Mono, 16 bit, as a WAV file. */
export function encodeWav(samples: Float32Array, rate = speechRate): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const word = (at: number, text: string) => bytes.set(new TextEncoder().encode(text), at)
  word(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  word(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  word(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  samples.forEach((s, n) => view.setInt16(44 + n * 2, Math.max(-1, Math.min(1, s)) * (s < 0 ? 0x8000 : 0x7fff), true))
  return bytes
}

/** Length of a file as encodeWav writes it; null for everything else. */
export function wavSeconds(bytes: Uint8Array): number | null {
  if (bytes.length < 44) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = (from: number, to: number) => new TextDecoder('latin1').decode(bytes.subarray(from, to))
  const right = word(0, 4) === 'RIFF' && word(8, 16) === 'WAVEfmt ' && word(36, 40) === 'data' && view.getUint16(20, true) === 1 && view.getUint32(40, true) === bytes.length - 44
  return right && view.getUint32(28, true) ? view.getUint32(40, true) / view.getUint32(28, true) : null
}
