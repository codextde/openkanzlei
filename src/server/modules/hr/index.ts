import { makeDate, today, year } from '../../../core/dates.ts'
import { AppError, defineModule, fileResponse, type RouteCtx, zDate, zMonth } from '../../module.ts'
import { xlsxMime } from '../../xlsx.ts'
import { type DocumentRow, readDocument, requireOpen, saveDocument } from '../files/service.ts'
import { certificatePdf } from '../payroll/reportPdfs.ts'
import { addEmployeeDocument, employeeDocuments, payslipFile, payslips, socialCertificateFile, socialCertificates } from '../payroll/service.ts'
import { addApplicantFile, applicantApi, applicantFiles, eraseOldApplicants } from './applicants.ts'
import { demo } from './demo.ts'
import { logbookPdf, vehicle } from './drives.ts'
import { logbookPackage } from './logbookDls.ts'
import { fileApi } from './fileApi.ts'
import { fileFolders, fileOf, logAccess } from './files.ts'
import { sniff } from '../../../core/fileKind.ts'
import { joinerPdf, joinerUpload } from './joiners.ts'
import { leaveApi, leaveNotice } from './leaveApi.ts'
import { jobFeed, jobHead, openingApi } from './openings.ts'
import { overviewApi } from './overview.ts'
import { own, type Person, person } from './people.ts'
import { planningApi } from './planning.ts'
import { deletionsPdf, retentionApi } from './retention.ts'
import { hrSchema } from './schema.ts'
import { selfApi } from './selfApi.ts'
import { recordsPdf, recordsXlsx, sheetPdf } from './sheets.ts'
import { talkApi } from './talks.ts'
import { timeApi } from './timeApi.ts'
import { timeMonth } from './times.ts'
import { trainingApi, trainingPdf } from './trainings.ts'
import { tripApi } from './tripApi.ts'
import { tripPdf } from './tripPdf.ts'
import { getTrip, listExpenses, shownResult } from './trips.ts'

const pdf = 'application/pdf'
const number = (text: string | undefined): number => {
  const n = Number(text)
  if (!Number.isInteger(n) || n <= 0) throw new AppError('Diese Adresse stimmt nicht.', undefined, 404)
  return n
}
const staff = (c: RouteCtx, level: 'read' | 'write' = 'read') => c.requireClient(number(c.params.clientId), `lohn:${level}`)
/** Somebody's own job; the address may name it. */
const me = (c: RouteCtx): Person => own(c, c.params.job ? number(c.params.job) : undefined)
const span = (c: RouteCtx) => ({ from: zDate.parse(c.url.searchParams.get('from') ?? makeDate(year(today()), 1, 1)), to: zDate.parse(c.url.searchParams.get('to') ?? today()) })

async function received(req: Request): Promise<{ form: FormData; name: string; mime: string; bytes: Uint8Array }> {
  const form = await req.formData()
  const file = form.get('file')
  if (!(file instanceof File)) throw new AppError('Es ist keine Datei dabei.')
  if (file.size > 20 * 1024 * 1024) throw new AppError('Die Datei ist zu groß (höchstens 20 MB).')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const mime = sniff(bytes)
  if (!mime) throw new AppError('Bitte ein Foto (JPG, PNG) oder ein PDF wählen.')
  return { form, name: file.name.slice(-120), mime, bytes }
}

async function sheetFile(c: RouteCtx, p: Person, month: string): Promise<Response> {
  const m = timeMonth(c.db, p, zMonth.parse(month))
  // A closed month shows the file that was signed, not a new print.
  const doc = m.sheet?.documentId ? employeeDocuments(c.db, p.client.id, p.e.id).find((d) => d.id === m.sheet!.documentId) : undefined
  return fileResponse(doc ? readDocument(c.db, doc) : await sheetPdf(c.db, p, m), `Stundenzettel ${month} ${p.name}.pdf`, pdf, true)
}
async function tripFile(c: RouteCtx, p: Person, id: number): Promise<Response> {
  const trip = getTrip(c.db, p.client.id, id, p.e.id)
  return fileResponse(await tripPdf(c.db, p, trip, listExpenses(c.db, id), shownResult(c.db, p.client.id, trip)), `Reisekosten ${trip.start.slice(0, 10)} ${p.name}.pdf`, pdf, true)
}
function receiptFile(c: RouteCtx, clientId: number, tripId: number, id: number): Response {
  const documentId = listExpenses(c.db, tripId).find((e) => e.id === id)?.documentId
  const doc = documentId && c.db.one<DocumentRow>('SELECT * FROM documents WHERE id = ? AND clientId = ? AND deletedAt IS NULL', [documentId, clientId])
  if (!doc) throw new AppError('Diesen Beleg gibt es nicht.', undefined, 404)
  requireOpen(c, doc)
  return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, true)
}

export default defineModule({
  migrations: hrSchema,
  api: { ...overviewApi, ...leaveApi, ...timeApi, ...tripApi, ...fileApi, ...selfApi, ...retentionApi, ...applicantApi, ...openingApi, ...trainingApi, ...talkApi, ...planningApi },
  jobs: [{ name: 'applicants', every: 24 * 60, run: (db) => void eraseOldApplicants(db) }],
  heads: { '/stelle/:token': jobHead },
  publicRoutes: { 'GET /hr/stellen/:file': jobFeed },
  routes: {
    'GET /hr/file/:clientId/:employeeId/:id': (c) => {
      const client = staff(c)
      const doc = fileOf(c.db, client.id, number(c.params.employeeId), number(c.params.id))
      requireOpen(c, doc)
      logAccess(c.db, client.id, doc.employeeId, c.user, 'Geöffnet', doc)
      return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, c.url.searchParams.get('download') !== '1')
    },
    'POST /hr/file/:clientId/:employeeId': async (c) => {
      const client = staff(c, 'write')
      const employeeId = number(c.params.employeeId)
      const { form, ...file } = await received(c.req)
      const text = (key: string) => String(form.get(key) ?? '').trim()
      const folder = fileFolders.find((f) => f === text('folder'))
      if (!folder) throw new AppError('Bitte eine Ablage wählen.', 'folder')
      const id = c.db.tx(() => {
        const documentId = addEmployeeDocument(c.db, client.id, { employeeId, folder, visible: text('visible') === '1', expires: text('expires') ? zDate.parse(text('expires')) : null, file: { ...file, title: text('title').slice(0, 120) || file.name.replace(/\.\w+$/, ''), date: today(), source: 'hr', userId: c.user.id } })
        logAccess(c.db, client.id, employeeId, c.user, 'Abgelegt', fileOf(c.db, client.id, employeeId, documentId))
        return documentId
      })
      return Response.json({ id })
    },
    'GET /hr/leave-notice/:clientId/:employeeId/:year': async (c) => {
      const { name, bytes } = await leaveNotice(c.db, staff(c), number(c.params.employeeId), number(c.params.year))
      return fileResponse(bytes, name, pdf, true)
    },
    'GET /hr/sheet/:clientId/:employeeId/:month': (c) => sheetFile(c, person(c.db, staff(c), number(c.params.employeeId)), c.params.month!),
    'GET /hr/records/:clientId': async (c) => {
      const client = staff(c)
      const { from, to } = span(c)
      const all = c.url.searchParams.get('all') === '1'
      const name = `Arbeitszeiten ${client.name} ${from} bis ${to}`
      return c.url.searchParams.get('format') === 'pdf' ? fileResponse(await recordsPdf(c.db, client, from, to, all), `${name}.pdf`, pdf, true) : fileResponse(recordsXlsx(c.db, client, from, to, all), `${name}.xlsx`, xlsxMime)
    },
    'GET /hr/trip/:clientId/:id': (c) => {
      const client = staff(c)
      const id = number(c.params.id)
      return tripFile(c, person(c.db, client, getTrip(c.db, client.id, id).employeeId), id)
    },
    'POST /hr/receipt/:clientId': async (c) => {
      const client = staff(c, 'write')
      const { form: _, ...file } = await received(c.req)
      return Response.json({ id: saveDocument(c.db, { ...file, clientId: client.id, kind: 'receipt', status: 'filed', title: 'Reisebeleg', date: today(), source: 'hr', userId: c.user.id }) })
    },
    'GET /hr/receipt/:clientId/:tripId/:id': (c) => {
      const client = staff(c)
      return receiptFile(c, client.id, getTrip(c.db, client.id, number(c.params.tripId)).id, number(c.params.id))
    },
    'GET /hr/logbook/:clientId/:vehicleId': async (c) => {
      const client = staff(c)
      const { from, to } = span(c)
      const v = vehicle(c.db, client.id, number(c.params.vehicleId))
      return fileResponse(await logbookPdf(c.db, client, v.id, from, to), `Fahrtenbuch ${v.plate} ${from} bis ${to}.pdf`, pdf, true)
    },
    'GET /hr/logbook-dls/:clientId': (c) => {
      const client = staff(c)
      const y = number(c.url.searchParams.get('year') ?? '')
      return fileResponse(logbookPackage(c.db, client, y), `Fahrtenbuch DLS ${y} ${client.name}.zip`, 'application/zip')
    },
    'GET /hr/joiner/:clientId/:id': async (c) => fileResponse(await joinerPdf(staff(c), number(c.params.id), c.db), 'Personalfragebogen.pdf', pdf, true),
    'GET /hr/joiner/:clientId/:id/:index': (c) => {
      const f = joinerUpload(c.db, staff(c).id, number(c.params.id), number(c.params.index) - 1)
      return fileResponse(f.bytes, f.name, f.mime, true)
    },
    'GET /hr/deletions/:clientId': async (c) => fileResponse(await deletionsPdf(c.db, staff(c)), 'Löschprotokoll Personal.pdf', pdf, true),
    'GET /hr/training/:clientId/:courseId/:day': async (c) => fileResponse(await trainingPdf(c.db, staff(c), number(c.params.courseId), zDate.parse(c.params.day)), `Teilnahmeliste ${c.params.day}.pdf`, pdf, true),
    'POST /hr/applicant/:clientId/:id': async (c) => {
      const client = staff(c, 'write')
      const { form: _, ...file } = await received(c.req)
      return Response.json({ id: addApplicantFile(c.db, client.id, number(c.params.id), file) })
    },
    'GET /hr/applicant/:clientId/:id/:file': (c) => {
      const f = applicantFiles(c.db, staff(c).id, number(c.params.id)).find((x) => x.id === number(c.params.file))
      if (!f) throw new AppError('Diese Datei gibt es nicht.', undefined, 404)
      return fileResponse(f.bytes, f.name, f.mime, true)
    },

    'GET /hr/me/file/:job/:id': (c) => {
      const p = me(c)
      const doc = employeeDocuments(c.db, p.client.id, p.e.id).find((d) => d.id === number(c.params.id) && d.visible)
      if (!doc) throw new AppError('Dieses Dokument gibt es nicht.', undefined, 404)
      return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, true)
    },
    'GET /hr/me/payslip/:job/:id': async (c) => {
      const p = me(c)
      const slip = payslips(c.db, p.client.id, p.e.id).find((s) => s.id === number(c.params.id))
      if (!slip) throw new AppError('Diese Abrechnung gibt es nicht.', undefined, 404)
      const { name, bytes } = await payslipFile(c.db, p.client.id, slip.id)
      return fileResponse(bytes, name, pdf, true)
    },
    'GET /hr/me/certificate/:job/:year': async (c) => {
      const p = me(c)
      const y = number(c.params.year)
      return fileResponse(await certificatePdf(c.db, p.client, y, p.e.id), `Lohnsteuerbescheinigung ${y}.pdf`, pdf, true)
    },
    'GET /hr/me/social/:job/:year': async (c) => {
      const p = me(c)
      const y = number(c.params.year)
      if (!socialCertificates(c.db, p.client.id, p.e.id).some((x) => x.year === y && x.complete)) throw new AppError('Diese Bescheinigung gibt es noch nicht.', undefined, 404)
      const { name, bytes } = await socialCertificateFile(c.db, p.client.id, p.e.id, y)
      return fileResponse(bytes, name, pdf, true)
    },
    'GET /hr/me/sheet/:job/:month': (c) => sheetFile(c, me(c), c.params.month!),
    'GET /hr/me/trip/:job/:id': (c) => tripFile(c, me(c), number(c.params.id)),
    'GET /hr/me/receipt/:job/:tripId/:id': (c) => {
      const p = me(c)
      return receiptFile(c, p.client.id, getTrip(c.db, p.client.id, number(c.params.tripId), p.e.id).id, number(c.params.id))
    },
    /** A receipt for a trip, or a sick note for the personnel file. */
    'POST /hr/me/upload/:job': async (c) => {
      const p = me(c)
      const { form, ...file } = await received(c.req)
      const document = { ...file, clientId: p.client.id, date: today(), source: 'self', userId: c.user.id }
      const id = form.get('for') === 'sick'
        ? addEmployeeDocument(c.db, p.client.id, { employeeId: p.e.id, folder: 'Krankmeldungen', visible: true, file: { ...document, title: `Krankmeldung ${p.name}` } })
        : saveDocument(c.db, { ...document, kind: 'receipt', status: 'filed', title: `Reisebeleg ${p.name}` })
      return Response.json({ id })
    },
  },
  demo,
})
