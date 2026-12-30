import { z } from 'zod'
import { makeDate, today, year as yearOf } from '../../../core/dates.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { type Cbcr, cbcrFile, cbcrProblems, type CbcrSent, emptyCbcr } from '../../../core/tax/reliefs/cbcr.ts'
import { type Dac6, dac6File, dac6Problems, emptyDac6 } from '../../../core/tax/reliefs/dac6.ts'
import { emptySetup, type IntrastatSetup } from '../../../core/tax/reliefs/intrastat.ts'
import { emptyMatrix, type FromBooks, type Matrix, subjectOf } from '../../../core/tax/reliefs/matrix.ts'
import { emptyMinimumTax, type MinimumTax } from '../../../core/tax/reliefs/minimumTax.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, zId } from '../../module.ts'
import { fiscalYears } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { requireStaff } from '../portal/service.ts'
import { placeOf } from '../practice/plan.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { zCbcr, zDac6, zIntrastat, zMatrix, zMinimumTax } from './shapes.ts'

export interface ReportData {
  cbcr: Cbcr
  dac6: Dac6
  matrix: Matrix
  mintax: MinimumTax
  intrastat: IntrastatSetup & { filed: Record<string, string> }
}
export type ReportKind = keyof ReportData
const shapes: { [K in ReportKind]: z.ZodType<ReportData[K]> } = { cbcr: zCbcr, dac6: zDac6, matrix: zMatrix, mintax: zMinimumTax, intrastat: zIntrastat }
export const zKind = z.enum(['cbcr', 'dac6', 'matrix', 'mintax', 'intrastat'])
/** The setup of Intrastat holds for all years. */
export const zReportYear = z.number().int().min(0).max(2100)

/** Date and time in Germany without offset, as the schemas want it. */
export const stamp = (): string => berlin.format(new Date()).replace(' ', 'T')
const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'medium' })
/** Twelve digits: the number of the tax office's scheme for all states without the fixed zero. */
const federalNumber = (c: Client) => elsterTaxNumber(c.taxNumber, c.state)?.replace(/^(\d{4})0/, '$1') ?? ''

export const fiscalYearOf = (db: Db, clientId: number, year: number) => {
  const fy = fiscalYears(db, clientId).find((f) => yearOf(f.end) === year)
  return { start: fy?.start ?? makeDate(year, 1, 1), end: fy?.end ?? makeDate(year, 12, 31) }
}
function fresh<K extends ReportKind>(db: Db, c: Client, kind: K, year: number): ReportData[K] {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const own = { name: c.name, street: c.street ?? '', zip: c.zip ?? '', city: c.city ?? '' }
  const all: { [K in ReportKind]: () => ReportData[K] } = {
    cbcr: () => ({ ...emptyCbcr(fiscalYearOf(db, c.id, year).start, fiscalYearOf(db, c.id, year).end), group: c.name, sender: firm.name, entity: { ...own, taxNumber: federalNumber(c) } }),
    dac6: () => { const d = emptyDac6(); return { ...d, discloser: { ...d.discloser, name: firm.name, street: firm.street ?? '', zip: firm.zip ?? '', city: firm.city ?? '', tin: firm.taxNumber ?? '' } } },
    matrix: emptyMatrix,
    mintax: () => { const m = emptyMinimumTax(year); return { ...m, head: { ...m.head, ...own, taxNumber: c.taxNumber ?? '' }, contact: { name: firm.owner ?? firm.name, phone: firm.phone ?? '', email: firm.email ?? '' } } },
    intrastat: () => ({ ...emptySetup(c.state), taxNumber: c.taxNumber ?? '', phone: firm.phone ?? '', email: firm.email ?? '', filed: {} }),
  }
  return all[kind]()
}

interface Row {
  id: number
  year: number
  kind: ReportKind
  data: string
  version: number
}
export interface DutyFile {
  id: number
  seq: number
  name: string
  createdAt: string
}
export interface Report<K extends ReportKind = ReportKind> {
  id: number | null
  year: number
  kind: K
  version: number
  data: ReportData[K]
  files: DutyFile[]
}
export function loadReport<K extends ReportKind>(db: Db, c: Client, kind: K, year: number, id?: number | null): Report<K> {
  // An arrangement is reported one by one, everything else once a year.
  const row = kind === 'dac6' && !id ? null
    : db.one<Row>(`SELECT id, year, kind, data, version FROM dutyReports WHERE clientId = $clientId AND kind = $kind AND ${id ? 'id = $id' : 'year = $year'}`, { clientId: c.id, kind, ...(id ? { id } : { year }) })
  if (id && !row) throw new AppError('Diese Meldung gibt es nicht.', undefined, 404)
  if (!row) return { id: null, year, kind, version: 0, data: fresh(db, c, kind, year), files: [] }
  return { ...row, kind, data: JSON.parse(row.data) as ReportData[K], files: db.all<DutyFile>('SELECT id, seq, name, createdAt FROM dutyFiles WHERE reportId = ? ORDER BY seq DESC', [row.id]) }
}

export function saveReport<K extends ReportKind>(db: Db, c: Client, i: { kind: K; year: number; id: number | null; version: number; data: unknown }, userId: number | null): { id: number; version: number } {
  const parsed = shapes[i.kind].safeParse(i.data)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    throw new AppError(`Eine Eingabe passt nicht: ${issue.message} (${issue.path.join('.')}).`, String(issue.path.at(-1) ?? ''))
  }
  const now = loadReport(db, c, i.kind, i.year, i.id)
  if (now.version !== i.version) throw new AppError('Jemand anderes hat die Angaben inzwischen geändert. Laden Sie die Seite neu.')
  const row = { data: JSON.stringify(parsed.data), version: now.version + 1, updatedAt: new Date().toISOString(), updatedBy: userId }
  if (now.id) db.update('dutyReports', now.id, row)
  return { id: now.id ?? db.insert('dutyReports', { ...row, clientId: c.id, kind: i.kind, year: i.year }), version: row.version }
}

export const problemsOf = (r: Report): string[] => (r.kind === 'cbcr' ? cbcrProblems(r.data as Cbcr) : r.kind === 'dac6' ? dac6Problems(r.data as Dac6) : [])
/** Writes the file for the portal and keeps what was sent: a later file reports only what changed. */
export function makeFile(db: Db, c: Client, kind: 'cbcr' | 'dac6', id: number, userId: number | null): number {
  const r = loadReport(db, c, kind, 0, id)
  const problems = problemsOf(r)
  if (problems.length) throw new AppError(`Es fehlt noch: ${problems.slice(0, 3).join('; ')}.`)
  const last = db.one<{ seq: number; sent: string | null }>('SELECT seq, sent FROM dutyFiles WHERE reportId = ? ORDER BY seq DESC LIMIT 1', [id])
  const seq = (last?.seq ?? 0) + 1
  let file: { xml: string; name: string; sent: unknown }
  if (kind === 'cbcr') {
    const before = json<CbcrSent | null>(last?.sent, null)
    if (before && JSON.stringify(before.report) === JSON.stringify(r.data)) throw new AppError('Seit der letzten Datei hat sich nichts geändert.')
    const { xml, sent } = cbcrFile(r.data as Cbcr, seq, stamp(), before)
    file = { xml, sent, name: `CbCR ${r.year} ${seq}.xml` }
  } else {
    // The message number needs to be new for the account: day and time.
    const now = stamp()
    const { xml, reference } = dac6File(r.data as Dac6, Number(now.slice(11).replaceAll(':', '')), now)
    file = { xml, sent: null, name: `${reference}.xml` }
  }
  return db.insert('dutyFiles', { clientId: c.id, reportId: id, seq, name: file.name, content: file.xml, sent: file.sent ? JSON.stringify(file.sent) : null, createdAt: new Date().toISOString(), createdBy: userId })
}

/** What partners abroad were billed or billed themselves, by account of the profit and loss statement and purchases of assets. */
export function matrixPartners(db: Db, c: Client, year: number): { id: number; name: string; state: string; rows: FromBooks[] }[] {
  const { start, end } = fiscalYearOf(db, c.id, year)
  const chart = getChart(db, c)
  const found = db.all<{ id: number; name: string; country: string; account: string; base: number; amount: number }>(
    `SELECT a.id, a.name, a.country, p.account, MAX(p.vatRole = 'base') AS base, SUM(p.debit - p.credit) AS amount
     FROM postings p JOIN entries e ON e.id = p.entryId JOIN partners a ON a.clientId = p.clientId AND a.account IN (e.account, e.contra)
     WHERE p.clientId = $clientId AND p.date BETWEEN $start AND $end AND p.phase = 'run' AND p.book IN ('all','hgb') AND a.country <> 'DE' AND p.account <> a.account
     GROUP BY a.id, p.account HAVING amount <> 0 ORDER BY a.name, p.account`, { clientId: c.id, start, end })
  const out = new Map<number, { id: number; name: string; state: string; rows: FromBooks[] }>()
  for (const f of found) {
    const account = chart.get(f.account)
    if (!account || !(['revenue', 'expense'].includes(account.kind) || (account.kind === 'asset' && f.base))) continue
    const partner = out.get(f.id) ?? { id: f.id, name: f.name, state: f.country, rows: [] }
    partner.rows.push({ partnerId: f.id, account: f.account, subject: account.kind === 'asset' ? 'asset' : subjectOf(account.name), detail: account.name, partner: f.name, state: f.country, side: account.kind === 'revenue' ? 'renders' : 'receives', price: account.kind === 'revenue' ? -f.amount : f.amount })
    out.set(f.id, partner)
  }
  return [...out.values()]
}

const zNew = { kind: zKind, year: zReportYear, id: zId.nullable() }
export const reportApi = {
  dutyReport: client('steuern:read', zNew, (c, i) => {
    requireStaff(c.user)
    const report = loadReport(c.db, c.client, i.kind, i.year, i.id)
    return { ...report, data: report.data as unknown, period: fiscalYearOf(c.db, c.clientId, i.year || yearOf(today())), place: placeOf(c.db, c.clientId), partners: i.kind === 'matrix' ? matrixPartners(c.db, c.client, i.year) : [] }
  }),
  arrangements: client('steuern:read', {}, (c) => {
    requireStaff(c.user)
    return c.db.all<{ id: number; year: number; data: string; files: number; updatedAt: string }>(
      "SELECT id, year, data, updatedAt, (SELECT COUNT(*) FROM dutyFiles f WHERE f.reportId = r.id) AS files FROM dutyReports r WHERE clientId = ? AND kind = 'dac6' ORDER BY id DESC", [c.clientId],
    ).map(({ data, ...r }) => { const d = JSON.parse(data) as Dac6; return { ...r, name: d.name, implementedOn: d.implementedOn, role: d.role } })
  }),
  saveDutyReport: client('steuern:write', { ...zNew, version: z.number().int().min(0), data: z.unknown() }, (c, i) => {
    requireStaff(c.user)
    const saved = c.db.tx(() => saveReport(c.db, c.client, i, c.user.id))
    c.audit('update', 'dutyReport', saved.id, { kind: i.kind, year: i.year })
    return saved
  }),
  removeDutyReport: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const row = c.db.one<{ kind: string }>('SELECT kind FROM dutyReports WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!row) throw new AppError('Diese Meldung gibt es nicht.', undefined, 404)
    if (c.db.value('SELECT 1 FROM dutyFiles WHERE reportId = ?', [i.id])) throw new AppError('Zu dieser Meldung gibt es schon eine Datei für das BZSt.')
    c.db.run('DELETE FROM dutyReports WHERE id = ?', [i.id])
    c.audit('delete', 'dutyReport', i.id, { kind: row.kind })
  }),
  makeDutyFile: client('steuern:write', { kind: z.enum(['cbcr', 'dac6']), id: zId }, (c, i) => {
    requireStaff(c.user)
    const id = c.db.tx(() => makeFile(c.db, c.client, i.kind, i.id, c.user.id))
    c.audit('export', 'dutyReport', i.id, { file: id })
    return { id }
  }),
  /** Only the last one, when the portal refused it: every later file builds on the one before. */
  dropDutyFile: client('steuern:write', { id: zId }, (c, i) => {
    requireStaff(c.user)
    const file = c.db.one<{ reportId: number; seq: number }>('SELECT reportId, seq FROM dutyFiles WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    if (!file) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
    if (c.db.value('SELECT 1 FROM dutyFiles WHERE reportId = ? AND seq > ?', [file.reportId, file.seq])) throw new AppError('Nur die letzte Datei lässt sich verwerfen.')
    c.db.run('DELETE FROM dutyFiles WHERE id = ?', [i.id])
    c.audit('delete', 'dutyFile', file.reportId, { seq: file.seq })
  }),
}
