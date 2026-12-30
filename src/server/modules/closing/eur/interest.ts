import { type Overdrawing, overdrawing, type PartnerOverdrawing, partnersOverdrawing } from '../../../../core/closing/overdrawing.ts'
import { type Cents, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { legalGroup, previousYear } from '../../reports/data.ts'
import { type EurReport, eur } from '../../reports/service.ts'
import { capitalDevelopment } from '../capital.ts'
import { balanceWithout, scopeOf, yearBalances } from '../helpers/frame.ts'
import { type PartnerBooks, partnerBooks } from '../partnerBooks.ts'
import { type EurInput, eurInput, isSaved, ownerKey, type PersonInput, personInput } from './input.ts'
import { debtInterestNr, paidMoves, resultOf } from './partnerParts.ts'

export interface InterestAccount {
  nr: string
  name: string
  amount: Cents
  /** Financed fixed assets (§ 4 Abs. 4a Satz 5 EStG). */
  fixed: Cents
  /** Interest on loans of the partners is no interest here (Rz. 30). */
  partner: boolean
  /** The account itself is the one for fixed assets. */
  usual: boolean
}
/** Lines 5 to 11 of the annex SZ. */
export interface RelevantProfit {
  income: Cents
  expenses: Cents
  taxFree: Cents
  refused: Cents
  shares: Cents
  change: Cents
  total: Cents
}
export interface InterestPerson {
  id: string
  name: string
  /** interest: among his special expenses. */
  booked: { withdrawals: Cents; deposits: Cents; profit: Cents; interest: Cents }
  own: PersonInput
  carriedFrom: 'input' | 'before' | 'none'
  result: Overdrawing & Partial<Pick<PartnerOverdrawing, 'joint' | 'special'>>
}
export interface OverdrawnInterest {
  partners: boolean
  accounts: InterestAccount[]
  profit: RelevantProfit
  correction: Cents
  /** Interest that can be refused. */
  open: Cents
  people: InterestPerson[]
  /** Withdrawals on accounts that belong to no partner. */
  loose: Cents
  /** Not deductible in all, and the part of it in the books of the business. */
  added: Cents
  joint: Cents
}

const partnerLoan = /^Zinsen für Gesellschafterdarlehen|Mitunternehmer/
const applies = (client: Client): boolean => legalGroup(client) !== 'kapges' && client.legalForm !== 'privat' && client.legalForm !== 'kommune'

type Basis = Pick<RelevantProfit, 'income' | 'expenses' | 'refused'> & { accounts: { nr: string; name: string; amount: Cents; usual: boolean }[]; drawn: { withdrawals: Cents; deposits: Cents } | null }

function cashBasis(report: EurReport): Basis {
  const amount = (id: string) => report.lines.find((l) => l.id === id)?.amount ?? 0
  return {
    income: report.income, expenses: report.expenses, refused: report.notDeductible + amount('aus.142') - amount('aus.176') + amount('aus.139'),
    accounts: ['aus.232', 'aus.234'].flatMap((id) => report.lines.find((l) => l.id === id)?.accounts.map((a) => ({ ...a, usual: id === 'aus.232' })) ?? []),
    drawn: { withdrawals: amount('priv.122'), deposits: amount('priv.123') },
  }
}

/** The result of the tax balance sheet; additions outside of it do not count (Rz. 8). */
function accrualBasis(db: Db, client: Client, fy: FiscalYear): Basis {
  const s = scopeOf(db, client, fy)
  const accounts: Basis['accounts'] = []
  let result = 0
  for (const [nr, { balance }] of yearBalances(s, 'tax')) {
    const account = s.chart.get(nr)
    if (!account?.hgb?.startsWith('guv.') || account.hgb.startsWith('guv.verwendung')) continue
    result -= balance
    if (account.eur !== 'aus.232' && account.eur !== 'aus.234') continue
    const amount = balanceWithout(s, 'eur', nr, 'tax')
    if (amount) accounts.push({ nr, name: account.name, amount, usual: account.eur === 'aus.232' })
  }
  return { income: result, expenses: 0, refused: 0, accounts, drawn: null }
}

const fixedPart = (input: EurInput, a: Basis['accounts'][number]): Cents => {
  const own = input.interest.fixed[a.nr]
  return own === undefined ? (a.usual ? a.amount : 0) : own === 'all' ? a.amount : Math.min(own, Math.max(0, a.amount))
}

/** What the partner's own books add: his profit with both books, deposits and withdrawals with the special one (Rz. 27, 35, 36). */
function ownBooks(b: PartnerBooks | undefined, cash: boolean): InterestPerson['booked'] {
  if (!b) return { withdrawals: 0, deposits: 0, profit: 0, interest: 0 }
  const [special, supplement] = [paidMoves('special', b.special).moves, paidMoves('supplement', b.supplement).moves]
  return {
    withdrawals: b.special.capital.withdrawals, deposits: b.special.capital.deposits, profit: cash ? resultOf(special) + resultOf(supplement) : b.special.result + b.supplement.result,
    interest: Math.max(0, cash ? sum(special.filter((m) => m.nr === debtInterestNr).map((m) => m.amount)) : sum(b.special.rows.filter((r) => r.interest).map((r) => r.end))),
  }
}

/** Interest an owner may not deduct because more was drawn than earned (§ 4 Abs. 4a EStG); null where the rule does not apply. */
export function overdrawnInterest(db: Db, client: Client, fy: FiscalYear, report?: EurReport): OverdrawnInterest | null {
  if (!applies(client)) return null
  const input = eurInput(db, fy)
  const partners = legalGroup(client) === 'persges'
  const cash = client.profitMethod === 'euer'
  const basis = cash ? cashBasis(report ?? eur(db, client.id, fy)) : accrualBasis(db, client, fy)
  const accounts = basis.accounts.map((a): InterestAccount => ({ ...a, fixed: fixedPart(input, a), partner: partners && partnerLoan.test(a.name) })).sort((a, b) => a.nr.localeCompare(b.nr))
  const { correction, taxFree, shares, sale } = input.interest
  const refused = input.interest.refused ?? basis.refused
  const change = sale + (cash ? (input.amounts['g.250'] ?? 0) : 0)
  const profit: RelevantProfit = { income: basis.income, expenses: basis.expenses, taxFree, refused, shares, change, total: basis.income - basis.expenses + taxFree - refused + shares + change }
  const open = sum(accounts.filter((a) => !a.partner).map((a) => a.amount - a.fixed)) - correction

  const rows = capitalDevelopment(db, client, fy, profit.total, 'tax')
  const people = partners ? rows.filter((r) => r.shareholder) : rows
  const before = previousYear(db, fy)
  const last = before && isSaved(db, before) ? overdrawnInterest(db, client, before) : null
  const books = partnerBooks(db, client, fy)
  const facts = people.map((r) => {
    const id = partners ? String(r.shareholder!.id) : ownerKey
    const own = personInput(input, id)
    const extra = ownBooks(books.find((b) => b.shareholder.id === r.shareholder?.id), cash)
    const booked = { withdrawals: r.withdrawals + extra.withdrawals, deposits: r.deposits + extra.deposits, ...(partners ? {} : basis.drawn), profit: r.share.total + extra.profit, interest: extra.interest }
    const past = last?.people.find((p) => p.id === id)?.result.next
    return {
      id, name: r.name, booked, own, weight: r.shareholder ? r.shareholder.numerator / r.shareholder.denominator : 1,
      carriedFrom: own.carried ? ('input' as const) : past ? ('before' as const) : ('none' as const), carried: own.carried ?? past ?? { overdrawing: 0, withdrawals: 0, deposits: 0 },
      withdrawals: own.withdrawals ?? booked.withdrawals, deposits: own.deposits ?? booked.deposits, profit: own.profit ?? booked.profit,
    }
  })
  const results: InterestPerson['result'][] = partners
    ? partnersOverdrawing(open, facts.map((f) => ({ withdrawals: f.withdrawals, deposits: f.deposits, profit: f.profit, carried: f.carried, weight: f.weight, special: f.own.interest ?? f.booked.interest })))
    : facts.map((f) => overdrawing({ withdrawals: f.withdrawals, deposits: f.deposits, profit: f.profit, carried: f.carried, interest: open }))
  const added = sum(results.map((r) => r.added))
  return {
    partners, accounts, profit, correction, open, added, joint: sum(results.map((r) => r.joint ?? r.added)),
    people: facts.map(({ id, name, booked, own, carriedFrom }, i) => ({ id, name, booked, own, carriedFrom, result: results[i]! })),
    loose: sum(rows.filter((r) => partners && !r.shareholder).flatMap((r) => [r.withdrawals, r.deposits])),
  }
}
