import { zipSync } from 'fflate'
import { z } from 'zod'
import { isCompanyNumber } from '../../../core/payroll/checks.ts'
import { eubpBytes, eubpVersion } from '../../../core/payroll/eubpFormat.ts'
import type { Db } from '../../db.ts'
import { AppError, client, fileResponse, type Module, zId, zMonth } from '../../module.ts'
import { fiscalYear, saveClientSetting } from '../clients/index.ts'
import { booksFile, type EubpResult, eubpSettings, isCertificate, wagesFiles } from './eubp.ts'
import { clientOf, month } from './files.ts'
import { payrollSettings } from './settings.ts'

const zMail = z.email('Diese E-Mail-Adresse stimmt nicht.').or(z.literal(''))
const zSettings = z.object({
  sender: z.string().refine((nr) => nr === '' || isCompanyNumber(nr), 'Diese Betriebsnummer stimmt nicht.'),
  contact: z.object({ sex: z.enum(['M', 'W']), name: z.string().trim().max(30), phone: z.string().trim().max(20), email: zMail }),
  reason: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  questions: z.object({ wageTaxAudit: z.boolean(), family: z.boolean() }).nullable(),
  resultMail: zMail,
})

/** Fields that are wrong because something was not entered, and where it belongs. */
const [here, office, firm, staff] = ['hier unter Angaben', 'Lohneinstellungen', 'Einstellungen der Kanzlei', 'Mitarbeiter'] as const
const places: Record<string, [name: string, place: string]> = {
  'DSKO NAME1': ['Name der Kanzlei', firm], 'DSKO PLZ': ['Postleitzahl der Kanzlei', firm], 'DSKO ORT': ['Ort der Kanzlei', firm],
  'DSKO NAME-AP': ['Ansprechpartner', here], 'DSKO TEL-AP': ['Telefon', here], 'DSKO EMAIL-AP': ['E-Mail', here], 'DSFB NAME-AP': ['Ansprechpartner', here], 'DSFB TEL-AP': ['Telefon', here], 'DSFB EMAIL-AP': ['E-Mail', here],
  'DSST BBNRVU': ['Betriebsnummer des Mandanten', office], 'DSST BBNRAS': ['Betriebsnummer der Kanzlei', here], 'DSAG MANDANT': ['Betriebsnummer des Mandanten', office],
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

export const eubpApi = {
  audit: client('lohn:read', {}, (c) => {
    const months = c.db.one<{ first: string | null; last: string | null }>("SELECT MIN(s.payMonth) AS first, MAX(s.payMonth) AS last FROM payslips s JOIN payRuns r ON r.id = s.runId WHERE s.clientId = ? AND r.status = 'locked'", [c.clientId])!
    return { ...months, settings: eubpSettings(c.db, c.client), companyNumber: payrollSettings(c.client).companyNumber, version: eubpVersion }
  }),
  saveAudit: client('lohn:write', { settings: zSettings }, (c, i) => {
    saveClientSetting(c.db, c.clientId, 'eubp', i.settings)
    c.audit('update', 'eubpSettings', c.clientId)
  }),
  auditWages: client('lohn:read', { from: zMonth, to: zMonth }, (c, i) => shown(c.db, c.clientId, wagesFiles(c.db, c.client, i.from, i.to))),
  auditBooks: client('rewe:read', { fiscalYearId: zId }, (c, i) => shown(c.db, c.clientId, booksFile(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId)))),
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
    const year = zId.safeParse(Number(c.url.searchParams.get('fiscalYear')))
    if (!id.success || !year.success) throw new AppError('Diese Adresse stimmt nicht.', undefined, 404)
    const client = c.requireClient(id.data, 'rewe:read')
    return download(booksFile(c.db, client, fiscalYear(c.db, client.id, year.data)))
  },
}
