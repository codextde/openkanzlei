import { readFileSync } from 'node:fs'
import pack from '../../../../package.json' with { type: 'json' }
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { indexXml, tableCsv } from '../../../core/exchange/gdpdu.ts'
import { zipFiles } from '../../../core/exchange/zip.ts'
import { type DlsBook, logbookDls, logbookTables, noPapers } from '../../../core/hr/logbookDls.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { dtdName, dtdPath } from '../exchange/taxAudit.ts'
import { employee } from '../payroll/service.ts'
import { currentDrives, vehicles } from './drives.ts'

/** Files of the DLS-Fahrtenbuch for one calendar year, with the index.xml the auditor's program reads. */
export function logbookPackage(db: Db, client: Client, year: number): Uint8Array {
  if (year < logbookDls.from) throw new AppError(`Die digitale Schnittstelle für Fahrtenbücher gilt ab ${logbookDls.from}.`)
  const books = vehicles(db, client.id).flatMap((v): DlsBook[] => {
    const drives = currentDrives(db, v.id).filter((d) => !d.cancelled && d.date.startsWith(`${year}-`))
    if (!drives.length) return []
    const e = v.employeeId ? employee(db, client.id, v.employeeId, `${year}-12-31`) : null
    return [{ plate: v.plate, name: v.name, papers: { ...noPapers, ...v.papers }, drives, driver: e && { number: e.number, taxId: e.taxIdNumber, title: e.title, firstName: e.firstName, lastName: e.lastName, birthDate: e.birthDate, street: e.street, zip: e.zip, city: e.city, country: e.country, start: e.start } }]
  })
  if (!books.length) throw new AppError(`Für ${year} gibt es keine Fahrten.`)
  const tables = logbookTables(year, { taxNumber: elsterTaxNumber(client.taxNumber, client.state, client.taxOffice), name: client.name, street: client.street, zip: client.zip, city: client.city }, books, pack.version)
  const supplier = { name: client.name, location: [client.zip, client.city].filter(Boolean).join(' '), comment: `Digitale LohnSchnittstelle Fahrtenbuch ${logbookDls.version}, erstellt mit OpenKanzlei` }
  const files: Record<string, Uint8Array> = { 'index.xml': new TextEncoder().encode(indexXml(supplier, `Fahrtenbuch ${year}`, { from: `${year}-01-01`, to: `${year}-12-31` }, tables, logbookDls.version)), [dtdName]: new Uint8Array(readFileSync(dtdPath)) }
  for (const t of tables) files[t.file] = tableCsv(t)
  return zipFiles(files)
}
