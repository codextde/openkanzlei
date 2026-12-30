import type { Content, TableCell } from 'pdfmake/interfaces'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import { formatEuro, sum } from '../../../core/money.ts'
import { type ConfirmationState, confirmationState } from '../../../core/opos/confirmation.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, type RouteCtx } from '../../module.ts'
import { moneyCell, plainTable, reportPdf } from '../../pdf.ts'
import type { Sheet } from '../../xlsx.ts'
import { getDocument, readDocument, saveDocument } from '../files/service.ts'
import type { Partner } from '../ledger/service.ts'
import { confirmationPdf } from './letters.ts'
import { kindNames } from './lists.ts'
import { mergePdfs } from './mergepdf.ts'
import { type Item, items } from './service.ts'

interface Row {
  id: number
  account: string
  kind: 'customer' | 'supplier'
  name: string
  asOf: string
  balance: number
  sentAt: string
  replyBy: string
  documentId: number | null
  reminders: number
  remindedAt: string | null
  answeredAt: string | null
  theirBalance: number | null
  note: string | null
  resolved: number
  answerId: number | null
}
/** missing: they may not have booked this item. transit: booked by us after the day, by them before. */
export interface Clue {
  kind: 'missing' | 'transit'
  type: Item['type']
  doc1: string | null
  text: string | null
  date: string
  amount: number
}
export interface Confirmation extends Omit<Row, 'resolved'> {
  resolved: boolean
  /** The balance of that day in the books as they are now. */
  now: number
  difference: number
  state: ConfirmationState
  clues: Clue[]
}

const partnerOf = (db: Db, clientId: number, account: string): Partner => {
  const partner = db.one<Partner>('SELECT * FROM partners WHERE clientId = ? AND account = ?', [clientId, account])
  if (!partner) throw new AppError('Diesen Debitor oder Kreditor gibt es nicht.', undefined, 404)
  return partner
}
const rowOf = (db: Db, clientId: number, id: number): Row => {
  const row = db.one<Row>('SELECT * FROM opConfirmations WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Saldenbestätigung gibt es nicht.', undefined, 404)
  return row
}

/** Items that are exactly the difference: open on the day, or booked within the month after it. */
function cluesFor(open: Item[], later: Item[], row: Row): Clue[] {
  const difference = Math.abs(row.balance - row.theirBalance!)
  const clue = (kind: Clue['kind']) => (i: Item): Clue => ({ kind, type: i.type, doc1: i.doc1, text: i.text, date: i.date, amount: i.amount })
  return [...open.filter((i) => Math.abs(i.open) === difference).map(clue('missing')), ...later.filter((i) => i.posted > row.asOf && Math.abs(i.amount) === difference).map(clue('transit'))].slice(0, 5)
}

export function confirmations(db: Db, clientId: number, day = today()): Confirmation[] {
  const rows = db.all<Row>('SELECT * FROM opConfirmations WHERE clientId = ? ORDER BY asOf DESC, account', [clientId])
  return [...Map.groupBy(rows, (r) => r.asOf)].flatMap(([asOf, list]) => {
    const byAccount = Map.groupBy(items(db, clientId, { asOf }), (i) => i.account)
    return list.map((row): Confirmation => {
      const open = byAccount.get(row.account) ?? []
      const now = sum(open.map((i) => i.open))
      const answer = { ...row, resolved: Boolean(row.resolved), now }
      const state = confirmationState(answer, day)
      const differs = row.theirBalance !== null && row.theirBalance !== row.balance
      const later = differs ? items(db, clientId, { account: row.account, asOf: addDays(asOf, 31), settled: true }) : []
      return { ...answer, state, difference: row.theirBalance === null ? 0 : row.balance - row.theirBalance, clues: differs ? cluesFor(open, later, row) : [] }
    })
  })
}

const file = (db: Db, client: Client, partner: Partner, bytes: Uint8Array, asOf: string, day: string, userId: number | null, reminder = false): number =>
  saveDocument(db, { clientId: client.id, name: `Saldenbestätigung ${partner.account} ${asOf}${reminder ? ' Erinnerung' : ''}.pdf`, mime: 'application/pdf', bytes, kind: 'letter', status: 'filed', folder: 'Saldenbestätigungen', title: `Saldenbestätigung ${partner.name}`, date: day, partnerId: partner.id, partnerName: partner.name, source: 'opos', userId })

/** Writes the letters and puts them on the list. Accounts that already have one for this day are left out. */
export async function createConfirmations(db: Db, client: Client, i: { kind: 'customer' | 'supplier'; accounts: string[]; asOf: string; replyBy: string }, userId: number | null, day = today()): Promise<{ ids: number[]; skipped: number }> {
  const groups = Map.groupBy(items(db, client.id, { asOf: i.asOf }), (x) => x.account)
  const wanted = i.accounts.length ? [...new Set(i.accounts)] : [...groups].filter(([, list]) => list[0]!.kind === i.kind).map(([account]) => account)
  if (wanted.length === 0) throw new AppError('An diesem Tag ist nichts offen.')
  const known = new Set(db.all<{ account: string }>('SELECT account FROM opConfirmations WHERE clientId = ? AND asOf = ?', [client.id, i.asOf]).map((r) => r.account))
  const letters = await Promise.all(wanted.filter((account) => !known.has(account)).map(async (account) => {
    const partner = partnerOf(db, client.id, account)
    const list = groups.get(account) ?? []
    return { partner, balance: sum(list.map((x) => x.open)), bytes: await confirmationPdf(db, client, partner, list, i.asOf, i.replyBy, { date: day }) }
  }))
  const ids = db.tx(() => letters.map(({ partner, balance, bytes }) =>
    db.insert('opConfirmations', { clientId: client.id, account: partner.account, kind: partner.kind, name: partner.name, asOf: i.asOf, balance, sentAt: day, replyBy: i.replyBy, documentId: file(db, client, partner, bytes, i.asOf, day, userId), createdBy: userId })))
  return { ids, skipped: wanted.length - letters.length }
}

/** Second letter with a new date. It shows the balance as the books say now. */
export async function remindConfirmations(db: Db, client: Client, i: { ids: number[]; replyBy: string }, userId: number | null, day = today()): Promise<number> {
  const rows = i.ids.map((id) => rowOf(db, client.id, id))
  if (rows.some((r) => r.answeredAt)) throw new AppError('Einer der Partner hat schon geantwortet.')
  const letters = await Promise.all(rows.map(async (row) => {
    const partner = partnerOf(db, client.id, row.account)
    const list = items(db, client.id, { account: row.account, asOf: row.asOf })
    return { row, partner, balance: sum(list.map((x) => x.open)), bytes: await confirmationPdf(db, client, partner, list, row.asOf, i.replyBy, { date: day, first: row.sentAt }) }
  }))
  db.tx(() => {
    for (const { row, partner, balance, bytes } of letters) db.update('opConfirmations', row.id, { balance, replyBy: i.replyBy, reminders: row.reminders + 1, remindedAt: day, documentId: file(db, client, partner, bytes, row.asOf, day, userId, true) })
  })
  return letters.length
}

export interface AnswerInput {
  /** null takes the answer back. */
  answeredAt: string | null
  theirBalance: number | null
  note: string | null
  resolved: boolean
}
export function answerConfirmation(db: Db, clientId: number, id: number, i: AnswerInput): void {
  const row = rowOf(db, clientId, id)
  if (i.answeredAt === null) return void db.update('opConfirmations', id, { answeredAt: null, theirBalance: null, note: i.note, resolved: false })
  if (i.theirBalance === null) throw new AppError('Bitte den Saldo aus der Antwort eintragen.', 'theirBalance')
  const resolved = i.resolved && i.theirBalance !== row.balance
  if (resolved && !i.note?.trim()) throw new AppError('Bitte notieren, woher die Differenz kommt.', 'note')
  db.update('opConfirmations', id, { answeredAt: i.answeredAt, theirBalance: i.theirBalance, note: i.note, resolved })
}

export function removeConfirmation(db: Db, clientId: number, id: number): void {
  if (rowOf(db, clientId, id).answeredAt) throw new AppError('Der Partner hat schon geantwortet. Bitte zuerst die Antwort zurücknehmen.')
  db.remove('opConfirmations', id)
}

export const confirmationLetters = (db: Db, clientId: number, ids: number[]): Uint8Array => {
  const documents = ids.map((id) => rowOf(db, clientId, id).documentId).filter((id) => id !== null)
  if (documents.length === 0) throw new AppError('Bitte Briefe auswählen.')
  return mergePdfs(documents.map((id) => readDocument(db, getDocument(db, clientId, id))))
}

/** The signed reply, as a scan. */
export async function uploadAnswer(c: RouteCtx): Promise<Response> {
  const client = c.requireClient(Number(c.params.clientId), 'rewe:write')
  const row = rowOf(c.db, client.id, Number(c.params.id))
  const upload = (await c.req.formData()).get('file')
  if (!(upload instanceof File)) throw new AppError('Es kam keine Datei an.')
  if (!/^(application\/pdf|image\/(jpeg|png|webp|heic))$/.test(upload.type)) throw new AppError('Möglich sind PDF und Bilder.')
  const bytes = new Uint8Array(await upload.arrayBuffer())
  const answerId = c.db.tx(() => {
    const id = saveDocument(c.db, { clientId: client.id, name: upload.name, mime: upload.type, bytes, kind: 'letter', status: 'filed', folder: 'Saldenbestätigungen', title: `Antwort ${row.name} zum ${formatDate(row.asOf)}`, partnerName: row.name, source: 'opos', userId: c.user.id })
    c.db.update('opConfirmations', row.id, { answerId: id })
    return id
  })
  c.audit('attach', 'balanceConfirmation', row.id, { answerId })
  return Response.json({ answerId })
}

export const stateNames: Record<ConfirmationState, string> = { open: 'Antwort steht aus', late: 'Frist abgelaufen', agreed: 'bestätigt', differs: 'Differenz offen', resolved: 'Differenz geklärt' }

/** Sheet for the working papers: every letter with its answer. */
export function confirmationListPdf(db: Db, client: Client, asOf: string): Promise<Uint8Array> {
  const rows = confirmations(db, client.id).filter((r) => r.asOf === asOf)
  const th = (text: string, right = false): TableCell => ({ text, style: 'th', alignment: right ? 'right' : 'left' })
  const content: Content[] = (['customer', 'supplier'] as const).flatMap((kind): Content[] => {
    const list = rows.filter((r) => r.kind === kind)
    if (list.length === 0) return []
    const confirmed = list.filter((r) => r.state === 'agreed' || r.state === 'resolved')
    const total = sum(list.map((r) => Math.abs(r.balance)))
    return [
      { text: kindNames[kind], style: 'h2' },
      {
        table: {
          headerRows: 1, dontBreakRows: true, widths: [40, '*', 48, 66, 50, 66, 60, 90, 130],
          body: [
            [th('Konto'), th('Name'), th('Brief'), th('Unser Saldo', true), th('Antwort'), th('Ihr Saldo', true), th('Differenz', true), th('Stand'), th('Bemerkung')],
            ...list.map((r): TableCell[] => [r.account, r.name, formatDate(r.sentAt), moneyCell(r.balance), formatDate(r.answeredAt), moneyCell(r.theirBalance), moneyCell(r.difference || null), stateNames[r.state], [r.note, r.reminders ? `Erinnert am ${formatDate(r.remindedAt)}` : ''].filter(Boolean).join('. ')]),
          ],
        },
        layout: plainTable, margin: [0, 0, 0, 6],
      },
      { text: `${confirmed.length} von ${list.length} Salden bestätigt oder geklärt, das sind ${formatEuro(sum(confirmed.map((r) => Math.abs(r.balance))))} von ${formatEuro(total)}.`, style: 'muted', margin: [0, 0, 0, 14] },
    ]
  })
  return reportPdf(db, client, { title: 'Saldenbestätigungen', subtitle: `Salden zum ${formatDate(asOf)}`, landscape: true, content: content.length ? content : [{ text: 'Für diesen Tag gibt es keine Briefe.' }] })
}

export function confirmationSheets(db: Db, client: Client, asOf: string): Sheet[] {
  const rows = confirmations(db, client.id).filter((r) => r.asOf === asOf)
  return [{
    name: 'Saldenbestätigungen', title: [`Saldenbestätigungen ${client.name}`, `Salden zum ${formatDate(asOf)}`],
    columns: [{ label: 'Art', width: 11 }, { label: 'Konto', width: 10 }, { label: 'Name', width: 32 }, { label: 'Brief', type: 'date' }, { label: 'Erinnert', type: 'date' }, { label: 'Unser Saldo', type: 'money' }, { label: 'Antwort', type: 'date' }, { label: 'Ihr Saldo', type: 'money' }, { label: 'Differenz', type: 'money' }, { label: 'Stand', width: 20 }, { label: 'Bemerkung', width: 44 }],
    rows: rows.map((r) => [kindNames[r.kind], r.account, r.name, r.sentAt, r.remindedAt, r.balance, r.answeredAt, r.theirBalance, r.theirBalance === null ? null : r.difference, stateNames[r.state], r.note]),
  }]
}
