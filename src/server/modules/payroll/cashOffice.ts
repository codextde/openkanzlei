import { formatMonth } from '../../../core/dates.ts'
import { municipalAccounts } from '../../../core/payroll/municipal.ts'
import { statementKey } from '../../../core/payroll/pension.ts'
import { payrollAccounts, slipPostings, socialPostings } from '../../../core/payroll/posting.ts'
import { payeeKey, type Slip, type SvLineYear } from '../../../core/payroll/slip.ts'
import { allocate } from '../../../core/money.ts'
import { makeReference } from '../../../core/public/reference.ts'
import { json, type Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { savePartner } from '../ledger/service.ts'
import { type Books, booksOf, requireOfficer } from '../public/base.ts'
import { createItem, items } from '../public/items.ts'
import { onManyPayees } from '../public/paymentRuns.ts'
import { payAccount } from './booking.ts'
import type { PlannedPayment } from './payments.ts'
import { getRun, type Result, storedRun } from './run.ts'

/** A municipality pays through its cash office: on an order, with two signatures, and by product for the finance statement. */

/** Expense accounts and products an amount is for; the key is "account|product". */
type Shares = Map<string, number>
const add = (to: Shares, key: string, amount: number) => void to.set(key, (to.get(key) ?? 0) + amount)

/** The insurer a payment of contributions goes to: "payroll:3:sv:2026-07:15027365". */
const insurerOf = (p: PlannedPayment) => p.ref.split(':')[4]
/** What a slip owes one insurer; in a month with several periods that is not all of it. */
const linesFor = (s: Slip, insurer: string | undefined): SvLineYear[] => s.sv.lines.filter((l) => (l.insurer ?? statementKey(s)) === insurer)

/** What stands behind a payment in one payslip. Amounts kept back from the pay follow the pay. */
function sharesOf(db: Db, client: Client, s: Slip, p: PlannedPayment, sign: 1 | -1, to: Shares): void {
  const a = payrollAccounts[client.chart]
  const posted = slipPostings(s, client.chart)
  const official = s.person.kind === 'official'
  const pay: Shares = new Map()
  for (const i of posted) if (i.credit === a.clearing && i.cost) add(pay, `${payAccount(db, client, i.debit, i.official)}|${i.cost}`, i.amount)
  if (!pay.size) for (const c of s.person.costs) add(pay, `${payAccount(db, client, a.benefits, official)}|${c.nr}`, c.percent)
  const fromPay = (amount: number) => allocate(amount, [...pay.values()]).forEach((part, i) => add(to, [...pay.keys()][i]!, sign * part))
  if (p.group === 'net' || p.group === 'tax' || p.group === 'social') {
    const debt = { net: a.wages, tax: a.tax, social: a.social }[p.group]
    for (const i of p.group === 'social' ? socialPostings(s, client.chart, linesFor(s, insurerOf(p))) : posted) if (i.credit === debt) i.debit === a.clearing ? fromPay(i.amount) : add(to, `${payAccount(db, client, i.debit, i.official)}|${i.cost}`, sign * i.amount)
    return
  }
  for (const l of s.lines) {
    if (!l.payee || Boolean(l.payee.pooled) !== p.ref.includes(':fund:') || (l.payee.pooled && payeeKey(l.payee) !== p.payee)) continue
    if (l.kind !== 'employer') fromPay(l.amount)
    else allocate(l.amount, s.person.costs.map((c) => c.percent)).forEach((part, i) => add(to, `${payAccount(db, client, l.accounts[client.chart], official)}|${s.person.costs[i]!.nr}`, sign * part))
  }
}
/** "payroll:7:net:12" and "payroll:7:to:12:1" name the person. */
function concerns(p: PlannedPayment, r: Result): boolean {
  const [, , kind, third] = p.ref.split(':')
  if (kind === 'net' || kind === 'to') return r.employeeId === Number(third)
  return kind !== 'sv' || [r.slip, r.before].some((s) => s && linesFor(s, insurerOf(p)).length)
}
function split(db: Db, client: Client, results: Result[], list: PlannedPayment[]): Shares {
  const all: Shares = new Map()
  for (const p of list) for (const r of results.filter((x) => concerns(p, x))) {
    sharesOf(db, client, r.slip, p, 1, all)
    if (r.before) sharesOf(db, client, r.before, p, -1, all)
  }
  const shares = [...all].filter(([, amount]) => amount > 0).sort((x, y) => y[1] - x[1])
  if (!shares.length) throw new AppError(`${list[0]!.name}: Zu dieser Zahlung gibt es keine Abrechnung mit Produkt.`)
  // An estimated statement or a correction of another month differs from the payslips; the largest share takes it.
  shares[0]![1] += list.reduce((n, p) => n + p.amount, 0) - shares.reduce((n, [, amount]) => n + amount, 0)
  return new Map(shares)
}

const nextReference = (b: Books) => makeReference('wages', Number(b.db.value<string>("SELECT MAX(reference) FROM publicItems WHERE clientId = ? AND reference LIKE '05%'", [b.clientId])?.slice(2, 9) ?? 0) + 1)
function partner(b: Books, name: string, iban: string | null): number {
  return b.db.value<number>("SELECT id FROM partners WHERE clientId = ? AND kind = 'supplier' AND name = ? AND iban IS ?", [b.clientId, name, iban]) ?? savePartner(b.db, b.client, { kind: 'supplier', name, iban })
}

/** The order to pay. Wages and what is kept back for others become one sum; names and single amounts stay in the payroll and the file. */
export function orderPayments(db: Db, client: Client, runId: number | null, list: PlannedPayment[], userId: number | null): void {
  const b = booksOf(db, client, userId)
  if (!runId) throw new AppError('Die Gemeindekasse zahlt, was in den Büchern steht. Bitte schreiben Sie zuerst die Abrechnung fest.')
  const run = getRun(db, client.id, runId)
  if (!run.bookedAt) throw new AppError('Diese Abrechnung steht noch nicht in den Büchern der Gemeinde. Schalten Sie in den Lohn-Einstellungen das Buchen ein.')
  const results = storedRun(db, run)
  const accounts = municipalAccounts(b.profile)
  const personal = (p: PlannedPayment) => p.group === 'net' || p.ref.includes(':to:')
  for (const [key, group] of Map.groupBy(list, (p) => (personal(p) ? `personal ${p.date}` : p.ref))) {
    const [first] = group
    requireOfficer(b, 'order', group.reduce((n, p) => n + p.amount, 0))
    const reference = nextReference(b)
    const pay = key.startsWith('personal ')
    const text = pay ? `Nettolöhne und Einbehalte ${formatMonth(run.month)}` : first!.text
    const partnerId = pay ? partner(b, 'Personalabrechnung', null) : partner(b, first!.name, first!.iban)
    const debts = Map.groupBy(group, (p) => (p.group === 'net' ? accounts.wages : p.group === 'tax' ? accounts.tax : p.group === 'social' ? accounts.social : accounts.claims))
    for (const [counter, part] of debts) {
      const entryId = db.value<number>('SELECT id FROM entries WHERE clientId = ? AND origin = ? AND contra = ? LIMIT 1', [client.id, `payroll:${run.id}`, counter])!
      for (const [share, amount] of split(db, client, results, part)) {
        const [account, product] = share.split('|') as [string, string]
        createItem(b, { direction: 'out', kind: 'main', reference, partnerId, text: text.slice(0, 140), amount, date: `${run.month}-01`, due: first!.date, account, product, counter, entryId, year: Number(run.month.slice(0, 4)) })
      }
    }
    for (const p of group) db.insert('payCashLines', { clientId: client.id, ref: p.ref, reference, name: p.name, iban: p.iban, amount: p.amount, text: p.text })
  }
}

/** Where the payments handed to the cash office stand, by their reference in the payroll. */
export function atCashOffice(db: Db, client: Client): Map<string, 'waiting' | 'paid'> {
  const lines = db.all<{ ref: string; reference: string }>('SELECT ref, reference FROM payCashLines WHERE clientId = ?', [client.id])
  if (!lines.length) return new Map()
  const open = new Set(items(booksOf(db, client)).map((i) => i.reference))
  return new Map(lines.map((l) => [l.ref, open.has(l.reference) ? 'waiting' : 'paid']))
}

/** Takes a payment back that the cash office has not touched; with it everything that has the same Kassenzeichen. */
export function takeBack(db: Db, client: Client, ref: string, userId: number | null): string {
  const b = booksOf(db, client, userId)
  requireOfficer(b, 'order')
  const reference = db.value<string>('SELECT reference FROM payCashLines WHERE clientId = ? AND ref = ?', [client.id, ref])
  if (!reference) throw new AppError('Diese Zahlung liegt nicht bei der Gemeindekasse.')
  const list = items(b, { reference, all: true })
  const drafts = new Set(db.all<{ lines: string }>("SELECT lines FROM publicPaymentRuns WHERE clientId = ? AND status = 'draft'", [client.id]).flatMap((r) => json<{ itemId: number }[]>(r.lines, []).map((l) => l.itemId)))
  if (list.some((i) => drafts.has(i.id))) throw new AppError('Diese Zahlung steht schon in einem Zahlungslauf der Gemeindekasse. Dort muss der Lauf zuerst gelöscht werden.')
  if (list.some((i) => i.paid)) throw new AppError('Diese Zahlung hat die Gemeindekasse schon ausgeführt.')
  for (const i of list) db.update('publicItems', i.id, { cancelled: true })
  db.run('DELETE FROM payCashLines WHERE clientId = ? AND reference = ?', [client.id, reference])
  return reference
}

export const followCashOffice = (): void =>
  onManyPayees((b, reference) => (reference.startsWith('05') ? b.db.all('SELECT ref, name, iban, amount, text FROM payCashLines WHERE clientId = ? AND reference = ? ORDER BY name, ref', [b.clientId, reference]) : []))
