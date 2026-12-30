import { zipSync } from 'fflate'
import { z } from 'zod'
import { endOfMonth, today } from '../../../core/dates.ts'
import { isCompanyNumber, isSenderNumber } from '../../../core/payroll/checks.ts'
import { eubpBytes, eubpVersion } from '../../../core/payroll/eubpFormat.ts'
import { booksSpan, wagesSpan } from '../../../core/payroll/eubpPeriod.ts'
import type { AuditProcedure } from '../../../core/payroll/transport/procedures.ts'
import type { Db } from '../../db.ts'
import { AppError, client, type Client, type Ctx, fileResponse, type Module, zDate, zId, zMonth } from '../../module.ts'
import { fiscalYear, type FiscalYear, saveClientSetting } from '../clients/index.ts'
import { type EubpResult, eubpSettings, isCertificate, wagesFiles } from './eubp.ts'
import { booksFiles } from './eubpBooks.ts'
import { clientOf, month } from './files.ts'
import { changedNumbers, mustBeFree, reportNumbers } from './reportNumbers.ts'
import { payrollSettings } from './settings.ts'
import { auditList, shipmentOf, writeCancellation, writeShipment } from './transport/audit.ts'

const zMail = z.email('Diese E-Mail-Adresse stimmt nicht.').or(z.literal(''))
const zCompany = z.string().trim().refine((nr) => nr === '' || isCompanyNumber(nr), 'Diese Betriebsnummer stimmt nicht. Bitte mit dem Bescheid der Bundesagentur vergleichen.')
const zDay = zDate.nullable().default(null)
const zSettings = z.object({
  sender: zCompany,
  senderNumber: z.string().trim().refine((nr) => nr === '' || (nr.startsWith('A') && isSenderNumber(nr)), 'Die Absendernummer beginnt mit A, dahinter stehen sieben Ziffern. Diese stimmt nicht.').default(''),
  contact: z.object({ sex: z.enum(['M', 'W']), name: z.string().trim().max(30), phone: z.string().trim().max(20), email: zMail }),
  reason: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable(),
  announced: zDay, from: zDay, to: zDay, changed: zDay,
  questions: z.object({ wageTaxAudit: z.boolean(), family: z.boolean(), credits: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional() }).nullable(),
  electronic: z.boolean().nullable().default(null),
  resultMail: zMail,
}).refine((s) => !s.from || !s.to || s.from <= s.to, { path: ['to'], message: 'Der Prüfzeitraum endet vor seinem Beginn.' })
  .refine((s) => !s.electronic || s.resultMail, { path: ['resultMail'], message: 'Bitte die E-Mail-Adresse für das Ergebnis eintragen.' })

/** Fields that are wrong because something was not entered, and where it belongs. */
const [here, office, firm, staff] = ['hier unter Angaben', 'Lohneinstellungen', 'Stammdaten des Absenders', 'Mitarbeiter'] as const
const places: Record<string, [name: string, place: string]> = {
  'DSKO NAME1': ['Name des Absenders', firm], 'DSKO PLZ': ['Postleitzahl des Absenders', firm], 'DSKO ORT': ['Ort des Absenders', firm],
  'DSST GDDUE': ['Anlass', here], 'DSZE EMAIL-EP': ['Ob das Ergebnis elektronisch kommen soll,', here],
  'DSKO NAME-AP': ['Ansprechpartner', here], 'DSKO TEL-AP': ['Telefon', here], 'DSKO EMAIL-AP': ['E-Mail', here], 'DSFB NAME-AP': ['Ansprechpartner', here], 'DSFB TEL-AP': ['Telefon', here], 'DSFB EMAIL-AP': ['E-Mail', here],
  'DSST BBNRVU': ['Betriebsnummer des Mandanten', here], 'DSST BBNRAS': ['Betriebsnummer der Kanzlei', here], 'DSAG MANDANT': ['Betriebsnummer des Mandanten', office],
  'DSAN GE': ['Geschlecht', staff], 'DSAN GBDT': ['Geburtsdatum', staff], 'DSAN EINTR': ['Eintritt', staff], 'DSAN AUSTR': ['Austritt', staff], 'DSAN BBNRKK': ['Krankenkasse', staff], 'DSAN VSNR': ['Versicherungsnummer', staff],
  'DSLA BBNREZU': ['Krankenkasse', staff], 'DSLA STKL': ['Steuerklasse', staff], 'DSLA PERSGR': ['Personengruppe', staff],
}

/** What the page shows: the same breach once, with the number of places. */
function shown(db: Db, clientId: number, r: EubpResult) {
  const names = new Map(db.all<{ number: number; name: string }>("SELECT number, firstName || ' ' || lastName AS name FROM employees WHERE clientId = ?", [clientId]).map((e) => [String(e.number), e.name]))
  const all = r.files.flatMap((f) => f.findings).filter((f) => !isCertificate(f))
  const groups = [...Map.groupBy(all, (f) => `${f.record} ${f.field} ${f.text} ${f.who}`).values()].map((g) => {
    const f = g[0]!
    const [label, place] = places[`${f.record} ${f.field}`] ?? [f.field, null]
    return { ...f, who: names.get(f.who ?? '') ?? f.who, label, place, times: g.length }
  })
  return { files: r.files.map((f) => ({ name: f.name, records: f.records, size: f.text.length })), people: r.people, slips: r.slips, hints: r.hints, findings: groups.slice(0, 200), total: all.length }
}

/** One file for each fiscal year from the first to the last. */
const yearsBetween = (db: Db, client: Client, from: number, to: number): FiscalYear[] => {
  const [first, last] = [fiscalYear(db, client.id, from), fiscalYear(db, client.id, to)]
  return db.all<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? AND start BETWEEN ? AND ? ORDER BY start', [client.id, first.start, last.start])
}
/** Last day the letter or the change of the program asks for; null: nothing entered. */
const auditEnd = (db: Db, client: Client): string | null => {
  const s = eubpSettings(db, client)
  return s.reason === 2 || s.reason === 3 ? s.changed : s.to
}
const zYears = { from: zId, to: zId }
const mayBooks = (c: Pick<Ctx, 'can'> & { clientId: number }) => c.can('rewe:read', c.clientId)
const proceduresOf = (c: Parameters<typeof mayBooks>[0]): AuditProcedure[] => (mayBooks(c) ? ['auditWages', 'auditBooks'] : ['auditWages'])

/** Years the audited time touches; those not begun yet are left out. */
function booksYears(db: Db, client: Client): { from: number; to: number } | null {
  const span = booksSpan(eubpSettings(db, client), today())
  const years = db.all<FiscalYear>('SELECT * FROM fiscalYears WHERE clientId = ? AND start <= ? ORDER BY start', [client.id, today()])
  const touched = years.filter((y) => y.start <= span.to && y.end >= span.from)
  const list = touched.length ? touched : years.slice(-1)
  return list.length ? { from: list[0]!.id, to: list.at(-1)!.id } : null
}

export const eubpApi = {
  audit: client('lohn:read', {}, (c) => {
    const { first, last } = c.db.one<{ first: string | null; last: string | null }>("SELECT MIN(s.payMonth) AS first, MAX(s.payMonth) AS last FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.clientId = ? AND r.status = 'locked'", [c.clientId])!
    const settings = eubpSettings(c.db, c.client)
    const span = last && wagesSpan(settings, endOfMonth(`${last}-01`), today())
    const inside = (m: string) => (m < first! ? first! : m > last! ? last! : m)
    return {
      first, last, settings, companyNumber: payrollSettings(c.client).companyNumber, version: eubpVersion, written: auditList(c.db, c.client, proceduresOf(c)), lies: proceduresOf(c).filter((p) => shipmentOf(c.db, c.client, p).files.length > 0),
      /** Period that follows from the occasion. */
      wages: span ? { from: inside(span.from.slice(0, 7)), to: inside(span.to.slice(0, 7)) } : null, books: booksYears(c.db, c.client),
    }
  }),
  saveAudit: client('lohn:write', { settings: zSettings, companyNumber: zCompany.optional() }, (c, i) => {
    const { sender } = eubpSettings(c.db, c.client)
    const payroll = payrollSettings(c.client)
    const next = { ...payroll, companyNumber: i.companyNumber || payroll.companyNumber }
    const [old, numbers] = [reportNumbers(c.client), reportNumbers(c.client, next)]
    const changed = changedNumbers(old, numbers)
    if (changed) {
      mustBeFree(c, numbers, old)
      saveClientSetting(c.db, c.clientId, 'payroll', next)
    }
    saveClientSetting(c.db, c.clientId, 'eubp', i.settings)
    c.audit('update', 'eubpSettings', c.clientId, sender === i.settings.sender && !changed ? undefined : { sender: { before: sender, after: i.settings.sender }, ...changed })
  }),
  auditWages: client('lohn:read', { from: zMonth, to: zMonth }, (c, i) => shown(c.db, c.clientId, wagesFiles(c.db, c.client, i.from, i.to))),
  auditBooks: client('rewe:read', zYears, (c, i) => shown(c.db, c.clientId, booksFiles(c.db, c.client, yearsBetween(c.db, c.client, i.from, i.to), 1, auditEnd(c.db, c.client)))),
  /** Writes a shipment for the pension insurance. It goes out file by file with sendSvFile. */
  writeAuditWages: client('lohn:write', { from: zMonth, to: zMonth }, (c, i) => {
    const ids = writeShipment(c.db, c.client, 'auditWages', (number) => wagesFiles(c.db, c.client, i.from, i.to, number).files, c.user.id)
    c.audit('create', 'payFile', ids[0]!, { procedure: 'auditWages', ...i, files: ids.length })
    return ids
  }),
  writeAuditBooks: client('lohn:write', zYears, (c, i) => {
    if (!mayBooks(c)) throw new AppError('Für die Buchführung fehlt Ihnen das Recht.', undefined, 403)
    const ids = writeShipment(c.db, c.client, 'auditBooks', (number) => booksFiles(c.db, c.client, yearsBetween(c.db, c.client, i.from, i.to), number, auditEnd(c.db, c.client)).files, c.user.id)
    c.audit('create', 'payFile', ids[0]!, { procedure: 'auditBooks', ...i, files: ids.length })
    return ids
  }),
  /** Writes the file that takes a shipment back. */
  cancelAudit: client('lohn:write', { procedure: z.enum(['auditWages', 'auditBooks']) }, (c, { procedure }) => {
    if (!proceduresOf(c).includes(procedure)) throw new AppError('Für die Buchführung fehlt Ihnen das Recht.', undefined, 403)
    const id = writeCancellation(c.db, c.client, procedure, c.user.id)
    c.audit('create', 'payFile', id, { procedure, cancels: true })
    return id
  }),
}

const download = ({ files }: EubpResult) => {
  if (files.length === 1) return fileResponse(eubpBytes(files[0]!.text), files[0]!.name, 'text/plain; charset=iso-8859-1')
  return fileResponse(zipSync(Object.fromEntries(files.map((f) => [f.name, eubpBytes(f.text)]))), files[0]!.name.replace(/_1\.txt$/, '.zip'), 'application/zip')
}
export const eubpRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/audit-wages': (c) => {
    const client = clientOf(c)
    return download(wagesFiles(c.db, client, month(c, 'from'), month(c, 'to')))
  },
  'GET /payroll/:clientId/audit-books': (c) => {
    const id = zId.safeParse(Number(c.params.clientId))
    const years = z.object(zYears).safeParse({ from: Number(c.url.searchParams.get('from')), to: Number(c.url.searchParams.get('to')) })
    if (!id.success || !years.success) throw new AppError('Diese Adresse stimmt nicht.', undefined, 404)
    const client = c.requireClient(id.data, 'rewe:read')
    return download(booksFiles(c.db, client, yearsBetween(c.db, client, years.data.from, years.data.to), 1, auditEnd(c.db, client)))
  },
}
