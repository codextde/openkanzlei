import { zipSync } from 'fflate'
import { isDfka, openDfka } from '../../../core/cash/dfka.ts'
import { isDsfinvk, openDsfinvk } from '../../../core/cash/dsfinvk.ts'
import { TillError, type TillExport } from '../../../core/cash/export.ts'
import { isTar, TseError } from '../../../core/cash/tse/tar.ts'
import { isZip, openZip, type ZipBudget, zipBudget, ZipError } from '../../../core/zip.ts'
import { AppError } from '../../module.ts'

export interface ImportFile {
  name: string
  bytes: Uint8Array
}
export interface Upload {
  exports: TillExport[]
  /** TAR archives of security devices. */
  devices: { name: string; bytes: () => Uint8Array }[]
}
interface Entry {
  /** With folders. */
  name: string
  bytes: () => Uint8Array
}

const wanted = /\.(csv|xml|json|zip|tar|\d{3})$/i
/** The year of a busy till unpacks to several hundred megabytes, its tables to ten or twenty times the archive. A hundred times means harm. */
const budgetFor = (files: ImportFile[]) => zipBudget(Math.min(3000, 50 + Math.ceil(files.reduce((n, f) => n + f.bytes.length, 0) / 10_000)), 100_000)
const megabyte = 1024 * 1024
/** Files with a few rows per closing are read into memory at once, those with the receipts row by row. */
const perFile = (name: string): number => (/(^|\/)(index\.xml|(cashpointclosing|businesscases|payment|cash_per_currency|location|cashregister|slaves|pa|vat|tse)\.csv)$/i.test(name) ? 20 * megabyte : /\.json$/i.test(name) ? 60 * megabyte : Number.POSITIVE_INFINITY)

function entriesOf(name: string, bytes: Uint8Array, budget: ZipBudget, depth = 0): Entry[] {
  if (!isZip(bytes)) return [{ name, bytes: () => bytes }]
  const inside = openZip(bytes, { budget, perFile, accept: (n) => wanted.test(n) })
  return inside.flatMap((f) => (/\.zip$/i.test(f.name) && depth < 2 ? entriesOf(f.name, f.bytes(), budget, depth + 1).map((e) => ({ ...e, name: `${f.name}/${e.name}` })) : [f]))
}
const folderOf = (name: string) => name.slice(0, name.lastIndexOf('/') + 1)
const short = (name: string) => name.slice(name.lastIndexOf('/') + 1)

/** Finds out by itself what was sent: DSFinV-K, DFKA taxonomy, exports of a TSE, alone or together in one archive. */
export function readUpload(files: ImportFile[]): Upload {
  return readable(() => {
    const budget = budgetFor(files)
    const entries = files.flatMap((f) => entriesOf(f.name, f.bytes, budget))
    const tables = [...Map.groupBy(entries.filter((e) => /\.(csv|xml)$/i.test(e.name)), (e) => folderOf(e.name)).values()].map((list) => new Map(list.map((e) => [short(e.name), e.bytes])))
    const json = entries.filter((e) => /\.json$/i.test(e.name) && isDfka(e.bytes()))
    // Large archives come in parts: export.tar.001, export.tar.002 …
    const parts = [...Map.groupBy(entries.filter((e) => /\.tar(\.\d{3})?$/i.test(e.name) || (files.some((f) => f.name === e.name) && isTar(e.bytes()))), (e) => e.name.replace(/\.\d{3}$/, ''))]
    const known = tables.filter((t) => isDsfinvk(t.keys()))
    const upload: Upload = {
      exports: [...known.map(openDsfinvk), ...(json.length ? [openDfka(json.map((e) => e.bytes))] : [])],
      devices: parts.map(([name, list]) => ({ name: short(name), bytes: () => (list.length === 1 ? list[0]!.bytes() : Buffer.concat(list.sort((a, b) => a.name.localeCompare(b.name)).map((e) => e.bytes()))) })),
    }
    if (!upload.exports.length && !upload.devices.length) {
      // Some of the CSV files, but not the ones with the closings.
      if (tables.length) openDsfinvk(tables[0]!)
      throw new AppError('Darin stecken keine Kassendaten. Lesbar sind DSFinV-K (ZIP oder alle CSV-Dateien), DFKA-Taxonomie (JSON) und der TAR-Export einer TSE.')
    }
    if (upload.exports.length && !upload.exports.some((e) => e.closings.length)) throw new AppError('Der Export enthält keinen Kassenabschluss.')
    return upload
  })
}

/** Everything that can go wrong inside a file sent from outside becomes a sentence. */
export function readable<T>(read: () => T): T {
  try {
    return read()
  } catch (error) {
    if (error instanceof TillError || error instanceof TseError || error instanceof ZipError) throw new AppError(error.message)
    throw error
  }
}

/** What is kept: the file as it came, several files as one archive. */
export function originalOf(files: ImportFile[]): ImportFile & { mime: string } {
  const [file] = files
  if (files.length > 1) return { name: 'Kassendaten.zip', mime: 'application/zip', bytes: zipSync(Object.fromEntries(files.map((f) => [short(f.name), f.bytes]))) }
  const mime = isZip(file!.bytes) ? 'application/zip' : /\.json$/i.test(file!.name) ? 'application/json' : isTar(file!.bytes) ? 'application/x-tar' : 'text/plain'
  return { ...file!, mime }
}
