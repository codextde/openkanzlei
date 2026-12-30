import { expect, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { openZip, unzipLimited, ZipError, zipBudget } from '../../src/core/zip.ts'

const mb = 1024 * 1024
/** Rewrites the unpacked size of every entry in the directory. */
function lie(zip: Uint8Array, size: number): Uint8Array {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.length)
  for (let i = 0; i < zip.length - 46; i++) if (v.getUint32(i, true) === 0x02014b50) v.setUint32(i + 24, size, true)
  return zip
}

test('reads stored and packed files, without folders and system files', () => {
  const zip = zipSync({ 'a/Übersicht.csv': strToU8('Konto;Name'), 'a/leer.txt': new Uint8Array(0), 'bild.png': [new Uint8Array([1, 2, 3]), { level: 0 }], '__MACOSX/a/._x': strToU8('x'), 'a/.DS_Store': strToU8('x') })
  const files = unzipLimited(zip, { budget: zipBudget() })
  expect(files.map((f) => [f.name, f.bytes.length])).toEqual([['a/Übersicht.csv', 10], ['a/leer.txt', 0], ['bild.png', 3]])
  expect(new TextDecoder().decode(files[0]!.bytes)).toBe('Konto;Name')
})

test('counts what is really unpacked, not what the archive says', () => {
  const zip = lie(zipSync({ 'a.txt': new Uint8Array(300 * mb) }), 10)
  const before = process.memoryUsage().rss
  expect(() => unzipLimited(zip, { budget: zipBudget(20) })).toThrow('größer als 20 MB')
  // Far from both, because the memory of a process is no exact measure.
  expect(process.memoryUsage().rss - before).toBeLessThan(150 * mb)
})

test('one budget for all archives of an upload and for archives inside archives', () => {
  const inner = zipSync({ 'a.txt': new Uint8Array(6 * mb) })
  const outer = zipSync({ '1.zip': inner, '2.zip': inner })
  const budget = zipBudget(10)
  const [first, second] = unzipLimited(outer, { budget })
  expect(unzipLimited(first!.bytes, { budget })).toHaveLength(1)
  expect(() => unzipLimited(second!.bytes, { budget })).toThrow(ZipError)
  expect(() => openZip(zipSync({ a: strToU8('1'), b: strToU8('2'), c: strToU8('3') }), { budget: { bytes: mb, files: 2 } })).toThrow('zu viele Dateien')
})

test('a limit for one file, and files nobody wants cost nothing', () => {
  const zip = zipSync({ 'gross.csv': new Uint8Array(5 * mb), 'klein.csv': strToU8('1'), 'film.mov': new Uint8Array(30 * mb) })
  const budget = zipBudget(10)
  expect(() => unzipLimited(zip, { budget, perFile: 2 * mb, accept: (n) => n.endsWith('.csv') })).toThrow('„gross.csv“ ist entpackt größer als 2 MB')
  expect(unzipLimited(zip, { budget, perFile: (n) => (n === 'gross.csv' ? 6 * mb : mb), accept: (n) => n.endsWith('.csv') }).map((f) => f.name)).toEqual(['gross.csv', 'klein.csv'])
  expect(budget.bytes).toBe(5 * mb - 1)
})

test('opened files are unpacked one by one, when they are asked for', () => {
  const budget = zipBudget(10)
  const files = openZip(zipSync({ 'a.csv': new Uint8Array(4 * mb), 'b.csv': new Uint8Array(4 * mb) }), { budget })
  expect(files.map((f) => f.size)).toEqual([4 * mb, 4 * mb])
  expect(budget.bytes).toBe(10 * mb)
  files[0]!.bytes()
  expect(budget.bytes).toBe(6 * mb)
})

test('broken, cut and locked archives give a sentence, not a stack', () => {
  const zip = zipSync({ 'a.csv': strToU8('Konto;Name;Betrag;Konto;Name;Betrag') })
  expect(() => unzipLimited(zip.slice(0, zip.length - 30), { budget: zipBudget() })).toThrow(ZipError)
  expect(() => unzipLimited(strToU8('PK kein Archiv'), { budget: zipBudget() })).toThrow(ZipError)
  const locked = zip.slice()
  const v = new DataView(locked.buffer)
  for (let i = 0; i < locked.length - 46; i++) if (v.getUint32(i, true) === 0x02014b50) v.setUint16(i + 8, 1, true)
  expect(() => unzipLimited(locked, { budget: zipBudget() })).toThrow('Kennwort')
})
