import { Zip, ZipDeflate, ZipPassThrough, zipSync } from 'fflate'

export interface ZipEntry {
  name: string
  /** Read only when its turn comes, so that a large archive never sits in memory. */
  bytes: () => Uint8Array
}
const packed = /\.(zip|jpe?g|png|pdf|gz|webp|heic)$/i

/** A ZIP as a stream, one file after the other. */
export function zipStream(entries: Iterable<ZipEntry>): ReadableStream<Uint8Array> {
  const list = entries[Symbol.iterator]()
  let zip: Zip
  return new ReadableStream<Uint8Array>({
    start(controller) {
      zip = new Zip((error, chunk, final) => {
        if (error) return controller.error(error)
        if (chunk.length) controller.enqueue(chunk)
        if (final) controller.close()
      })
    },
    pull(controller) {
      const next = list.next()
      if (next.done) return zip.end()
      try {
        const file = packed.test(next.value.name) ? new ZipPassThrough(next.value.name) : new ZipDeflate(next.value.name, { level: 6 })
        zip.add(file)
        file.push(next.value.bytes(), true)
      } catch (error) {
        controller.error(error)
      }
    },
  })
}

export const zipFiles = (files: Record<string, Uint8Array>): Uint8Array => zipSync(files, { level: 6 })
