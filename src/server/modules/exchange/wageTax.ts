import { readFileSync } from 'node:fs'
import pack from '../../../../package.json' with { type: 'json' }
import { elsterTaxNumber, taxOffice } from '../../../core/elster/taxnumber.ts'
import { type DlsEmployer, dlsTables, dlsVersion, type PaidSlip } from '../../../core/exchange/dls.ts'
import { indexXml, type Table, tableCsv } from '../../../core/exchange/gdpdu.ts'
import { zipFiles } from '../../../core/exchange/zip.ts'
import { sum } from '../../../core/money.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { saveBytes } from '../files/service.ts'
import { changes, lockedSlips, recordAt } from '../payroll/service.ts'
import { payrollSettings } from '../payroll/settings.ts'
import type { Note } from './exportDatev.ts'
import { dtdName, dtdPath } from './taxAudit.ts'

/** Digitale LohnSchnittstelle (§ 41 Abs. 1 Satz 7 EStG): one folder for each calendar year, as the tax administration describes it. */

export const dlsFolder = (year: number): string => `lohn_dls_${year}/`
export const isPayrollFile = (name: string): boolean => name === 'lohnabrechnungen.csv' || name.startsWith('lohn_dls_')

/** Calendar years with locked pay slips, newest first. */
export const dlsYears = (db: Db, clientId: number): number[] =>
  db.all<{ y: string }>("SELECT DISTINCT substr(s.payMonth, 1, 4) AS y FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.clientId = ? AND r.status = 'locked' ORDER BY y DESC", [clientId]).map((r) => Number(r.y))

export interface DlsYear {
  year: number
  tables: Table[]
  notes: Note[]
}
export function planDls(db: Db, client: Client, year: number): DlsYear | null {
  const settings = payrollSettings(client)
  const histories = new Map<number, ReturnType<typeof changes>>()
  const rows = lockedSlips(db, client.id, `${year - 1}-01`, `${year + 1}-12`).map(({ lockedAt, ...r }): PaidSlip => {
    if (!histories.has(r.employeeId)) histories.set(r.employeeId, changes(db, r.employeeId))
    const all = histories.get(r.employeeId)!
    // What was entered after the lock was not known then.
    const known = all.filter((c) => c.createdAt <= lockedAt)
    return { ...r, record: recordAt(known.length ? known : all, `${r.month}-28`) }
  })
  const office = taxOffice(client.taxOffice)
  const employer: DlsEmployer = {
    taxNumber: elsterTaxNumber(client.taxNumber, client.state, client.taxOffice), name: client.name, street: client.street, zip: client.zip, city: client.city, state: client.state, office: office ? { name: `Finanzamt ${office.name}`, nr: office.nr } : null, companyNumber: settings.companyNumber,
  }
  const tables = dlsTables({ year, rows, rhythm: settings.taxRhythm, employer, version: pack.version })
  const people = tables.find((t) => t.name === 'Arbeitnehmerstammdaten')!.rows as Record<string, unknown>[]
  if (!people.length) return null

  const notes: Note[] = []
  if (!employer.taxNumber) notes.push({ level: 'warn', text: 'Die Steuernummer des Mandanten fehlt oder passt nicht zum Bundesland (Stammdaten).' })
  if (!employer.office) notes.push({ level: 'warn', text: 'Das Finanzamt des Mandanten fehlt (Stammdaten).' })
  if (!employer.companyNumber) notes.push({ level: 'warn', text: 'Die Betriebsnummer fehlt (Einstellungen der Lohnabrechnung).' })
  const unnamed = new Set(people.filter((p) => !p.ID_Nr).map((p) => `${p.AN_Vorname} ${p.AN_Nachname}`))
  if (unnamed.size) notes.push({ level: 'warn', text: `Ohne Steuer-Identifikationsnummer: ${[...unnamed].join(', ')}.` })
  const open = db.value<number>("SELECT COUNT(*) FROM payRuns WHERE clientId = ? AND status = 'approved' AND substr(month, 1, 4) = ?", [client.id, String(year)])
  if (open) notes.push({ level: 'warn', text: `${year} gibt es freigegebene Abrechnungen, die noch nicht festgeschrieben sind. Sie fehlen in den Daten.` })
  return { year, tables, notes }
}

/** The files of one year with their own index.xml, ready for a package. */
export function dlsFiles(client: Client, plan: DlsYear): Record<string, Uint8Array> {
  const { year, tables } = plan
  const supplier = { name: client.name, location: [client.zip, client.city].filter(Boolean).join(' '), comment: `Digitale LohnSchnittstelle ${dlsVersion} (§ 41 Abs. 1 Satz 7 EStG, § 4 Abs. 2a LStDV), erstellt mit OpenKanzlei` }
  const index = indexXml(supplier, `Lohn ${year}`, { from: `${year}-01-01`, to: `${year}-12-31` }, tables, dlsVersion)
  const files: Record<string, Uint8Array> = { 'index.xml': new TextEncoder().encode(index), [dtdName]: new Uint8Array(readFileSync(dtdPath)) }
  for (const t of tables) files[t.file] = tableCsv(t)
  return Object.fromEntries(Object.entries(files).map(([name, bytes]) => [`${dlsFolder(year)}${name}`, bytes]))
}
export const dlsListing = (plan: DlsYear) => ({ name: dlsFolder(plan.year), title: `Digitale LohnSchnittstelle ${plan.year}`, about: `Lohnkonten nach der Beschreibung ${dlsVersion} des Bundeszentralamts für Steuern, sieben Tabellen mit eigener index.xml`, rows: sum(plan.tables.map((t) => t.rows.length)) })

export function runDls(db: Db, client: Client, years: number[], userId: number): { id: number } {
  const plans = [...new Set(years)].sort().flatMap((y) => planDls(db, client, y) ?? [])
  if (!plans.length) throw new AppError('In diesen Jahren gibt es keine festgeschriebene Lohnabrechnung.')
  const listing = plans.map(dlsListing)
  const [first, last] = [plans[0]!.year, plans.at(-1)!.year]
  const id = db.insert('exchangeExports', {
    clientId: client.id, kind: 'z3', name: `DLS_${client.number}_${first === last ? first : `${first}-${last}`}.zip`, options: JSON.stringify({ from: `${first}-01-01`, to: `${last}-12-31`, dls: plans.map((p) => p.year) }), notes: JSON.stringify(plans.flatMap((p) => p.notes)),
    files: JSON.stringify(listing), count: sum(listing.map((l) => l.rows)), total: 0, sha: saveBytes(db, zipFiles(Object.assign({}, ...plans.map((p) => dlsFiles(client, p))))), createdAt: new Date().toISOString(), createdBy: userId,
  })
  return { id }
}
