import { createHash } from 'node:crypto'
import { type Abroad, abroadProblems, isAbroad, reportFrom, reportText } from '../../../core/bank/abroad.ts'
import { addDays, addMonths, formatDate, today } from '../../../core/dates.ts'
import { ibanProblem } from '../../../core/bank/iban.ts'
import type { ProposalLine } from '../../../core/bank/match.ts'
import { nameSimilarity } from '../../../core/bank/names.ts'
import { keyForCode } from '../../../core/ledger/taxkeys.ts'
import { formatCents, sum } from '../../../core/money.ts'
import type { VatCode } from '../../../core/vat/codes.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import type { Partner } from '../ledger/service.ts'
import { type OpenItem, openItems } from '../opos/service.ts'
import { specialAccounts } from './accounts.ts'
import { foreignOpen, rateOn, toEuro } from './rates.ts'
import type { PaymentInput, PaymentItem } from './service.ts'
import { bankSettings } from './settings.ts'

export interface PaymentRow extends Omit<PaymentInput, 'entryId' | 'bic' | 'partnerId' | 'ref'> {
  id: number
  clientId: number
  status: 'open' | 'approved' | 'exported' | 'paid'
  bic: string | null
  currency: string
  abroad: Abroad | null
  partnerId: number | null
  ref: string | null
  account: string | null
  items: PaymentItem[]
  note: string | null
  approvedAt: string | null
  approvedBy: number | null
  /** Fingerprint of what the client was asked for or what was approved. */
  approvedHash: string | null
  /** Entered under the rule that another person approves. */
  fourEyes: number
  releaseRef: string | null
  runId: number | null
  groupId: string | null
  endToEndId: string | null
  transactionId: number | null
  recallId: number | null
  /** The bank is asked to take it back, or the money went back; `waiting` for the second person. */
  recalled: 'recall' | 'reversal' | 'waiting' | null
  /** Day on which it came back after it was booked. */
  returnedOn: string | null
  createdAt: string
  createdBy: number | null
}

type RawPayment = Omit<PaymentRow, 'items' | 'abroad'> & { items: string; abroad: string | null }
/** One by one, because `p.*` beside a computed status gives two columns of that name, and a query around it reads the stored one. */
const stored: Record<Exclude<keyof RawPayment, 'status' | 'returnedOn' | 'recalled'>, true> = {
  id: true, clientId: true, kind: true, purpose: true, name: true, iban: true, bic: true, amount: true, currency: true, text: true, date: true, partnerId: true, ref: true, account: true, items: true, abroad: true, note: true,
  approvedAt: true, approvedBy: true, approvedHash: true, fourEyes: true, releaseRef: true, runId: true, groupId: true, endToEndId: true, transactionId: true, recallId: true, createdAt: true, createdBy: true,
}
/** Exported and booked from a statement means paid; undoing that booking takes it back. */
export const paymentSql = `SELECT ${Object.keys(stored).map((c) => `p.${c}`).join(', ')}, CASE WHEN p.status = 'exported' AND EXISTS (SELECT 1 FROM bankLinks l WHERE l.transactionId = p.transactionId) THEN 'paid' ELSE p.status END AS status, (SELECT MAX(b.date) FROM bankReturns b WHERE b.paymentId = p.id AND b.kind = 'return') AS returnedOn, (SELECT CASE WHEN x.documentId IS NULL THEN 'waiting' ELSE x.kind END FROM bankRecalls x WHERE x.id = p.recallId) AS recalled FROM bankPayments p`
export const toPayment = (row: RawPayment): PaymentRow => ({ ...row, items: json<PaymentItem[]>(row.items, []), abroad: row.abroad === null ? null : json<Abroad | null>(row.abroad, null) })

export function getPayments(db: Db, clientId: number, ids: number[]): PaymentRow[] {
  const rows = db.all<RawPayment>(`${paymentSql} WHERE p.clientId = ? AND p.id IN (SELECT value FROM json_each(?)) ORDER BY p.id`, [clientId, JSON.stringify(ids)])
  if (rows.length !== new Set(ids).size) throw new AppError('Eine dieser Zahlungen gibt es nicht mehr.')
  return rows.map(toPayment)
}

/** Wages and what hangs on them. Who may not see payroll gets their sum and number, never names and single amounts. */
export const isWage = (p: { purpose: PaymentRow['purpose']; ref?: string | null }) => p.purpose === 'salary' || p.purpose === 'social' || (p.purpose !== 'tax' && Boolean(p.ref?.startsWith('payroll:')))
/** The same as SQL, for a list of people without the right: a broken row of theirs is not named to them. */
export const wageSql = "(p.purpose IN ('salary', 'social') OR (p.purpose <> 'tax' AND COALESCE(p.ref, '') LIKE 'payroll:%'))"
/** Who a message is about; people without the right for payroll read it too. */
export const payee = (p: PaymentRow) => (isWage(p) ? 'Eine Lohnzahlung' : p.name)
/** An approval holds for exactly this. */
export const fingerprint = (p: PaymentRow) => createHash('sha256').update(JSON.stringify([p.kind, p.name, p.iban, p.amount, p.text, p.date, ...(p.abroad ? [p.currency, p.bic, p.abroad] : [])])).digest('hex')

/** A payment in euro: another currency at the rate of its day, else as the bills stand in the books. */
export function euroOf(db: Db, p: PaymentRow): number | null {
  if (p.currency === 'EUR') return p.amount
  const rate = rateOn(db, p.currency, p.date < today() ? p.date : today())
  return rate ? toEuro(p.amount, rate.rate) : p.items.length ? sum(p.items.map((i) => i.amount)) : null
}

export interface Mandate {
  partnerId: number
  account: string
  name: string
  iban: string | null
  ref: string | null
  date: string | null
  scheme: 'CORE' | 'B2B'
  once: boolean
  /** Day of the last collection in a file. */
  lastUsed: string | null
}
export function mandates(db: Db, clientId: number): Mandate[] {
  return db
    .all<Omit<Mandate, 'once'> & { once: number }>(
      `SELECT p.id AS partnerId, p.account, p.name, p.iban, p.mandateRef AS ref, p.mandateDate AS date, COALESCE(m.scheme, 'CORE') AS scheme, COALESCE(m.once, 0) AS once,
         (SELECT MAX(date) FROM bankPayments x WHERE x.clientId = p.clientId AND x.partnerId = p.id AND x.kind = 'debit' AND x.status = 'exported') AS lastUsed
       FROM partners p LEFT JOIN bankMandates m ON m.partnerId = p.id WHERE p.clientId = ? AND p.kind = 'customer' AND p.mandateRef IS NOT NULL ORDER BY p.name`,
      [clientId],
    )
    .map((m) => ({ ...m, once: Boolean(m.once) }))
}

/** SEPA rulebook: a mandate lapses 36 months after its last use, and one for a single debit after it. */
export function mandateProblem(m: Mandate | undefined, date: string): string | null {
  if (!m?.ref) return 'Es gibt kein SEPA-Mandat.'
  if (!m.date) return 'Beim Mandat fehlt das Datum der Unterschrift.'
  if (m.once && m.lastUsed) return 'Das Mandat galt nur für eine Lastschrift.'
  if (addMonths(m.lastUsed ?? m.date, 36) < date) return 'Das Mandat ist nach 36 Monaten ohne Einzug erloschen.'
  return null
}

export interface Check {
  /** block: cannot be approved. warn: look twice. */
  level: 'block' | 'warn'
  text: string
}

/** What speaks against a payment: wrong numbers stop it, unusual ones are pointed out. */
export function checkPayments(db: Db, clientId: number, list: PaymentRow[]): Map<number, Check[]> {
  const partners = db.all<Partner>('SELECT * FROM partners WHERE clientId = ?', [clientId])
  const byId = new Map(partners.map((p) => [p.id, p]))
  const byIban = new Map(partners.filter((p) => p.iban).map((p) => [p.iban!.replace(/\s/g, ''), p]))
  const signed = new Map(mandates(db, clientId).map((m) => [m.partnerId, m]))
  const earlier = db.all<{ id: number; iban: string; amount: number; currency: string; date: string; text: string; kind: string; status: string }>("SELECT id, iban, amount, currency, date, text, kind, status FROM bankPayments WHERE clientId = ? AND date >= ? AND purpose <> 'salary'", [clientId, addDays(today(), -400)])
  return new Map(
    list.map((p) => {
      const found: Check[] = []
      const add = (level: Check['level'], text: string | null) => void (text && found.push({ level, text }))
      if (p.abroad) for (const problem of abroadProblems({ ...p, abroad: p.abroad })) add('block', problem)
      else add('block', ibanProblem(p.iban))
      if (!p.name) add('block', 'Der Name fehlt.')
      const partner = p.partnerId ? byId.get(p.partnerId) : undefined
      const owner = byIban.get(p.iban)
      if (partner?.paymentBlocked && p.kind === 'transfer') add('warn', 'Der Lieferant ist für Zahlungen gesperrt.')
      if (partner?.iban && partner.iban.replace(/\s/g, '') !== p.iban) add('warn', 'Die IBAN weicht von den Stammdaten ab. Bitte beim Empfänger nachfragen, nicht per E-Mail.')
      else if (owner && owner.id !== p.partnerId && nameSimilarity(owner.name, p.name) < 0.6) add('warn', `Diese IBAN gehört in den Stammdaten zu ${owner.name}.`)
      const twin = earlier.find((e) => e.id !== p.id && p.iban && e.kind === p.kind && e.iban === p.iban && e.amount === p.amount && e.currency === p.currency && (e.text === p.text || Math.abs(Date.parse(e.date) - Date.parse(p.date)) <= 10 * 86_400_000) && (e.id < p.id || e.status !== 'open'))
      if (twin && p.purpose !== 'salary') add('warn', `Gleicher Betrag an dasselbe Konto am ${formatDate(twin.date)}.`)
      if (p.abroad && p.iban && !isAbroad(p.currency, p.iban)) add('warn', 'Für Euro auf dieses Konto reicht eine SEPA-Überweisung. Sie kostet meist weniger.')
      const country = p.abroad?.country || (/^[A-Z]{2}\d\d/.test(p.iban) ? p.iban.slice(0, 2) : 'DE')
      if ((country !== 'DE' || (partner?.country ?? 'DE') !== 'DE') && p.purpose !== 'tax' && (euroOf(db, p) ?? 0) > reportFrom) add('warn', reportText)
      if (p.kind === 'debit') add('block', mandateProblem(p.partnerId ? signed.get(p.partnerId) : undefined, p.date))
      return [p.id, found]
    }),
  )
}

/** Tax key of the invoice, needed when a cash discount corrects its VAT. */
export function taxKeysOf(db: Db, clientId: number, entryIds: number[]): Map<number, string | null> {
  const rows = db.all<{ entryId: number; code: VatCode }>(`SELECT entryId, MIN(vatCode) AS code FROM postings WHERE clientId = ? AND vatRole = 'base' AND entryId IN (SELECT value FROM json_each(?)) GROUP BY entryId`, [clientId, JSON.stringify(entryIds)])
  return new Map(rows.map((r) => [r.entryId, keyForCode(r.code)]))
}

const wageTexts: Partial<Record<PaymentRow['purpose'], string>> = { salary: 'Löhne und Gehälter', social: 'Sozialversicherung' }

/** How payments are booked, with the sign of the bank account: one line per invoice, wages as one sum per account. Abroad in the currency of the payment, with the euro each line settles. */
export function paymentLines(db: Db, client: Client, list: PaymentRow[]): ProposalLine[] {
  const nr = specialAccounts(db, client)
  const partnerAccounts = new Map(db.all<{ id: number; account: string }>('SELECT id, account FROM partners WHERE clientId = ?', [client.id]).map((p) => [p.id, p.account]))
  const keys = taxKeysOf(db, client.id, list.flatMap((p) => p.items.map((i) => i.entryId)))
  const entryAccount = (entryId: number) => db.value<string>('SELECT p.account FROM postings p JOIN partners a ON a.clientId = p.clientId AND a.account = p.account WHERE p.entryId = ? AND p.clientId = ? LIMIT 1', [entryId, client.id])
  const signOf = (p: PaymentRow) => (p.kind === 'transfer' ? -1 : 1)
  const contraOf = (p: PaymentRow) => {
    const byPurpose = p.purpose === 'salary' ? nr.salary : p.purpose === 'social' ? nr.social : p.purpose === 'tax' ? (/umsatzst|\bust/i.test(p.text) ? nr.vat : nr.tax) : null
    return p.account ?? (p.partnerId ? partnerAccounts.get(p.partnerId) : null) ?? byPurpose ?? nr.transit
  }
  const wages = Map.groupBy(list.filter(isWage), contraOf)
  const sums = [...wages].map<ProposalLine>(([contra, part]) => ({ amount: sum(part.map((p) => signOf(p) * p.amount)), contra, text: wageTexts[part[0]!.purpose] ?? 'Lohn, übrige Abzüge' }))
  return [...sums, ...list.filter((p) => !isWage(p)).flatMap((p) => {
    const sign = signOf(p)
    const contra = contraOf(p)
    const text = `${p.kind === 'transfer' ? 'Überweisung' : 'Lastschrift'} ${p.name}`.slice(0, 60)
    const part = (i: PaymentItem) => i.fx ?? i.amount
    const lines: ProposalLine[] = p.items.map((i) => ({ amount: sign * part(i), contra: entryAccount(i.entryId) ?? contra, doc1: i.doc1, text, itemId: i.entryId, ...(p.abroad ? { settles: sign * i.amount } : {}), ...(i.discount ? { discount: i.discount, taxKey: keys.get(i.entryId) ?? null } : {}) }))
    const rest = p.amount - p.items.reduce((n, i) => n + part(i), 0)
    if (rest !== 0) lines.push({ amount: sign * rest, contra, text })
    return lines
  })]
}

export interface Suggestion extends Pick<OpenItem, 'entryId' | 'account' | 'partnerId' | 'name' | 'date' | 'dueDate' | 'doc1' | 'open' | 'discountUntil' | 'discount' | 'documentId'> {
  iban: string | null
  blocked: boolean
  /** due: must go now. discount: early, because it is worth it. credit: reduces another payment. later: not yet. */
  why: 'overdue' | 'due' | 'discount' | 'credit' | 'later'
  /** Yearly interest the discount is worth. */
  rate: number | null
  /** Already in the payment list. */
  pending: boolean
  /** Owed in another currency and paid in it. */
  fx: { currency: string; open: number } | null
}

/** What to pay on `date` when the next run is on `next`: due until then, or with a discount that would be gone. */
export function suggestions(db: Db, clientId: number, kind: 'supplier' | 'customer', date: string, next: string): Suggestion[] {
  // A broken payment stops a new run: what it pays would be offered again.
  const pending = new Set(readRows('Zahlung', db.all<RawPayment>(`SELECT * FROM (${paymentSql} WHERE p.clientId = ? AND NOT ${wageSql}) WHERE status <> 'paid'`, [clientId]), toPayment).flatMap((p) => p.items.map((i) => i.entryId)))
  const partners = new Map(db.all<Partner>('SELECT * FROM partners WHERE clientId = ? AND kind = ?', [clientId, kind]).map((p) => [p.account, p]))
  const items = openItems(db, clientId, { kind, asOf: date > today() ? date : today() })
  const foreign = foreignOpen(db, items)
  return items.flatMap((i) => {
    const p = partners.get(i.account)
    if (!p || (kind === 'customer' && !p.mandateRef)) return []
    const discount = i.discountUntil && i.discountUntil >= date ? i.discount : 0
    const why = i.open < 0 ? 'credit' : i.dueDate < date ? 'overdue' : i.dueDate <= next ? 'due' : discount && i.discountUntil! < next ? 'discount' : 'later'
    const days = p.termDays !== null && p.discountDays !== null ? p.termDays - p.discountDays : 0
    const percent = p.discountPercent ?? 0
    return [{
      entryId: i.entryId, account: i.account, partnerId: i.partnerId, name: i.name, date: i.date, dueDate: i.dueDate, doc1: i.doc1, open: i.open, discountUntil: i.discountUntil, discount, documentId: i.documentId,
      iban: p.iban, blocked: Boolean(p.paymentBlocked), why, rate: discount && days > 0 ? Math.round((percent / (100 - percent)) * (360 / days) * 1000) / 10 : null, pending: pending.has(i.entryId), fx: foreign.get(i.entryId) ?? null,
    } satisfies Suggestion]
  })
}

/** Remittance text the other side can match: numbers first, and what was taken off. */
export function paymentText(items: { doc1: string | null; discount: number; amount: number }[], customerNumber?: string | null): string {
  const numbers = items.map((i) => i.doc1 ?? '').filter(Boolean)
  const discount = items.reduce((n, i) => n + i.discount, 0)
  const tail = [discount ? `abzgl. ${formatCents(discount)} Skonto` : '', customerNumber ? `Kd-Nr. ${customerNumber}` : ''].filter(Boolean).join(', ')
  let head = numbers.join(', ')
  if (`${head}, ${tail}`.length > 140) head = `${numbers.length} Rechnungen, ${head}`.slice(0, 136 - tail.length)
  return [head || 'Zahlung', tail].filter(Boolean).join(', ')
}

/** Approval; with four eyes not by the person who entered or last changed the payment. */
export function approve(db: Db, client: Client, ids: number[], userId: number): number {
  const list = getPayments(db, client.id, ids).filter((p) => p.status === 'open')
  const checks = checkPayments(db, client.id, list)
  const { fourEyes } = bankSettings(client)
  for (const p of list) {
    const block = checks.get(p.id)!.find((c) => c.level === 'block')
    if (block) throw new AppError(`${payee(p)}: ${block.text}`)
    if ((fourEyes || p.fourEyes) && p.createdBy === userId) throw new AppError(`${payee(p)}: Wer eine Zahlung erfasst, gibt sie hier nicht selbst frei. Bitte eine zweite Person.`)
    db.update('bankPayments', p.id, { status: 'approved', approvedAt: new Date().toISOString(), approvedBy: userId, approvedHash: fingerprint(p) })
  }
  return list.length
}
