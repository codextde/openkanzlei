import { AppError, fileResponse, type Module, type RouteCtx, zDate, zId } from '../../module.ts'
import { debtorFile } from './debtorStatement.ts'
import { disabilityPdf, disabilitySheet, iwElanZip } from './disabilityNoticeFiles.ts'
import { clientOf, file, month, sheet, yearOf } from './files.ts'
import { payGapPdf, payGapSheet, payRequestPdf } from './payGapFiles.ts'
import { employee, socialCertificateFile } from './service.ts'
import { socialCertificatePdf } from './socialCertificate.ts'
import { surveyCsv } from './survey.ts'

const person = (c: RouteCtx): number | null => zId.nullable().parse(c.url.searchParams.get('employee') ? Number(c.url.searchParams.get('employee')) : null)

export const formsRoutes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/social-certificates': async (c) => {
    const client = clientOf(c)
    const [year, employeeId] = [yearOf(c), person(c)]
    if (!employeeId) return file(socialCertificatePdf(c.db, client, year, null), `Meldebescheinigungen ${year} ${client.name}.pdf`)
    const f = await socialCertificateFile(c.db, client.id, employeeId, year)
    return file(f.bytes, f.name)
  },
  'GET /payroll/:clientId/debtor/:claimId': async (c) => {
    const f = await debtorFile(c.db, clientOf(c).id, zId.parse(Number(c.params.claimId)))
    return file(f.bytes, f.name)
  },
  /** PDF, Excel, or the import files for IW-Elan. */
  'GET /payroll/:clientId/disability': (c) => {
    const client = clientOf(c)
    const year = yearOf(c)
    const format = c.url.searchParams.get('format')
    if (format === 'elan') return fileResponse(iwElanZip(c.db, client, year), `IW-Elan ${year} ${client.number}.zip`, 'application/zip')
    const name = `Anzeige schwerbehinderte Menschen ${year} ${client.name}`
    return format === 'xlsx' ? sheet(disabilitySheet(c.db, client, year), `${name}.xlsx`) : file(disabilityPdf(c.db, client, year), `${name}.pdf`)
  },
  'GET /payroll/:clientId/survey': (c) => {
    const client = clientOf(c)
    const m = month(c)
    return fileResponse(surveyCsv(c.db, client, m), `Verdiensterhebung ${m} ${client.number}.csv`, 'text/csv; charset=utf-8')
  },
  'GET /payroll/:clientId/pay-gap': (c) => {
    const client = clientOf(c)
    const year = yearOf(c)
    const name = `Entgelt Frauen und Männer ${year} ${client.name}`
    return c.url.searchParams.get('format') === 'xlsx' ? sheet(payGapSheet(c.db, client, year), `${name}.xlsx`) : file(payGapPdf(c.db, client, year), `${name}.pdf`)
  },
  /** Answer to the request of one person (§ 11 EntgTranspG). */
  'GET /payroll/:clientId/pay-request': (c) => {
    const client = clientOf(c)
    const employeeId = person(c)
    const received = zDate.safeParse(c.url.searchParams.get('received'))
    if (!employeeId || !received.success) throw new AppError('Mitarbeiter und Tag der Anfrage fehlen.')
    const parts = (c.url.searchParams.get('parts') ?? '').split(',').filter(Boolean)
    return file(payRequestPdf(c.db, client, { employeeId, year: yearOf(c), received: received.data, parts }), `Auskunft Entgelttransparenz ${employee(c.db, client.id, employeeId).lastName}.pdf`)
  },
}
