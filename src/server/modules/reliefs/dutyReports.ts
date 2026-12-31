import { z } from 'zod'
import { formatDate, makeDate, today, year as yearOf } from '../../../core/dates.ts'
import { elsterTaxNumber } from '../../../core/elster/taxnumber.ts'
import { emptyHolder, emptyOwners, emptyPerson, type OwnerReport } from '../../../core/tax/reliefs/beneficialOwners.ts'
import { type Cbcr, cbcrFile, cbcrProblems, type CbcrSent, emptyCbcr } from '../../../core/tax/reliefs/cbcr.ts'
import { type Dac6, dac6File, dac6Problems, emptyDac6 } from '../../../core/tax/reliefs/dac6.ts'
import { emptyForeign, type ForeignReport } from '../../../core/tax/reliefs/foreignHoldings.ts'
import { emptyGlobe, emptyGlobeState, type Globe } from '../../../core/tax/reliefs/globe.ts'
import { girFile, girInput, girProblems, type GirSent } from '../../../core/tax/reliefs/gir.ts'
import { emptySetup, type IntrastatSetup } from '../../../core/tax/reliefs/intrastat.ts'
import { emptyMatrix, type FromBooks, type Matrix, subjectOf } from '../../../core/tax/reliefs/matrix.ts'
import { emptyMinimumTax, type MinimumTax } from '../../../core/tax/reliefs/minimumTax.ts'
import { agreementFrom, emptyPlatform, nextPlatformFile, type Platform, platformFile, platformProblems, type PlatformSent } from '../../../core/tax/reliefs/platform.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, zId } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { fiscalYears } from '../clients/index.ts'
import { shareholders } from '../closing/service.ts'
import { getChart } from '../ledger/chart.ts'
import { requireStaff } from '../portal/service.ts'
import { placeOf } from '../practice/plan.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { globeUnits } from './globeBooks.ts'
import { zCbcr, zDac6, zForeign, zIntrastat, zMatrix, zMinimumTax, zOwners, zPlatform } from './shapes.ts'

export interface ReportData {
  cbcr: Cbcr
  dac6: Dac6
  matrix: Matrix
  mintax: MinimumTax
  intrastat: IntrastatSetup & { filed: Record<string, string> }
  platform: Platform
  foreign: ForeignReport
  owners: OwnerReport
}
export type ReportKind = keyof ReportData
export const shapes: { [K in ReportKind]: z.ZodType<ReportData[K]> } = { cbcr: zCbcr, dac6: zDac6, matrix: zMatrix, mintax: zMinimumTax, intrastat: zIntrastat, platform: zPlatform, foreign: zForeign, owners: zOwners }
export const zKind = z.enum(['cbcr', 'dac6', 'matrix', 'mintax', 'intrastat', 'platform', 'foreign', 'owners'])
/** 0 for what holds for all years: the setup of Intrastat and the beneficial owners. */
export const zReportYear = z.number().int().min(0).max(2100)

/** Date and time in Germany without offset, as the schemas want it. */
export const stamp = (): string => berlin.format(new Date()).replace(' ', 'T')
const berlin = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'medium' })
/** Twelve digits: the number of the tax office's scheme for all states without the fixed zero. */
const federalNumber = (c: Client) => elsterTaxNumber(c.taxNumber, c.state)?.replace(/^(\d{4})0/, '$1') ?? ''

/** Owners as the closing knows them; a share says nothing about votes or birthdays. */
function ownersFromMaster(db: Db, c: Client): OwnerReport {
  const all = shareholders(db, c.id, today()).filter((s) => s.role !== 'owner')
  const share = (s: { numerator: number; denominator: number }) => Math.round((s.numerator / s.denominator) * 1e6) / 1e4
  return {
    ...emptyOwners(),
    persons: all.filter((s) => s.person === 'natural').map((s, i) => ({ ...emptyPerson(`p${i + 1}`), first: s.firstName ?? '', name: s.name, city: s.city ?? '', capital: share(s), manager: s.manager })),
    holders: all.filter((s) => s.person !== 'natural').map((s, i) => ({ ...emptyHolder(`h${i + 1}`), name: s.name, capital: share(s) })),
  }
}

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
    platform: () => {
      // The states of the last report still count; the notice only adds to them or takes some away.
      const last = db.value<number>("SELECT max(year) FROM dutyReports WHERE clientId = ? AND kind = 'platform' AND year BETWEEN ? AND ?", [c.id, agreementFrom, year - 1])
      const { agreement, operator } = emptyPlatform()
      return { sellers: [], agreement: last ? loadReport(db, c, 'platform', last).data.agreement : agreement, operator: { ...operator, ...own, taxNumber: elsterTaxNumber(c.taxNumber, c.state) ?? '' } }
    },
    foreign: emptyForeign,
    owners: () => ownersFromMaster(db, c),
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
  // The full calculation of the minimum tax and the states with an agreement came later than the first reports.
  const data = { ...(kind === 'mintax' && { globe: emptyGlobe() }), ...(kind === 'platform' && { agreement: emptyPlatform().agreement }), ...readRow(`Meldung ${row.year}`, row, (r) => JSON.parse(r.data) as ReportData[K]) } as ReportData[K]
  return { ...row, kind, data, files: db.all<DutyFile>('SELECT id, seq, name, createdAt FROM dutyFiles WHERE reportId = ? ORDER BY seq DESC', [row.id]) }
}

export function saveReport<K extends ReportKind>(db: Db, c: Client, i: { kind: K; year: number; id: number | null; version: number; data: unknown }, userId: number | null): { id: number; version: number } {
  const parsed = shapes[i.kind].safeParse(i.data)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    throw new AppError(`Eine Eingabe passt nicht: ${issue.message} (${issue.path.join('.')}).`, String(issue.path.at(-1) ?? ''))
  }
  if (i.kind === 'platform' && i.year < agreementFrom && (parsed.data as Platform).agreement.states.length) throw new AppError(`Drittstaaten mit Abkommen zählen erst für Meldungen ab ${agreementFrom} (§ 29 PStTG).`, 'agreement')
  const now = loadReport(db, c, i.kind, i.year, i.id)
  if (now.version !== i.version) throw new AppError('Jemand anderes hat die Angaben inzwischen geändert. Laden Sie die Seite neu.')
  const row = { data: JSON.stringify(parsed.data), version: now.version + 1, updatedAt: new Date().toISOString(), updatedBy: userId }
  if (now.id) db.update('dutyReports', now.id, row)
  return { id: now.id ?? db.insert('dutyReports', { ...row, clientId: c.id, kind: i.kind, year: i.year }), version: row.version }
}

export const minimumTaxOf = (db: Db, c: Client, r: Report<'mintax'>) => { const { start, end } = fiscalYearOf(db, c.id, r.year); return girInput(r.data, start, end) }
const problemsOf = (db: Db, c: Client, r: Report): string[] => (r.kind === 'cbcr' ? cbcrProblems(r.data as Cbcr) : r.kind === 'dac6' ? dac6Problems(r.data as Dac6) : r.kind === 'mintax' ? girProblems(minimumTaxOf(db, c, r as Report<'mintax'>)) : r.kind === 'platform' ? platformProblems(r.data as Platform) : [])
/** Writes the file for the portal and keeps what was sent: a later file reports only what changed. */
const lastSent = (db: Db, reportId: number | null) => json<PlatformSent | null>(db.value<string>('SELECT sent FROM dutyFiles WHERE reportId = ? ORDER BY seq DESC LIMIT 1', [reportId]), null)
const platformFiles = { first: '', more: ' Ergänzung', correction: ' Berichtigung', delete: ' Löschung' } as const
export const zFileKind = z.enum(['cbcr', 'dac6', 'mintax', 'platform'])
export function makeFile(db: Db, c: Client, kind: z.output<typeof zFileKind>, id: number, userId: number | null): number {
  const r = loadReport(db, c, kind, 0, id)
  const problems = problemsOf(db, c, r)
  if (problems.length) throw new AppError(`Es fehlt noch: ${problems.slice(0, 3).join('; ')}.`)
  const last = db.one<{ seq: number; sent: string | null }>('SELECT seq, sent FROM dutyFiles WHERE reportId = ? ORDER BY seq DESC LIMIT 1', [id])
  const seq = (last?.seq ?? 0) + 1
  let file: { xml: string; name: string; sent: unknown }
  if (kind === 'cbcr') {
    const before = json<CbcrSent | null>(last?.sent, null)
    if (before && JSON.stringify(before.report) === JSON.stringify(r.data)) throw new AppError('Seit der letzten Datei hat sich nichts geändert.')
    const { xml, sent } = cbcrFile(r.data as Cbcr, seq, stamp(), before)
    file = { xml, sent, name: `CbCR ${r.year} ${seq}.xml` }
  } else if (kind === 'mintax') {
    const made = girFile(minimumTaxOf(db, c, r as Report<'mintax'>), json<GirSent | null>(last?.sent, null), stamp(), () => crypto.randomUUID())
    if (!made) throw new AppError('Seit der letzten Datei hat sich nichts geändert.')
    file = { xml: made.xml, sent: made.sent, name: `Mindeststeuer-Bericht ${r.year} ${seq}${made.kind === 'delete' ? ' Löschung' : ''}.xml` }
  } else if (kind === 'platform') {
    if (today() <= makeDate(r.year, 12, 31)) throw new AppError(`Das BZSt nimmt die Meldung erst ab dem ${formatDate(makeDate(r.year + 1, 1, 1))} an.`)
    const made = platformFile(r.data as Platform, r.year, json<PlatformSent | null>(last?.sent, null), stamp(), () => crypto.randomUUID())
    if (!made) throw new AppError(last ? 'Seit der letzten Datei hat sich nichts geändert.' : 'Es gibt keinen meldepflichtigen Anbieter.')
    file = { xml: made.xml, sent: made.sent, name: `Plattformen ${r.year} ${seq}${platformFiles[made.kind]}.xml` }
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
    return { ...report, data: report.data as unknown, period: fiscalYearOf(c.db, c.clientId, i.year || yearOf(today())), place: placeOf(c.db, c.clientId), partners: i.kind === 'matrix' ? matrixPartners(c.db, c.client, i.year) : [], next: i.kind === 'platform' ? nextPlatformFile(report.data as Platform, lastSent(c.db, report.id), i.year) : null, foundation: c.client.legalForm === 'stiftung' }
  }),
  arrangements: client('steuern:read', {}, (c) => {
    requireStaff(c.user)
    return readRows('Meldung', c.db.all<{ id: number; year: number; data: string; files: number; updatedAt: string }>(
      "SELECT id, year, data, updatedAt, (SELECT COUNT(*) FROM dutyFiles f WHERE f.reportId = r.id) AS files FROM dutyReports r WHERE clientId = ? AND kind = 'dac6' ORDER BY id DESC", [c.clientId],
    ), ({ data, ...r }) => { const d = JSON.parse(data) as Dac6; return { ...r, name: d.name, implementedOn: d.implementedOn, role: d.role } })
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
  /** Figures of the group's companies from their books; what was typed besides stays, also for companies without books or without a rate for their currency. */
  takeGlobe: client('steuern:write', { year: zReportYear, version: z.number().int().min(0) }, (c, i) => {
    requireStaff(c.user)
    const report = loadReport(c.db, c.client, 'mintax', i.year)
    const found = globeUnits(c, c.client, fiscalYearOf(c.db, c.clientId, i.year).end)
    const { units, states, filing } = report.data.globe
    const globe: Globe = {
      ...report.data.globe,
      units: [...units.map((u) => { const f = found.find((x) => x.unit.id === u.id); return f ? { ...u, tin: u.tin || f.unit.tin, ...f.figures } : u }), ...found.filter((f) => !units.some((u) => u.id === f.unit.id)).map((f) => ({ ...f.unit, ...f.figures }))],
      states: states.some((s) => s.country === 'DE') ? states : [emptyGlobeState('DE'), ...states],
      filing: { ...filing, unit: filing.unit || `c${c.clientId}`, group: filing.group || report.data.parent.name || c.client.name },
    }
    const saved = c.db.tx(() => saveReport(c.db, c.client, { kind: 'mintax', year: i.year, id: report.id, version: i.version, data: { ...report.data, globe } }, c.user.id))
    const without = (why: 'books' | 'rate') => found.filter((f) => f.missing === why).map((f) => f.unit.name)
    const result = { companies: found.filter((f) => !f.missing).length, noBooks: without('books'), noRate: without('rate') }
    c.audit('update', 'dutyReport', saved.id, { kind: 'mintax', year: i.year, ...result })
    return result
  }),
  makeDutyFile: client('steuern:write', { kind: zFileKind, id: zId }, (c, i) => {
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
