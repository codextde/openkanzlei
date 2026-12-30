import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { formatDate } from '../../../core/dates.ts'
import { indexXml, type Table, tableCsv } from '../../../core/exchange/gdpdu.ts'
import { type ZipEntry, zipFiles } from '../../../core/exchange/zip.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { openZip, zipBudget } from '../../../core/zip.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { limitedNote, readBytes, saveBytes } from '../files/service.ts'
import { verifyChain } from '../ledger/service.ts'
import { type AuditArea, auditAreas, auditDocuments, auditTables, documentPath } from './auditTables.ts'
import type { Note } from './exportDatev.ts'
import { count } from './settings.ts'
import { dlsFiles, dlsListing, type DlsYear, planDls } from './wageTax.ts'

export interface AuditExport {
  fiscalYearId: number
  from: string
  to: string
  areas: AuditArea[]
  /** Put the files into the package too. */
  files: boolean
}
export const dtdName = 'gdpdu-01-09-2004.dtd'
export const dtdPath = join(import.meta.dir, `../../../data/formats/${dtdName}`)

export function planAudit(db: Db, client: Client, o: AuditExport): { fy: FiscalYear; tables: Table[]; notes: Note[]; wages: DlsYear[] } {
  const fy = fiscalYear(db, client.id, o.fiscalYearId)
  if (o.from < fy.start || o.to > fy.end || o.to < o.from) throw new AppError('Der Zeitraum muss im Wirtschaftsjahr liegen.', 'from')
  if (!o.areas.length) throw new AppError('Bitte wählen, welche Daten in das Paket sollen.')
  const tables = auditTables(db, client, { fy, from: o.from, to: o.to, areas: o.areas })
  const notes: Note[] = []
  const open = db.all<{ id: number }>('SELECT id FROM entries WHERE clientId = ? AND fiscalYearId = ? AND date >= ? AND date <= ? AND journalNo IS NULL', [client.id, fy.id, o.from, o.to]).map((e) => e.id)
  if (open.length) notes.push({ level: 'warn', text: `${count(open.length, 'Buchung ist', 'Buchungen sind')} noch nicht festgeschrieben. Vor der Übergabe bitte die Stapel festschreiben.`, entryIds: open.slice(0, 500) })
  const chain = verifyChain(db, client.id, fy.id)
  if (chain.brokenAt !== null) notes.push({ level: 'bad', text: `Die Prüfsummenkette bricht bei Journalnummer ${chain.brokenAt}. Bitte zuerst klären, bevor etwas übergeben wird.` })
  else if (chain.checked) notes.push({ level: 'plain', text: `Die Prüfsummen von ${count(chain.checked, 'festgeschriebenen Buchung', 'festgeschriebenen Buchungen')} sind in Ordnung, die Journalnummern lückenlos.` })
  const lines = tables.find((t) => t.name === 'Buchungszeilen')
  if (lines) {
    const [debit, credit] = [sum(lines.rows.map((r) => r.debit)), sum(lines.rows.map((r) => r.credit))]
    notes.push(debit === credit ? { level: 'plain', text: `Soll und Haben sind gleich: ${formatEuro(debit)}.` } : { level: 'bad', text: `Soll (${formatEuro(debit)}) und Haben (${formatEuro(credit)}) sind nicht gleich.` })
  }
  const wages = o.areas.includes('payroll') ? [...new Set([Number(o.from.slice(0, 4)), Number(o.to.slice(0, 4))])].flatMap((y) => planDls(db, client, y) ?? []) : []
  notes.push(...wages.flatMap((p) => p.notes))
  const hidden = o.areas.includes('documents') || o.files ? auditDocuments(db, client.id, { fy, from: o.from, to: o.to }, true).length : 0
  if (hidden) notes.push({ level: 'warn', text: limitedNote(hidden) })
  const empty = o.areas.filter((a) => a !== 'books' && !tables.some((t) => files[a].includes(t.file)))
  if (empty.length) notes.push({ level: 'plain', text: `Ohne Daten in diesem Zeitraum: ${empty.map((a) => auditAreas[a]).join(', ')}.` })
  return { fy, tables, notes, wages }
}
const files: Record<AuditArea, string[]> = { books: ['buchungen.csv'], partners: ['personen.csv'], items: ['offene_posten.csv'], assets: ['anlagen.csv', 'anlagenspiegel.csv'], cash: ['kassenbuch.csv'], documents: ['belege.csv'], payroll: ['lohnabrechnungen.csv'], log: ['protokoll.csv'] }

export function runAudit(db: Db, client: Client, o: AuditExport, userId: number): { id: number } {
  const { fy, tables, notes, wages } = planAudit(db, client, o)
  if (!tables.length) throw new AppError('In diesem Zeitraum gibt es keine Daten.')
  if (notes.some((n) => n.level === 'bad')) throw new AppError(notes.find((n) => n.level === 'bad')!.text)
  const title = `${client.name}, Wirtschaftsjahr ${fy.name}`
  const index = indexXml({ name: client.name, location: [client.zip, client.city].filter(Boolean).join(' '), comment: `Datenträgerüberlassung nach § 147 Abs. 6 AO, erstellt mit OpenKanzlei. Steuernummer ${client.taxNumber ?? 'nicht hinterlegt'}` }, title, o, tables)
  const pack: Record<string, Uint8Array> = { 'index.xml': new TextEncoder().encode(index), [dtdName]: new Uint8Array(readFileSync(dtdPath)) }
  for (const t of tables) pack[t.file] = tableCsv(t)
  for (const plan of wages) Object.assign(pack, dlsFiles(client, plan))
  const documents = o.files ? auditDocuments(db, client.id, { fy, from: o.from, to: o.to }) : []
  const id = db.insert('exchangeExports', {
    clientId: client.id, fiscalYearId: fy.id, kind: 'z3', name: `GoBD_${client.number}_${o.from}_${o.to}.zip`, options: JSON.stringify(o), notes: JSON.stringify(notes),
    files: JSON.stringify([...tables.map((t) => ({ name: t.file, title: t.name, about: t.about, rows: t.rows.length })), ...wages.map(dlsListing), ...(documents.length ? [{ name: 'belege/', title: 'Dateien', about: 'Belege als Dateien', rows: documents.length, ids: documents.map((d) => d.id) }] : [])]),
    count: sum(tables.map((t) => t.rows.length)), total: 0, sha: saveBytes(db, zipFiles(pack)), createdAt: new Date().toISOString(), createdBy: userId,
  })
  return { id }
}

/** The stored tables, then the files one by one. */
export function* auditEntries(db: Db, clientId: number, sha: string, documentIds: number[]): Generator<ZipEntry> {
  for (const f of openZip(readBytes(db, sha), { budget: zipBudget(4000) })) yield { name: f.name, bytes: f.bytes }
  for (const id of documentIds) {
    const d = db.one<{ id: number; name: string; sha: string }>('SELECT id, name, sha FROM documents WHERE id = ? AND clientId = ?', [id, clientId])
    if (d) yield { name: documentPath(d), bytes: () => readBytes(db, d.sha) }
  }
}
export const auditPeriod = (o: Pick<AuditExport, 'from' | 'to'>): string => `${formatDate(o.from)} bis ${formatDate(o.to)}`
