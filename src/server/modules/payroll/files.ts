import { peopleColumns } from '../../../core/payroll/imports.ts'
import { insurerList } from '../../../core/payroll/params.ts'
import { fullName } from '../../../core/payroll/record.ts'
import { AppError, fileResponse, type Module, type RouteCtx, zMonth } from '../../module.ts'
import { type Sheet, xlsx, xlsxMime } from '../../xlsx.ts'
import { readList } from '../documents/read/extract.ts'
import { readDocument, requireOpen } from '../files/service.ts'
import { notify } from '../portal/service.ts'
import { csv } from '../system/csv.ts'
import { importAnswers } from './answers.ts'
import { runPostings } from './booking.ts'
import { importMovements, importPeople } from './inputApi.ts'
import { levyClaims } from './levies.ts'
import { listNotices } from './notices.ts'
import { bookingPdf } from './bookingPdf.ts'
import { contributionPdf } from './contributionPdf.ts'
import { accountPdf, accountSheet, certificatePdf, employerPdf, incomePdf, journalPdf, journalSheet, noticesPdf, statementsPdf } from './reportPdfs.ts'
import { computeRun, getRun, storedRun } from './run.ts'
import { addEmployeeDocument, employee, employeeDocument, employeeFolders, employees, payslipFile } from './service.ts'
import { slipDocuments, slipsPdf } from './slipPdf.ts'
import { accidentProof } from './accidentProof.ts'

const pdf = 'application/pdf'
const csvMime = 'text/csv; charset=utf-8'
const number = (text: string | null | undefined): number => {
  const n = Number(text)
  if (!Number.isInteger(n) || n <= 0) throw new AppError('Diese Adresse stimmt nicht.', undefined, 404)
  return n
}
export const clientOf = (c: RouteCtx, level: 'read' | 'write' = 'read') => c.requireClient(number(c.params.clientId), `lohn:${level}`)
export const month = (c: RouteCtx, name = 'month') => {
  const m = zMonth.safeParse(c.url.searchParams.get(name))
  if (!m.success) throw new AppError('Der Monat fehlt.')
  return m.data
}
export const yearOf = (c: RouteCtx) => {
  const y = number(c.url.searchParams.get('year'))
  if (y < 2020 || y > 2100) throw new AppError('Das Jahr stimmt nicht.')
  return y
}
const one = (c: RouteCtx) => (c.url.searchParams.get('employee') ? number(c.url.searchParams.get('employee')) : null)
export const file = async (bytes: Uint8Array | Promise<Uint8Array>, name: string) => fileResponse(await bytes, name.replace(/[/\\]/g, '-'), pdf, true)
export const sheet = (bytes: Uint8Array, name: string) => fileResponse(bytes, name.replace(/[/\\]/g, '-'), xlsxMime)

async function received(c: RouteCtx): Promise<{ form: FormData; name: string; mime: string; bytes: Uint8Array }> {
  const form = await c.req.formData()
  const f = form.get('file')
  if (!(f instanceof File)) throw new AppError('Es ist keine Datei dabei.')
  if (f.size > 20 * 1024 * 1024) throw new AppError('Die Datei ist zu groß (höchstens 20 MB).')
  return { form, name: f.name.slice(-120), mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()) }
}
const kinds: [string, (b: Uint8Array) => boolean][] = [[pdf, (b) => b[0] === 0x25 && b[1] === 0x50], ['image/png', (b) => b[0] === 0x89 && b[1] === 0x50], ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8]]

export const routes: NonNullable<Module['routes']> = {
  'GET /payroll/:clientId/slips': (c) => {
    const client = clientOf(c)
    const m = month(c)
    const documents = slipDocuments(c.db, client.id, m, one(c)).sort((a, b) => a.number - b.number)
    if (!documents.length) throw new AppError('Für diesen Monat ist noch nichts festgeschrieben.')
    const name = `Entgeltabrechnungen ${m} ${client.name}`
    return file(slipsPdf(client, documents, name), `${name}.pdf`)
  },
  /** The slip as it would look now, before the run is locked. */
  'GET /payroll/:clientId/draft': (c) => {
    const client = clientOf(c)
    const m = month(c)
    const id = one(c)
    const list = computeRun(c.db, client, m, false).filter((r) => r.employeeId === id)
    const main = list.find((r) => r.month === m && !r.before)
    if (!id || !main) throw new AppError('Für diesen Mitarbeiter gibt es in dem Monat keine Abrechnung.')
    const name = `Entwurf ${m} ${main.slip.person.lastName}`
    return file(slipsPdf(client, [{ slip: main.slip, before: null, number: employee(c.db, client.id, id).number, corrections: [], year: [main.slip], draft: true }], name), `${name}.pdf`)
  },
  'GET /payroll/:clientId/slip/:id': async (c) => {
    const f = await payslipFile(c.db, clientOf(c).id, number(c.params.id))
    return fileResponse(f.bytes, f.name, pdf, true)
  },
  'GET /payroll/:clientId/journal': (c) => {
    const client = clientOf(c)
    const [from, to] = [month(c, 'from'), month(c, 'to')]
    const name = `Lohnjournal ${from}${to === from ? '' : ` bis ${to}`} ${client.name}`
    return c.url.searchParams.get('format') === 'xlsx' ? sheet(journalSheet(c.db, client, from, to), `${name}.xlsx`) : file(journalPdf(c.db, client, from, to), `${name}.pdf`)
  },
  'GET /payroll/:clientId/account': (c) => {
    const client = clientOf(c)
    const y = yearOf(c)
    const name = `Lohnkonto ${y} ${client.name}`
    return c.url.searchParams.get('format') === 'xlsx' ? sheet(accountSheet(c.db, client, y), `${name}.xlsx`) : file(accountPdf(c.db, client, y, one(c)), `${name}.pdf`)
  },
  'GET /payroll/:clientId/statements': (c) => {
    const client = clientOf(c)
    const m = month(c)
    return file(statementsPdf(c.db, client, m), `Beitragsnachweise ${m} ${client.name}.pdf`)
  },
  'GET /payroll/:clientId/contributions': (c) => {
    const client = clientOf(c)
    const m = month(c)
    return file(contributionPdf(c.db, client, m), `Beitragsabrechnung ${m} ${client.name}.pdf`)
  },
  'GET /payroll/:clientId/booking/:runId': (c) => {
    const client = clientOf(c)
    const run = getRun(c.db, client.id, number(c.params.runId))
    return file(bookingPdf(c.db, client, run, runPostings(c.db, client, storedRun(c.db, run))), `Lohnbuchungsbeleg ${run.month} ${client.name}.pdf`)
  },
  'GET /payroll/:clientId/certificates': (c) => {
    const client = clientOf(c)
    const y = yearOf(c)
    return file(certificatePdf(c.db, client, y, one(c)), `Lohnsteuerbescheinigung ${y} ${client.name}.pdf`)
  },
  'GET /payroll/:clientId/notices': (c) => {
    const client = clientOf(c)
    const ids = (c.url.searchParams.get('ids') ?? '').split(',').filter(Boolean).map(number)
    if (c.url.searchParams.get('format') !== 'csv') return file(noticesPdf(c.db, client, ids), `SV-Meldungen ${client.name}.pdf`)
    const list = listNotices(c.db, client).filter((n) => ids.includes(n.id))
    return fileResponse(csv(['Personalnummer', 'Mitarbeiter', 'Meldung', 'Feld', 'Wert'], list.flatMap((n) => n.fields.map(([label, value]) => [n.number, n.name, n.title, label, value]))), `SV-Meldungen ${client.name}.csv`, csvMime)
  },
  'GET /payroll/:clientId/levies': (c) => {
    const client = clientOf(c)
    const y = yearOf(c)
    const rows = levyClaims(c.db, client, y)
    return sheet(xlsx([{
      name: 'Erstattungen', title: [`Erstattung U1 und U2, ${y}`, client.name], columns: [{ label: 'Mitarbeiter', width: 24 }, { label: 'Krankenkasse', width: 28 }, { label: 'Umlage', width: 9 }, { label: 'Grund', width: 34 }, { label: 'von', type: 'date' }, { label: 'bis', type: 'date' }, { label: 'Tage', type: 'number' }, { label: 'Entgelt', type: 'money' }, { label: 'Satz %', type: 'number' }, { label: 'Erstattung', type: 'money' }],
      rows: rows.map((r) => [r.name, r.insurer, r.kind, r.reason, r.from, r.to, r.days, r.pay, r.percent, r.refund]),
    }]), `Erstattung U1 U2 ${y} ${client.name}.xlsx`)
  },
  'GET /payroll/:clientId/accident': (c) => {
    const client = clientOf(c)
    const y = yearOf(c)
    const proof = accidentProof(c.db, client, y)
    const s: Sheet = { name: 'Lohnnachweis', title: [`Entgelt und Stunden für die Berufsgenossenschaft, ${y}`, client.name], columns: [{ label: 'Gefahrtarifstelle', width: 18 }, { label: 'Bezeichnung', width: 34 }, { label: 'Personen', type: 'number' }, { label: 'Arbeitsstunden', type: 'number', width: 16 }, { label: 'Entgelt', type: 'money', width: 16 }], rows: proof.rows.map((r) => [r.nr, r.name, r.people, r.hours, r.pay]) }
    const who: Sheet = { name: 'Mitarbeiter', title: [`Einzelaufstellung zum Lohnnachweis ${y}`, client.name], columns: [{ label: 'Nummer', type: 'number' }, { label: 'Mitarbeiter', width: 30 }, { label: 'Gefahrtarifstelle', width: 18 }, { label: 'Arbeitsstunden', type: 'number', width: 16 }, { label: 'Entgelt im Jahr', type: 'money', width: 16 }, { label: 'davon gemeldet', type: 'money', width: 16 }], rows: proof.people.map((p) => [p.number, p.name, p.nr, p.hours, p.full, p.pay]) }
    const none: Sheet = { name: 'Nicht gemeldet', title: [`Abgerechnet, aber ohne Entgelt in der Unfallversicherung, ${y}`, client.name], columns: [{ label: 'Nummer', type: 'number' }, { label: 'Mitarbeiter', width: 30 }], rows: proof.others.map((p) => [p.number, p.name]) }
    return sheet(xlsx([s, who, ...(proof.others.length ? [none] : [])]), `Lohnnachweis ${y} ${client.name}.xlsx`)
  },
  'GET /payroll/:clientId/income/:employeeId': (c) => {
    const client = clientOf(c)
    const e = employee(c.db, client.id, number(c.params.employeeId))
    return file(incomePdf(c.db, client, e.id, (c.url.searchParams.get('purpose') ?? '').slice(0, 80)), `Verdienstbescheinigung ${fullName(e)}.pdf`)
  },
  'GET /payroll/:clientId/employer/:employeeId': (c) => {
    const client = clientOf(c)
    const e = employee(c.db, client.id, number(c.params.employeeId))
    return file(employerPdf(c.db, client, e.id), `Arbeitsbescheinigung ${fullName(e)}.pdf`)
  },
  /** Same columns as the import reads. */
  'GET /payroll/:clientId/people': (c) => {
    const client = clientOf(c)
    const list = employees(c.db, client.id, { who: 'active' })
    return fileResponse(csv(['Personalnummer', ...peopleColumns.map((x) => x.label)], list.map((e) => [String(e.number), ...peopleColumns.map((x) => x.write(e))])), `Mitarbeiter ${client.name}.csv`, csvMime)
  },
  'GET /payroll/:clientId/document/:employeeId/:id': (c) => {
    const client = clientOf(c)
    const doc = employeeDocument(c.db, client.id, number(c.params.employeeId), number(c.params.id))
    requireOpen(c, doc)
    c.audit('open', 'employeeDocument', doc.id)
    return fileResponse(readDocument(c.db, doc), doc.name, doc.mime, c.url.searchParams.get('download') === null)
  },
  'POST /payroll/:clientId/document/:employeeId': async (c) => {
    const client = clientOf(c, 'write')
    const { form, name, bytes } = await received(c)
    const mime = kinds.find(([, test]) => test(bytes))?.[0]
    if (!mime) throw new AppError('Bitte ein PDF oder ein Foto (JPG, PNG) wählen.')
    const folder = String(form.get('folder') ?? 'Sonstiges')
    if (!(employeeFolders as readonly string[]).includes(folder)) throw new AppError('Diesen Ordner gibt es nicht.')
    const employeeId = number(c.params.employeeId)
    const id = c.db.tx(() => {
      const documentId = addEmployeeDocument(c.db, client.id, { employeeId, folder, file: { name, mime, bytes, userId: c.user.id } })
      if (c.user.kind !== 'staff') notify(c.db, { clientId: client.id, to: 'firm', permission: 'lohn:read', title: `Neue Unterlage zu ${fullName(employee(c.db, client.id, employeeId))}: ${name}`, href: `/m/${client.id}/mitarbeiter?person=${employeeId}` })
      return documentId
    })
    return Response.json({ id })
  },
  'POST /payroll/:clientId/import/movements': async (c) => {
    const client = clientOf(c, 'write')
    const { form, bytes } = await received(c)
    const map = JSON.parse(String(form.get('map') || '{}')) as Record<string, unknown>
    const clean = Object.fromEntries(Object.entries(map).filter((e): e is [string, string] => typeof e[1] === 'string' && /^\d{1,5}$/.test(e[1])))
    const month = zMonth.parse(form.get('month'))
    return Response.json(importMovements(c.db, client, month, await readList(bytes, 'movements', month), { commit: form.get('commit') === '1', map: clean, userId: c.user.id }))
  },
  'POST /payroll/:clientId/import/answers': async (c) => {
    const client = clientOf(c, 'write')
    const { bytes } = await received(c)
    return Response.json(importAnswers(c.db, client, await readList(bytes, 'answers'), c.user.id))
  },
  'POST /payroll/:clientId/import/people': async (c) => {
    const client = clientOf(c, 'write')
    const { form, bytes } = await received(c)
    return Response.json(importPeople(c.db, client, await readList(bytes, 'people', insurerList), form.get('commit') === '1', c.user.id))
  },
}
