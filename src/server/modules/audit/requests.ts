import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { questions, type RequestKind, requestKinds, type RequestState, requestState, requestStates } from '../../../core/audit/requests.ts'
import { entityOf } from '../../../core/closing/entity.ts'
import { formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, fileResponse, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { letterPdf, plainTable, reportPdf } from '../../pdf.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { getChart } from '../ledger/chart.ts'
import { balancesAt } from '../reports/data.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { getFile } from './file.ts'
import { keepPaper } from './papers.ts'

/** Confirmations of banks, lawyers and others at the balance sheet date. Customers and suppliers have their own under "Offene Posten". */

interface Row {
  id: number
  fileId: number
  clientId: number
  kind: RequestKind
  name: string
  street: string | null
  zip: string | null
  city: string | null
  replyBy: string
  accounts: string
  sentAt: string | null
  remindedAt: string | null
  answeredAt: string | null
  result: 'agreed' | 'differs' | 'none' | null
  note: string | null
  documentId: number | null
}
export interface RequestView extends Omit<Row, 'accounts' | 'fileId' | 'clientId'> {
  state: RequestState
  /** Balance here and as the bank states it, debit positive. */
  accounts: { account: string; name: string; ours: number; theirs: number | null }[]
}

function rowOf(db: Db, clientId: number, id: number): Row {
  const row = db.one<Row>('SELECT * FROM auditRequests WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Anfrage gibt es nicht.', undefined, 404)
  return row
}
const open = (db: Db, clientId: number, id: number): Row => {
  const row = rowOf(db, clientId, id)
  getFile(db, clientId, row.fileId)
  return row
}

export function requestsOf(db: Db, c: Client, fy: FiscalYear, fileId: number): RequestView[] {
  const rows = db.all<Row>('SELECT * FROM auditRequests WHERE fileId = ? ORDER BY kind, name, id', [fileId])
  if (!rows.length) return []
  const chart = getChart(db, c)
  const balances = new Map(balancesAt(db, c, fy, fy.end).list.map((b) => [b.account.nr, b.amount]))
  return rows.map(({ accounts, fileId: _f, clientId: _c, ...r }) => ({
    ...r, state: requestState(r, today()), accounts: json<{ account: string; theirs: number | null }[]>(accounts, []).map((a) => ({ ...a, name: chart.get(a.account)?.name ?? '', ours: balances.get(a.account) ?? 0 })),
  }))
}
/** Names to start with: the banks of the bank accounts, with the ledger accounts they belong to. */
const suggestions = (db: Db, clientId: number): { name: string; accounts: string[] }[] =>
  [...Map.groupBy(db.all<{ name: string; account: string }>("SELECT COALESCE(NULLIF(bankName, ''), name) AS name, account FROM bankAccounts WHERE clientId = ? ORDER BY account", [clientId]), (r) => r.name)].map(([name, list]) => ({ name, accounts: list.map((l) => l.account) }))

const letter = { kind: z.enum(Object.keys(requestKinds) as [RequestKind]), name: z.string().trim().min(1, 'Bitte den Empfänger angeben.').max(160), street: z.string().trim().max(120).default(''), zip: z.string().trim().max(12).default(''), city: z.string().trim().max(80).default(''), replyBy: zDate, accounts: z.array(z.string().max(12)).max(40).default([]) }

export const requestsApi = {
  requestBanks: client('beratung:read', {}, (c) => (c.can('rewe:read') ? suggestions(c.db, c.clientId) : [])),
  addRequest: client('beratung:write', { fileId: zId, id: zId.optional(), ...letter }, (c, { fileId, id, accounts, ...i }) => {
    const file = getFile(c.db, c.clientId, fileId)
    const chart = getChart(c.db, c.client)
    for (const nr of accounts) if (!chart.get(nr)) throw new AppError(`Konto ${nr} gibt es nicht.`, 'accounts')
    const values = { ...i, accounts: JSON.stringify(accounts.map((account) => ({ account, theirs: null }))) }
    if (!id) return c.db.insert('auditRequests', { fileId: file.id, clientId: c.clientId, ...values, createdAt: new Date().toISOString(), createdBy: c.user.id })
    if (open(c.db, c.clientId, id).result) throw new AppError('Diese Anfrage ist schon beantwortet.')
    c.db.update('auditRequests', id, values)
    return id
  }),
  sendRequest: client('beratung:write', { ids: z.array(zId).min(1).max(100), date: zDate, reminder: z.boolean().default(false) }, (c, i) => {
    for (const id of i.ids) {
      const row = open(c.db, c.clientId, id)
      if (i.reminder && !row.sentAt) throw new AppError(`${row.name}: Der erste Brief ist noch nicht verschickt.`)
      c.db.update('auditRequests', id, i.reminder ? { remindedAt: i.date } : { sentAt: i.date })
    }
    c.audit(i.reminder ? 'remind' : 'send', 'auditRequest', i.ids.join(','), { date: i.date })
    return true
  }),
  answerRequest: client('beratung:write', { id: zId, answeredAt: zDate.nullable(), result: z.enum(['agreed', 'differs', 'none']).nullable(), note: z.string().trim().max(2000).default(''), accounts: z.array(z.object({ account: z.string().max(12), theirs: zCents.nullable() })).max(40).default([]) }, (c, i) => {
    const row = open(c.db, c.clientId, i.id)
    if (i.result === 'none' && !i.note) throw new AppError('Bitte festhalten, wie ohne Antwort geprüft wurde.', 'note')
    if ((i.result === 'agreed' || i.result === 'differs') && !i.answeredAt) throw new AppError('Bitte den Tag der Antwort angeben.', 'answeredAt')
    if (i.result === 'differs' && !i.note) throw new AppError('Bitte die Differenz erklären.', 'note')
    const known = json<{ account: string; theirs: number | null }[]>(row.accounts, [])
    const accounts = known.map((a) => ({ ...a, theirs: i.accounts.find((x) => x.account === a.account)?.theirs ?? null }))
    if (i.result === 'agreed') {
      const view = requestsOf(c.db, c.client, fiscalYear(c.db, c.clientId, getFile(c.db, c.clientId, row.fileId).fiscalYearId), row.fileId).find((r) => r.id === row.id)!
      const off = view.accounts.find((a) => { const theirs = accounts.find((x) => x.account === a.account)!.theirs; return theirs !== null && theirs !== a.ours })
      if (off) throw new AppError(`Konto ${off.account}: Hier stehen ${formatEuro(off.ours)}. Das weicht von der Antwort ab.`, 'result')
    }
    c.db.update('auditRequests', row.id, { answeredAt: i.answeredAt, result: i.result, note: i.note || null, accounts: JSON.stringify(accounts) })
    c.audit('answer', 'auditRequest', row.id, { result: i.result, answeredAt: i.answeredAt })
    return true
  }),
  removeRequest: client('beratung:write', { id: zId }, (c, i) => {
    const row = open(c.db, c.clientId, i.id)
    if (row.sentAt) throw new AppError('Der Brief ist schon verschickt. Bitte festhalten, wie ohne Antwort geprüft wurde.')
    return c.db.remove('auditRequests', row.id) > 0
  }),
}

/** The client asks and signs, because only the client may release a bank or a lawyer from secrecy; the answer goes straight to the auditor. */
function requestPdf(db: Db, c: Client, fy: FiscalYear, r: Row): Promise<Uint8Array> {
  const firm = getSetting<FirmProfile>(db, 'firm', { name: '' })
  const answerTo = [firm.name, firm.street, [firm.zip, firm.city].filter(Boolean).join(' '), firm.email].filter(Boolean).join(', ')
  const day = formatDate(fy.end)
  const chart = getChart(db, c)
  const accounts = json<{ account: string }[]>(r.accounts, [])
  const ibans = new Map(db.all<{ account: string; iban: string | null }>('SELECT account, iban FROM bankAccounts WHERE clientId = ?', [c.id]).map((b) => [b.account, b.iban]))
  const content: Content[] = [
    ...(r.remindedAt ? [`unser Schreiben vom ${formatDate(r.sentAt!)} ist noch ohne Antwort. Wir bitten Sie noch einmal um Ihre Auskunft.`, '\n'] : []),
    `Der Jahresabschluss zum ${day} wird geprüft. Bitte teilen Sie unserem Prüfer dafür mit, was in Ihren Unterlagen steht:`, '\n',
    { ol: questions(r.kind, day), margin: [0, 0, 0, 8] },
    ...(accounts.length ? ['Uns sind diese Konten bekannt. Bitte nennen Sie auch jedes weitere:', { ul: accounts.map((a) => ibans.get(a.account) || chart.get(a.account)?.name || a.account), margin: [0, 2, 0, 8] } as Content] : []),
    'Gibt es zu einem Punkt nichts, schreiben Sie das bitte dazu.', '\n',
    { text: [`Bitte senden Sie die Antwort bis zum ${formatDate(r.replyBy)} direkt an `, { text: answerTo, bold: true }, r.kind === 'lawyer' ? '. Für diese Auskunft entbinden wir Sie von der Verschwiegenheit. Ihr Honorar dafür berechnen Sie bitte uns.' : r.kind === 'bank' ? '. Für diese Auskunft befreien wir Sie vom Bankgeheimnis. Entgelte dafür belasten Sie bitte unserem Konto.' : '.'] }, '\n', '\n',
    'Mit freundlichen Grüßen', '\n', '\n', '\n', '______________________________', { text: `${c.name}, ${entityOf(c).signs}`, style: 'muted' },
  ]
  return letterPdf(db, { from: { name: c.name, street: c.street, zip: c.zip, city: c.city }, to: { name: r.name, street: r.street, zip: r.zip, city: r.city }, date: r.remindedAt ?? r.sentAt ?? today(), subject: `${r.remindedAt ? 'Erinnerung: ' : ''}Auskunft für die Prüfung des Jahresabschlusses zum ${day}`, content: ['Sehr geehrte Damen und Herren,', '\n', ...content] })
}

const dayText = (d: string | null) => (d ? formatDate(d) : '–')
export const requestTable = (list: RequestView[]): Content => ({
  table: { headerRows: 1, dontBreakRows: true, widths: ['*', 62, 52, 52, 80], body: [
    ['Empfänger', 'Art', 'Verschickt', 'Antwort', 'Stand'].map((text) => ({ text, style: 'th' })),
    ...list.map((r) => [
      { stack: [r.name, ...r.accounts.map((a) => ({ text: `${a.account} ${a.name}: hier ${formatEuro(a.ours)}${a.theirs === null ? '' : `, Bank ${formatEuro(a.theirs)}${a.ours === a.theirs ? '' : `, Differenz ${formatEuro(a.ours - a.theirs)}`}`}`, fontSize: 8, style: 'muted' })), ...(r.note ? [{ text: r.note, fontSize: 8, italics: true }] : [])] },
      requestKinds[r.kind], `${dayText(r.sentAt)}${r.remindedAt ? `\nerinnert ${formatDate(r.remindedAt)}` : ''}`, dayText(r.answeredAt), requestStates[r.state],
    ]),
  ] }, layout: plainTable, margin: [0, 2, 0, 8],
})

export const requestRoutes = {
  'GET /audit/:clientId/request/:id/letter.pdf': async (c: RouteCtx) => {
    const mandant = c.requireClient(Number(c.params.clientId), 'beratung:read')
    c.requireClient(mandant.id, 'rewe:read')
    const row = rowOf(c.db, mandant.id, Number(c.params.id))
    return fileResponse(await requestPdf(c.db, mandant, fiscalYear(c.db, mandant.id, getFile(c.db, mandant.id, row.fileId, false).fiscalYearId), row), `Auskunft ${row.name}.pdf`, 'application/pdf', true)
  },
  'GET /audit/:clientId/requests/:id/list.pdf': async (c: RouteCtx) => {
    const mandant = c.requireClient(Number(c.params.clientId), 'beratung:read')
    c.requireClient(mandant.id, 'rewe:read')
    const file = getFile(c.db, mandant.id, Number(c.params.id), false)
    const fy = fiscalYear(c.db, mandant.id, file.fiscalYearId)
    const list = requestsOf(c.db, mandant, fy, file.id)
    if (!list.length) throw new AppError('Es gibt noch keine Anfragen.')
    return fileResponse(await reportPdf(c.db, mandant, { title: 'Bestätigungen Dritter', subtitle: `Stichtag ${formatDate(fy.end)}`, content: [requestTable(list)] }), `Bestätigungen ${mandant.name}.pdf`, 'application/pdf', true)
  },
  'POST /audit/:clientId/request/:id/answer': async (c: RouteCtx) => {
    const mandant = c.requireClient(Number(c.params.clientId), 'beratung:write')
    const row = open(c.db, mandant.id, Number(c.params.id))
    const upload = (await c.req.formData()).get('file')
    if (!(upload instanceof File)) throw new AppError('Es kam keine Datei an.')
    const bytes = new Uint8Array(await upload.arrayBuffer())
    const documentId = c.db.tx(() => {
      const id = keepPaper(c, mandant.id, getFile(c.db, mandant.id, row.fileId), upload, bytes, `Antwort ${row.name}`)
      c.db.update('auditRequests', row.id, { documentId: id })
      return id
    })
    c.audit('attach', 'auditRequest', row.id, { documentId })
    return Response.json({ documentId })
  },
}
