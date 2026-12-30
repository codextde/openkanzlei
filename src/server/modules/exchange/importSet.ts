import { sortTables } from '../../../core/exchange/csvMaster.ts'
import type { CsvSheet } from '../../../core/exchange/csvTable.ts'
import { findFile, type GdpduTable, readIndex, readTable } from '../../../core/exchange/gdpduRead.ts'
import { FormatError } from '../../../core/exchange/text.ts'
import type { ZipFile } from '../../../core/zip.ts'
import type { Db } from '../../db.ts'
import { saveBytes } from '../files/service.ts'
import { type Found, tableInfo } from './importFile.ts'

/** Where the description of a table is, and what it says about the whole set. */
export interface Described {
  /** The stored index.xml. */
  index: string
  url: string
  name: string
  supplier: string
  /** Written by this program, so tax keys mean the same. */
  own: boolean
  from: string | null
  to: string | null
}

/** One data set after the Beschreibungsstandard: every table it describes, and what of it is taken over. */
export function readSet(db: Db, content: ZipFile[], file: ZipFile, taken: Set<string>): Found[] {
  const bytes = file.bytes()
  const index = saveBytes(db, bytes)
  const nothing = (name: string, why: string, gobd?: Described): Found => ({ name, sha: index, kind: 'unknown', info: { why, gobd }, sort: '' })
  let set: ReturnType<typeof readIndex>
  try {
    set = readIndex(bytes)
  } catch (error) {
    if (error instanceof FormatError) return [nothing(file.name, error.message)]
    throw error
  }
  const names = content.map((f) => f.name)
  const missing: Found[] = []
  const tables: { t: GdpduTable; gobd: Described; sha: string; name: string; sheet: CsvSheet }[] = []
  for (const t of set.tables) {
    const gobd: Described = { index, url: t.url, name: t.name, supplier: set.supplier.name, own: /OpenKanzlei/.test(set.supplier.comment), from: t.from, to: t.to }
    const path = findFile(names, file.name, t.url)
    if (!path) {
      missing.push(nothing(t.url, 'Steht in der index.xml, die Datei dazu fehlt im Archiv.', gobd))
      continue
    }
    taken.add(path)
    const data = content.find((f) => f.name === path)!.bytes()
    tables.push({ t, gobd, name: path.split('/').at(-1)!.slice(0, 200), sha: saveBytes(db, data), sheet: readTable(t, data) })
  }
  const sorted = sortTables(tables.map(({ t, sheet }) => ({ name: t.name, sheet })))
  // Payroll tables and the like come with an index of their own; one line for all of them is enough.
  if (tables.length && sorted.flat().every((s) => s.kind === 'unknown') && file.name.split('/').length > 1 && names.some((n) => /^index\.xml$/i.test(n))) return [...missing, nothing(file.name, 'Dieser Teil enthält weder Buchungen noch Konten und wird nicht gebraucht.')]
  return [...missing, ...tables.flatMap(({ gobd, sha, name, sheet }, n) => sorted[n]!.map(({ kind, why }): Found => ({ name, sha, kind, info: { ...tableInfo(sheet), gobd, why }, sort: gobd.from ?? '' })))]
}
