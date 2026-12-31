import { z } from 'zod'
import { formatDate, today } from '../../../core/dates.ts'
import { type AccountInvoice, matterAccount, type MatterAccount, type Outlay } from '../../../core/legal/account.ts'
import { formatEuro } from '../../../core/money.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Ctx, fileResponse, type RouteCtx, zCents, zDate, zId } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { h2, keep, small, table } from '../advisory/printKit.ts'
import { bookTransaction, getTransaction, undoTransaction } from '../bank/booking.ts'
import { addPayment } from '../practice/feeMoney.ts'
import { type InvoiceRow, openSql } from '../practice/fees.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { desk, matterOf, type MatterRow, openMatter, partOf, routeMatter } from './base.ts'
import { insertMoney } from './money.ts'
import { moneyEntries } from './moneyData.ts'
import { outlayAccount, ownBooks, trustBooks, tryPostMoney } from './trust.ts'

/** What may be charged with VAT on top; the text goes onto the invoice (§ 10 Abs. 2 RVG). */
export const expenseRules = {
  7000: 'Kopien und Ausdrucke', 7001: 'Post und Telekommunikation', 7003: 'Fahrt mit eigenem Auto', 7004: 'Bahn, Flug, Taxi', 7005: 'Tage- und Abwesenheitsgeld', 7006: 'Übernachtung, Parken', 7: 'Aktenversendung, Auskünfte und andere Aufwendungen',
} as const
const lawOf = (rule: number) => (rule === 7 ? 'Vorbemerkung 7 Abs. 1 VV RVG' : `Nr. ${rule} VV RVG`)

export interface InvoiceLine extends AccountInvoice {
  title: string
  due: string
  open: number
}
export interface OutlayRow extends Outlay {
  matterId: number
  transactionId: number | null
}
interface Expense {
  id: number
  date: string
  text: string
  amount: number
  invoiceId: number | null
}
export const outlaysOf = (db: Db, matterId: number) => db.all<OutlayRow>('SELECT * FROM legalOutlays WHERE matterId = ? ORDER BY date, id', [matterId])
export const expensesOf = (db: Db, matterId: number) => db.all<Expense>('SELECT e.id, e.date, e.text, e.amount, e.invoiceId FROM legalExpenses l JOIN feeExpenses e ON e.id = l.expenseId WHERE l.matterId = ? ORDER BY e.date, e.id', [matterId])
const invoicesOf = (db: Db, matterId: number) =>
  db.all<Omit<InvoiceLine, 'advanceUsed'> & { advanceUsed: number }>(
    `SELECT i.id, i.number, i.date, i.kind, i.gross, i.deducted, i.status, i.title, i.due, CASE WHEN i.kind = 'credit' OR i.status = 'draft' THEN 0 ELSE ${openSql} END AS open, EXISTS (SELECT 1 FROM feeDeductions d JOIN feeInvoices x ON x.id = d.invoiceId WHERE d.advanceId = i.id AND x.status = 'issued') AS advanceUsed
     FROM feeInvoices i WHERE i.id IN (SELECT invoiceId FROM legalInvoices WHERE matterId = $matter) OR (i.status = 'issued' AND i.cancels IN (SELECT invoiceId FROM legalInvoices WHERE matterId = $matter)) ORDER BY i.date, i.id`, { matter: matterId })
    .map((i) => ({ ...i, advanceUsed: Boolean(i.advanceUsed) }))

export interface AccountView extends MatterAccount {
  invoices: InvoiceLine[]
  outlayRows: OutlayRow[]
  expenses: Expense[]
}
export function accountOf(db: Db, matterId: number): AccountView {
  const invoices = invoicesOf(db, matterId)
  const outlayRows = outlaysOf(db, matterId)
  const expenses = expensesOf(db, matterId)
  const payments = db.all<{ invoiceId: number; date: string; amount: number; note: string | null }>('SELECT invoiceId, date, amount, note FROM feePayments WHERE invoiceId IN (SELECT value FROM json_each(?)) ORDER BY date, id', [JSON.stringify(invoices.map((i) => i.id))])
  return { ...matterAccount({ invoices, payments, outlays: outlayRows, expenses, money: moneyEntries(db, matterId) }), invoices, outlayRows, expenses }
}
/** Lines of the firm's own bank accounts nobody has booked, without the trust account. */
function mustSeeBank(c: Ctx, level: 'read' | 'write') {
  const own = ownBooks(c.db)
  if (!own) throw new AppError('Die Kanzlei führt hier noch keine eigenen Bücher.')
  if (!c.can(`bank:${level}`, own.id)) throw new AppError('Für die Bücher der Kanzlei fehlt das Recht.', undefined, 403)
  return { own, trust: trustBooks(c.db)?.bank.id ?? null }
}
export const addOutlay = (db: Db, matter: MatterRow, i: { date: string; direction: 'in' | 'out'; amount: number; party: string; text: string; transactionId?: number }, userId: number) => db.insert('legalOutlays', { matterId: matter.id, ...i, createdAt: new Date().toISOString(), createdBy: userId })

const party = z.string().trim().min(2, 'Name fehlt').max(160)
const label = z.string().trim().min(2, 'Bitte benennen').max(160)

export const accountApi = {
  account: desk('read', { matterId: zId }, (c, i) => {
    const matter = matterOf(c, i.matterId, 'read')
    const own = ownBooks(c.db)
    return { ...accountOf(c.db, matter.id), ownBank: own !== null && c.can('bank:read', own.id) }
  }),
  /** Costs of the firm that go onto the next invoice of this matter, with VAT. */
  addExpense: desk('write', { matterId: zId, rule: z.number().refine((n) => n in expenseRules, 'Bitte die Art wählen'), date: zDate, text: label, amount: zCents.positive('Betrag fehlt') }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    if (i.date > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'date')
    return c.db.tx(() => {
      const id = c.db.insert('feeExpenses', { clientId: matter.clientId, date: i.date, text: `${i.text}, ${lawOf(i.rule)}`, amount: i.amount, createdAt: new Date().toISOString(), createdBy: c.user.id })
      c.db.insert('legalExpenses', { expenseId: id, matterId: matter.id })
      return { id }
    })
  }),
  removeExpense: desk('write', { id: zId }, (c, i) => {
    const row = c.db.one<{ matterId: number; invoiceId: number | null }>('SELECT l.matterId, e.invoiceId FROM legalExpenses l JOIN feeExpenses e ON e.id = l.expenseId WHERE e.id = ?', [i.id])
    if (!row) throw new AppError('Diese Auslage gibt es nicht.', undefined, 404)
    openMatter(c, row.matterId)
    if (row.invoiceId) throw new AppError('Diese Auslage steht schon auf einer Rechnung.')
    c.db.remove('feeExpenses', i.id)
    c.audit('removeExpense', 'legalMatter', row.matterId, i)
    return true
  }),
  /** Court fees and the like, paid in the name of the client: no VAT (§ 10 Abs. 1 S. 4 UStG). */
  addOutlay: desk('write', { matterId: zId, date: zDate, direction: z.enum(['in', 'out']), amount: zCents.positive('Betrag fehlt'), party, text: label }, (c, { matterId, ...i }) => {
    const matter = openMatter(c, matterId)
    if (i.date > today()) throw new AppError('Der Tag liegt in der Zukunft.', 'date')
    const id = addOutlay(c.db, matter, i, c.user.id)
    c.audit('create', 'legalOutlay', id, { matterId, ...i })
    return { id }
  }),
  removeOutlay: desk('write', { id: zId }, (c, i) => {
    const row = partOf<OutlayRow>(c, 'legalOutlays', i.id, 'Diese Auslage')
    return c.db.tx(() => {
      if (row.transactionId) {
        const { own } = mustSeeBank(c, 'write')
        if (c.db.value('SELECT 1 FROM bankLinks WHERE transactionId = ?', [row.transactionId])) undoTransaction(c.db, own.id, row.transactionId, c.user.id)
      }
      c.db.remove('legalOutlays', row.id)
      c.audit('delete', 'legalOutlay', row.id, row)
      return true
    })
  }),
  bankLines: desk('read', {}, (c) => {
    const { own, trust } = mustSeeBank(c, 'read')
    return c.db.all<{ id: number; date: string; amount: number; name: string | null; text: string }>(
      'SELECT t.id, t.date, t.amount, t.name, t.text FROM bankTransactions t WHERE t.clientId = ? AND t.bankAccountId IS NOT ? AND t.ignored = 0 AND NOT EXISTS (SELECT 1 FROM bankLinks l WHERE l.transactionId = t.id) ORDER BY t.date DESC, t.id DESC LIMIT 500', [own.id, trust])
  }),
  /** Takes court fees straight from the bank statement of the firm and books them there. */
  outlayFromBank: desk('write', { matterId: zId, transactionId: zId, party, text: label }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    const { own, trust } = mustSeeBank(c, 'write')
    return c.db.tx(() => {
      const tx = getTransaction(c.db, own.id, i.transactionId)
      if (tx.bankAccountId === trust) throw new AppError('Umsätze des Anderkontos gehören zum Fremdgeld.')
      bookTransaction(c.db, own, { id: tx.id, lines: [{ amount: tx.amount, contra: outlayAccount(c.db, own), doc1: matter.number, text: `${i.text}, ${i.party}`.slice(0, 60) }] }, c.user.id)
      const id = addOutlay(c.db, matter, { date: tx.date, direction: tx.amount < 0 ? 'out' : 'in', amount: Math.abs(tx.amount), party: i.party, text: i.text, transactionId: tx.id }, c.user.id)
      c.audit('create', 'legalOutlay', id, i)
      return { id }
    })
  }),

  /** Invoices of the client that belong to no matter yet. */
  freeInvoices: desk('read', { matterId: zId }, (c, i) =>
    c.db.all<{ id: number; number: string | null; title: string; date: string; gross: number }>("SELECT id, number, title, date, gross FROM feeInvoices WHERE clientId = ? AND kind <> 'credit' AND id NOT IN (SELECT invoiceId FROM legalInvoices) ORDER BY date DESC, id DESC LIMIT 200", [matterOf(c, i.matterId, 'read').clientId])),
  linkInvoices: desk('write', { matterId: zId, ids: z.array(zId).min(1, 'Bitte eine Rechnung wählen').max(100) }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    return c.db.tx(() => {
      for (const id of i.ids) {
        if (!c.db.value('SELECT id FROM feeInvoices WHERE id = ? AND clientId = ?', [id, matter.clientId])) throw new AppError('Diese Rechnung gehört nicht zum Mandanten der Akte.')
        if (c.db.value('SELECT 1 FROM legalInvoices WHERE invoiceId = ?', [id])) throw new AppError('Diese Rechnung gehört schon zu einer Akte.')
        c.db.insert('legalInvoices', { invoiceId: id, matterId: matter.id })
      }
      c.audit('linkInvoices', 'legalMatter', matter.id, i)
      return true
    })
  }),
  /** Fees taken from client money, only with an issued invoice (§ 4 Abs. 2 BORA). */
  payFromMoney: desk('write', { matterId: zId, invoiceId: zId, amount: zCents.positive('Betrag fehlt'), date: zDate }, (c, i) => {
    const matter = openMatter(c, i.matterId)
    const invoice = c.db.one<InvoiceRow & { open: number }>(`SELECT i.*, ${openSql} AS open FROM feeInvoices i JOIN legalInvoices l ON l.invoiceId = i.id WHERE i.id = ? AND l.matterId = ?`, [i.invoiceId, matter.id])
    if (!invoice || invoice.status !== 'issued' || invoice.kind === 'credit') throw new AppError('Bitte eine ausgestellte Rechnung dieser Akte wählen.', 'invoiceId')
    if (i.amount > invoice.open) throw new AppError(`Auf der Rechnung sind nur ${formatEuro(invoice.open)} offen.`, 'amount')
    return c.db.tx(() => {
      const row = insertMoney(c, matter, { date: i.date, direction: 'out', amount: i.amount, party: getSetting<FirmProfile>(c.db, 'firm', { name: 'Kanzlei' }).name, purpose: `Honorar, Rechnung ${invoice.number}` })
      addPayment(c.db, invoice.id, { date: i.date, amount: i.amount, method: 'setoff', note: 'aus Fremdgeld' }, c.user.id)
      c.audit('payFromMoney', 'feeInvoice', invoice.id, i)
      return { id: row.id, notPosted: tryPostMoney(c.db, row.id, matter.number, c.user.id) }
    })
  }),
}

export const accountRoutes = {
  'GET /legal/matters/:id/account/pdf': async (c: RouteCtx) => {
    const matter = routeMatter(c)
    const a = accountOf(c.db, matter.id)
    const bytes = await reportPdf(c.db, getClient(c.db, matter.clientId), {
      title: 'Aktenkonto', subtitle: `Akte ${matter.number}, ${matter.title}, Stand ${formatDate(today())}`, landscape: true,
      content: keep([
        table(['Datum', 'Vorgang', 'Honorar', 'Auslagen', 'Fremdgeld'], [...a.lines.map((l) => [formatDate(l.date), l.text, l.fees || null, l.outlays || null, l.money || null]), ['', 'Stand', a.fees, a.outlays, a.money]], { bold: [a.lines.length], widths: ['auto', '*', 'auto', 'auto', 'auto'] }),
        ...(a.expenses.some((x) => !x.invoiceId) ? [h2('Noch nicht berechnete Auslagen'), table(['Datum', 'Auslage', 'Netto in €'], a.expenses.filter((x) => !x.invoiceId).map((x) => [formatDate(x.date), x.text, x.amount]), { widths: ['auto', '*', 'auto'] })] : []),
        h2('Zusammenfassung'),
        table(['', 'Betrag in €'], [['Offenes Honorar', a.fees], ['Verauslagte Gerichtskosten', a.outlays], ['Noch nicht berechnete Auslagen, netto', a.unbilled], ['Gezahlte Vorschüsse ohne Schlussrechnung', 0 - a.advance], [a.due < 0 ? 'Guthaben des Mandanten' : 'Offen zusammen', a.due], ['Fremdgeld auf dem Anderkonto', a.money]], { bold: [4] }),
        small('Fremdgeld steht dem Mandanten oder Dritten zu und ist nicht verrechnet.'),
      ]),
    })
    return fileResponse(bytes, `Aktenkonto ${matter.number.replace(/\W+/g, '-')}.pdf`, 'application/pdf', true)
  },
}
