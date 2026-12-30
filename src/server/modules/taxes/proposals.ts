import { today, year as yearOf } from '../../../core/dates.ts'
import { allocate, type Cents, sum } from '../../../core/money.ts'
import { type HolderShare, withheld } from '../../../core/tax/distribution.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { fiscalYearAt } from '../clients/index.ts'
import { type Chart, getChart } from '../ledger/chart.ts'
import { balancesAt } from '../reports/data.ts'
import { settlementAccounts } from '../vat/service.ts'
import type { DueRow } from './account.ts'
import { type BookingProposal, dayProblem, findBooked, type Move, payingAccount, toEntries } from './posting.ts'
import { dueTitle } from './states.ts'
import { type LedgerTax, taxAccount, taxPlaces } from './taxAccounts.ts'

type Amounts = Pick<DueRow, 'tax' | 'year' | 'kind' | 'quarter' | 'main' | 'soli' | 'church' | 'period' | 'vatReturnId' | 'town'>
/** The surcharge inside a payment. Several payments of one due together reach exactly its amounts. */
function soliIn(due: Amounts, before: Cents, amount: Cents): Cents {
  const parts = [due.main, due.soli, due.church]
  const signs = new Set(parts.filter(Boolean).map(Math.sign))
  const share = (total: Cents) => (total === sum(parts) ? due.soli : signs.size === 1 ? allocate(total, parts.map(Math.abs))[1]! : 0)
  return share(before + amount) - share(before)
}

/** The VAT module books the liability of an advance return when it was filed; without one the payment counts itself (§ 11 EStG). */
function vatAccount(client: Client, chart: Chart, due: Amounts): string {
  const s = settlementAccounts(chart)
  return due.vatReturnId && due.period && client.profitMethod !== 'euer' ? s.owed : due.period?.endsWith('-S') ? s.special : s.prepaid
}

/**
 * One move over the whole amount on the bank, so that the bank statement finds it; surcharge, provision and claim follow
 * as transfers between the tax accounts.
 */
function moves(db: Db, client: Client, due: Amounts, before: Cents, date: string, amount: Cents, bank: string): { moves: Move[]; accounts: string[] } {
  const chart = getChart(db, client)
  const title = dueTitle(due)
  const only = (nr: string): { moves: Move[]; accounts: string[] } => ({ moves: [[nr, bank, amount, title]], accounts: [nr] })
  const nr = (key: Parameters<typeof taxAccount>[2]) => taxAccount(client, chart, key)
  if (due.tax === 'est') return only(nr('privateTax'))
  if (due.tax === 'kapest') return only(nr('withheld'))
  if (due.tax === 'ust' || due.tax === 'lsta') return only(due.kind === 'fee' ? nr('feeBusiness') : due.kind === 'interest' ? nr(amount < 0 ? 'interestIncome' : 'interestBusiness') : due.tax === 'lsta' ? nr('wageTax') : vatAccount(client, chart, due))
  if (due.kind === 'fee') return only(nr(due.tax === 'gewst' ? 'interestTrade' : 'fee'))
  if (due.kind === 'interest') return only(nr(amount < 0 ? 'interestIncome' : due.tax === 'gewst' ? 'interestTrade' : 'interest'))

  const p = taxPlaces(client, chart, due.tax satisfies LedgerTax)
  const accounts = [p.current, ...(p.soli ? [p.soli] : []), ...p.earlier, ...p.provision, ...p.claim]
  const fy = fiscalYearAt(db, client.id, date)
  const soli = soliIn(due, before, amount)
  if (!fy || due.year >= yearOf(fy.end)) return { accounts, moves: [[p.current, bank, amount, title], ...(p.soli ? [[p.soli, p.current, soli, `${title}, Soli`] as Move] : [])] }

  // An earlier year: what a provision covers or a claim expects comes first.
  const refund = amount < 0
  const now = new Map(balancesAt(db, client, fy, fy.end).list.map((b) => [b.account.nr, b.amount]))
  let rest = Math.abs(amount)
  const covered = (refund ? p.claim : p.provision).flatMap((account) => {
    const use = Math.min(rest, Math.max(0, (refund ? 1 : -1) * (now.get(account) ?? 0)))
    rest -= use
    return use ? [{ account, amount: refund ? -use : use }] : []
  })
  if (covered.length === 1 && rest === 0) return { accounts, moves: [[covered[0]!.account, bank, amount, title]] }
  const [main, second] = refund ? [p.refund, p.soliRefund] : [p.earlier[0]!, p.soliEarlier]
  const open = refund ? -rest : rest
  return {
    accounts,
    moves: [[main, bank, amount, title], ...covered.map((c): Move => [c.account, main, c.amount, `${title}, ${refund ? 'Forderung' : 'Rückstellung'}`]), ...(second ? [[second, main, allocate(open, [Math.abs(amount - soli), Math.abs(soli)])[1]!, `${title}, Soli`] as Move] : [])],
  }
}

/** How a payment of the tax account is booked; null for people without books. `before`: what was paid on this due earlier. */
export function paymentProposal(db: Db, client: Client, due: DueRow, payment: { date: string; amount: Cents; before: Cents }, bank = payingAccount(db, client)): BookingProposal | null {
  if (client.legalForm === 'privat' || !payment.amount) return null
  const { date, amount } = payment
  const plan = moves(db, client, due, payment.before, date, amount, bank)
  return { entries: toEntries(db, client, date, bank, plan.moves), known: findBooked(db, client, { accounts: plan.accounts, amount, from: date, to: date }), problem: dayProblem(db, client.id, date), usual: due.tax !== 'est' }
}

/** The account a transfer for this due goes to when the bank statement arrives. */
export const accountFor = (db: Db, client: Client, due: Amounts, date: string): string | null =>
  client.legalForm === 'privat' ? null : moves(db, client, due, 0, date, due.main + due.soli + due.church, '').moves[0]![0]

export interface PlannedDistribution {
  profitYear: number
  resolvedOn: string
  paidOn: string
  amount: Cents
  shares: HolderShare[]
}
/** The resolution, and the payout once its day has come. */
export function distributionProposals(db: Db, client: Client, d: PlannedDistribution, bank = payingAccount(db, client)): BookingProposal[] {
  const chart = getChart(db, client)
  const [payout, tax, carried, ahead] = (['payout', 'withheld', 'profitCarried', 'paidAhead'] as const).map((key) => taxAccount(client, chart, key)) as [string, string, string, string]
  const fy = fiscalYearAt(db, client.id, d.resolvedOn)
  const profit = fy && yearOf(fy.end) === d.profitYear ? ahead : carried
  const net = sum(d.shares.map((s) => s.paidOut))
  const title = `Ausschüttung für ${d.profitYear}`
  const resolution: BookingProposal = {
    entries: toEntries(db, client, d.resolvedOn, bank, [[profit, payout, net, `${title}, Beschluss`], [profit, tax, withheld(d.shares), `${title}, Kapitalertragsteuer`]]),
    known: findBooked(db, client, { accounts: [carried, ahead], amount: d.amount, from: d.resolvedOn, to: d.paidOn }), problem: dayProblem(db, client.id, d.resolvedOn), usual: true,
  }
  if (d.paidOn > today()) return [resolution]
  // One transfer to each shareholder.
  return [resolution, {
    entries: toEntries(db, client, d.paidOn, bank, d.shares.map((s): Move => [payout, bank, s.paidOut, `${title}, ${s.name}`])),
    known: findBooked(db, client, { accounts: [payout], amount: net, from: d.paidOn, to: d.paidOn }), problem: dayProblem(db, client.id, d.paidOn), usual: true,
  }]
}
