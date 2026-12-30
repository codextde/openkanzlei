import { expect, test } from 'bun:test'
import { crc32, deflateRawSync } from 'node:zlib'
import { unzipSync, type Zippable, zipSync } from 'fflate'
import { readUpload } from '../../src/server/modules/cash/upload.ts'

const text = (s: string) => new TextEncoder().encode(s)
const key = 'Z_KASSE_ID;Z_ERSTELLUNG;Z_NR'
const small = {
  'cashpointclosing.csv': text(`${key};Z_BUCHUNGSTAG\nK;2026-12-01T20:00:00Z;1;2026-12-01\n`), 'businesscases.csv': text(`${key};GV_TYP\n`), 'payment.csv': text(`${key};ZAHLART_TYP\n`),
  'transactions.csv': text(`${key};BON_ID;BON_NR\n`), 'lines.csv': text(`${key};BON_ID\n`),
}
/** A file of that size that hardly takes room in the archive. */
const blown = (head: string, row: string, megabytes: number) => {
  const bytes = Buffer.alloc(megabytes * 1e6, row)
  bytes.write(head)
  return new Uint8Array(bytes)
}
/** Packed by zlib, as fflate needs up to a minute for 400 MB: stored as it is, then the headers say what is really inside. */
const upload = (files: Record<string, Uint8Array>) => {
  const packed = Object.entries(files).map(([name, bytes]) => ({ name, size: bytes.length, crc: crc32(bytes), bytes: deflateRawSync(bytes) }))
  const zip = Buffer.from(zipSync({ ...small, ...Object.fromEntries(packed.map((f) => [f.name, [f.bytes, { level: 0 }] as const])) } as Zippable))
  for (const f of packed) for (let at = zip.indexOf(f.name); at >= 0; at = zip.indexOf(f.name, at + 1)) {
    const method = at >= 30 && zip.readUInt32LE(at - 30) === 0x04034b50 ? at - 22 : at >= 46 && zip.readUInt32LE(at - 46) === 0x02014b50 ? at - 36 : null
    if (method === null) continue
    zip.writeUInt16LE(8, method)
    zip.writeUInt32LE(f.crc, method + 6)
    zip.writeUInt32LE(f.size, method + 14)
  }
  return [{ name: 'kasse.zip', bytes: new Uint8Array(zip) }]
}
/** The server does nothing else meanwhile, so the refusal has to come at once. */
const quick = (run: () => unknown): number => {
  const start = performance.now()
  expect(run).toThrow(/größer als|zu viele Zeilen/)
  return performance.now() - start
}

test('a small archive that unpacks to 400 MB is refused, whatever it hides in (CWE-409)', () => {
  for (const [name, row] of [['cashpointclosing.csv', '1;2;3;4;5\n'], ['businesscases.csv', ';;;;\n'], ['index.xml', '<a></a>\n'], ['transactions.csv', 'K;2026-12-01T20:00:00Z;1;4\n']] as const) {
    const files = upload({ [name]: blown(`${key};GV_TYP\n`, row, 400) })
    expect(files[0]!.bytes.length).toBeLessThan(2_000_000)
    expect(quick(() => { for (const _ of readUpload(files).exports[0]!.receipts()); })).toBeLessThan(2_000)
  }
}, 60_000)

test('the archives made here are real ones', () => {
  const lines = blown(`${key};GV_TYP\n`, 'K;2026-12-01T20:00:00Z;1;4\n', 1)
  const files = unzipSync(upload({ 'businesscases.csv': lines, 'index.xml': lines })[0]!.bytes)
  expect(Object.keys(files).sort()).toEqual([...Object.keys(small), 'index.xml'].sort())
  expect([files['businesscases.csv'], files['index.xml'], files['payment.csv']].map((f) => Buffer.from(f!).equals(lines))).toEqual([true, true, false])
})

test('tables with a few rows per closing and a single closing have a limit of rows', () => {
  expect(quick(() => readUpload(upload({ 'businesscases.csv': blown(`${key};GV_TYP\n`, ';;;;\n', 15) })))).toBeLessThan(3_000)
  expect(quick(() => { for (const _ of readUpload(upload({ 'lines.csv': blown(`${key};BON_ID\n`, 'K;2026-12-01T20:00:00Z;1;4\n', 40), 'transactions.csv': text(`${key};BON_ID;BON_NR\nK;2026-12-01T20:00:00Z;1;4;1\n`) })).exports[0]!.receipts()); })).toBeLessThan(5_000)
}, 60_000)
