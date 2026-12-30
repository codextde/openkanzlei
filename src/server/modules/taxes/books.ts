import type { Account } from '../../../core/ledger/types.ts'
import { type Cents, sum } from '../../../core/money.ts'
import { mulDiv, partialIncomePercent } from '../../../core/tax/est.ts'
import type { Db } from '../../db.ts'
import { type Client, corporations, partnerships } from '../../module.ts'
import { offBalance } from '../assets/deductions.ts'
import type { FiscalYear } from '../clients/index.ts'
import { overdrawnInterest } from '../closing/service.ts'
import { type Chart, getChart, standardChart } from '../ledger/chart.ts'
import { balances } from '../ledger/service.ts'
import { balancesAt } from '../reports/data.ts'
import { eur } from '../reports/service.ts'
import { exemptAccounts, type ShareKind, shareAccounts, shareKinds } from './exempt.ts'

/** An amount found in the books, with the accounts behind it. */
export interface BookValue {
  amount: Cents
  accounts: { nr: string; name: string; amount: Cents }[]
}
export type AddBack = 'corporateTax' | 'soli' | 'tradeTax' | 'capitalTax' | 'capitalSoli' | 'surcharges' | 'entertainment' | 'gifts' | 'fines' | 'supervisoryBoard' | 'interestLimit' | 'other' | 'donations' | 'propertyTax'
export type FinancingKind = 'interest' | 'annuities' | 'silentPartner' | 'movableRent' | 'movableRentElectric' | 'immovableRent' | 'licences'

export type GroupKind = 'received' | 'covered' | 'transferred' | 'absorbed'
export interface BookFigures {
  /** Commercial result of the year: positive is a profit. */
  result: Cents
  /** Tax balance sheet less commercial balance sheet. */
  taxAdjustments: Cents
  addBacks: Record<AddBack, BookValue>
  financing: Record<FinancingKind, BookValue>
  turnover: Cents
  wages: Cents
  /** Shares in corporations, income positive; `loss` and `cost` are negative. */
  shares: Record<ShareKind, BookValue>
  /** Profit transfer agreements: received from subsidiaries, losses covered for them, transferred to the parent, covered by it. */
  group: Record<GroupKind, BookValue>
  /** For § 4h EStG: interest paid and received, depreciation without special ones. */
  interest: Record<'expenses' | 'income' | 'depreciation' | 'affiliated', BookValue>
  /** Income no income tax reaches, such as an investment grant. */
  exempt: BookValue
  /** Equity of the tax balance sheet at the end of the year, with the result. */
  equity: Cents
  nominalCapital: Cents
  /** There are bookings at all. */
  booked: boolean
}

const financingOf: Record<string, FinancingKind> = { zinsen: 'interest', renten: 'annuities', stille: 'silentPartner', miete_beweglich: 'movableRent', leasing: 'movableRent', leasing_elektro: 'movableRentElectric', miete_unbeweglich: 'immovableRent', lizenzen: 'licences' }

const groupPlaces: Record<string, [GroupKind, 1 | -1]> = { 'guv.9a': ['received', -1], 'guv.13a': ['covered', 1], 'guv.16b': ['transferred', 1], 'guv.16a': ['absorbed', -1] }
const isInterestIncome = (a: Account) => a.hgb!.startsWith('guv.11') || (a.hgb!.startsWith('guv.10') && /Ausleihung|Zins/.test(a.name))
/** Not under § 6 Abs. 2, 2a or § 7 EStG, or not in the tax balance sheet at all. */
const specialDepreciation = /^Außerplanmäßige|Sonderabschreibung|Sondervorschriften|§ 7g|§ 6b|§ 7b|Ingangsetzung|selbst geschaffene/

/** The chart says that an account is not deductible; its standard name says why. Anything unknown is still added back, as "other". */
function reason(account: Pick<Account, 'name' | 'nonDeductible' | 'kind'>, corporation: boolean): AddBack | null {
  const { name } = account
  if (!account.nonDeductible) return /^Zuwendungen, Spenden/.test(name) && account.kind === 'expense' ? (/politische Parteien/.test(name) && corporation ? 'other' : 'donations') : name === 'Grundsteuer' ? 'propertyTax' : null
  if (/latente/.test(name)) return 'other'
  if (/Gewerbesteuer/.test(name)) return 'tradeTax'
  if (/Anrechenbarer Solidarität/.test(name)) return 'capitalSoli'
  if (/Solidaritätszuschl/.test(name)) return 'soli'
  if (/Kapitalertragsteuer/.test(name)) return 'capitalTax'
  if (/^Körperschaftsteuer/.test(name)) return 'corporateTax'
  if (/Nebenleistungen zu Steuern|AO nicht abzugsfähig|Verspätungszuschläge/.test(name)) return 'surcharges'
  if (/^Bewirtungskosten/.test(name)) return 'entertainment'
  if (/Geschenke/.test(name)) return 'gifts'
  if (/Geldbuße/.test(name)) return 'fines'
  return 'other'
}

const empty = (): BookValue => ({ amount: 0, accounts: [] })
const isResult = (a: Account | undefined) => a?.hgb?.startsWith('guv.') === true && !a.hgb.startsWith('guv.verwendung')

/** Every fiscal year that ends in this tax year, first to last; their results count together (§ 7 Abs. 4 KStG, § 4a Abs. 2 Nr. 2 EStG, § 10 Abs. 2 GewStG). */
export const fiscalYearsOf = (db: Db, clientId: number, taxYear: number): FiscalYear[] =>
  db.all<FiscalYear>(`SELECT * FROM fiscalYears WHERE clientId = ? AND "end" BETWEEN ? AND ? ORDER BY "end"`, [clientId, `${taxYear}-01-01`, `${taxYear}-12-31`])
export const namesOf = (years: FiscalYear[]): string => years.map((fy) => fy.name).join(' und ')

/** Names of the standard chart, so that a renamed account keeps its meaning. */
function standardNames(client: Client, chart: Chart): (a: Account) => string {
  const names = new Map(standardChart(client.chart).map((a) => [chart.std(a.nr), a.name]))
  return (a) => names.get(a.nr) ?? a.name
}

const exemptIn = (chart: Chart) => new Set(exemptAccounts[chart.name].map((nr) => chart.std(nr)))
const sharesIn = (chart: Chart) => new Map(shareKinds.flatMap((kind) => shareAccounts[chart.name][kind].map((nr) => [chart.std(nr), kind] as const)))
/** Partial income method: of a net result from shares, this part does not count. */
export const untaxedPart = (net: Cents): Cents => net - mulDiv(net, partialIncomePercent, 100)

const noFigures = (): BookFigures => ({
  result: 0, taxAdjustments: 0, turnover: 0, wages: 0, shares: Object.fromEntries(shareKinds.map((k) => [k, empty()])) as Record<ShareKind, BookValue>, group: { received: empty(), covered: empty(), transferred: empty(), absorbed: empty() }, interest: { expenses: empty(), income: empty(), depreciation: empty(), affiliated: empty() }, exempt: empty(), equity: 0, nominalCapital: 0, booked: false,
  addBacks: { corporateTax: empty(), soli: empty(), tradeTax: empty(), capitalTax: empty(), capitalSoli: empty(), surcharges: empty(), entertainment: empty(), gifts: empty(), fines: empty(), supervisoryBoard: empty(), interestLimit: empty(), other: empty(), donations: empty(), propertyTax: empty() },
  financing: { interest: empty(), annuities: empty(), silentPartner: empty(), movableRent: empty(), movableRentElectric: empty(), immovableRent: empty(), licences: empty() },
})
function together(a: BookValue, b: BookValue): BookValue {
  const accounts = new Map(a.accounts.map((x) => [x.nr, x]))
  for (const x of b.accounts) accounts.set(x.nr, { ...x, amount: x.amount + (accounts.get(x.nr)?.amount ?? 0) })
  return { amount: a.amount + b.amount, accounts: [...accounts.values()] }
}
const togetherAll = <K extends string>(a: Record<K, BookValue>, b: Record<K, BookValue>) => Object.fromEntries((Object.keys(a) as K[]).map((k) => [k, together(a[k], b[k])])) as Record<K, BookValue>

/** The books of all fiscal years of a tax year in one: results add up, equity is that of the last one. */
export const bookFigures = (db: Db, client: Client, years: FiscalYear[]): BookFigures =>
  years.map((fy) => figuresOfYear(db, client, fy)).reduce((a, b) => ({
    result: a.result + b.result, taxAdjustments: a.taxAdjustments + b.taxAdjustments, turnover: a.turnover + b.turnover, wages: a.wages + b.wages,
    shares: togetherAll(a.shares, b.shares), group: togetherAll(a.group, b.group), interest: togetherAll(a.interest, b.interest), exempt: together(a.exempt, b.exempt), addBacks: togetherAll(a.addBacks, b.addBacks), financing: togetherAll(a.financing, b.financing),
    equity: b.equity, nominalCapital: b.nominalCapital, booked: a.booked || b.booked,
  }), noFigures())

function figuresOfYear(db: Db, client: Client, fy: FiscalYear): BookFigures {
  const chart = getChart(db, client)
  const nameOf = standardNames(client, chart)
  const corporation = corporations.includes(client.legalForm)
  const hgb = balances(db, client.id, fy, { book: 'hgb' })
  const tax = balances(db, client.id, fy, { book: 'tax' })
  const figures: BookFigures = { ...noFigures(), booked: hgb.size > 0 }
  const exempt = exemptIn(chart)
  const shares = sharesIn(chart)
  const put = (target: BookValue, a: Account, amount: Cents) => {
    if (!amount) return
    target.amount += amount
    target.accounts.push({ nr: a.nr, name: a.name, amount })
  }

  let taxResult = 0
  let refused: { account: Account; amount: Cents } | null = null
  for (const [nr, b] of tax) {
    const account = chart.get(nr)
    if (!account) continue
    if (!isResult(account)) continue
    taxResult -= b.balance
    if (account.hgb === 'guv.1') figures.turnover -= b.balance
    if (account.hgb!.startsWith('guv.6a')) figures.wages += b.balance
    if (exempt.has(nr)) put(figures.exempt, account, -b.balance)
    const share = shares.get(nr)
    if (share) put(figures.shares[share], account, -b.balance)
    const place = groupPlaces[account.hgb!]
    if (place && !account.gewst) put(figures.group[place[0]], account, place[1] * b.balance)
    if (account.gewst === 'zinsen') put(figures.interest.expenses, account, b.balance)
    if (account.gewst === 'zinsen' && account.hgb!.endsWith('.vu')) put(figures.interest.affiliated, account, b.balance)
    if (isInterestIncome(account) && !exempt.has(nr) && !share) put(figures.interest.income, account, -b.balance)
    if (account.hgb === 'guv.7a' && !specialDepreciation.test(nameOf(account))) put(figures.interest.depreciation, account, b.balance)
    const financing = financingOf[account.gewst ?? '']
    if (financing) put(figures.financing[financing], account, b.balance)
    const name = nameOf(account)
    if (/^Nicht abzugsfähige Bewirtungskosten/.test(name)) refused = { account, amount: b.balance }
    else {
      const why = reason({ ...account, name }, corporation)
      if (why) put(figures.addBacks[why], account, b.balance)
    }
  }
  // Where the 30 % sit on their own account, the engine still wants the full amount; more than 30 % is refused as a whole.
  if (refused) {
    const share = Math.min(refused.amount, Math.round((figures.addBacks.entertainment.amount * 3) / 7))
    put(figures.addBacks.entertainment, refused.account, share)
    put(figures.addBacks.other, refused.account, refused.amount - share)
  }
  for (const [nr, b] of hgb) if (isResult(chart.get(nr))) figures.result -= b.balance
  figures.taxAdjustments = taxResult - figures.result
  // With last year's closing balances while the opening is not booked yet, like the balance sheet.
  for (const { account, amount } of balancesAt(db, client, fy, fy.end, 'tax').list) {
    if (account.hgb?.startsWith('passiva.A.') || account.hgb?.startsWith('guv.')) figures.equity -= amount
    if (nameOf(account) === 'Gezeichnetes Kapital') figures.nominalCapital -= amount
  }
  return figures
}

/** What the fixed assets correct outside the balance sheet, §§ 6b, 7g EStG. */
export function assetCorrections(db: Db, clientId: number, years: FiscalYear[]): { deduction: Cents; addBack: Cents; surcharge: Cents; total: Cents } {
  const rows = years.flatMap((fy) => offBalance(db, clientId, fy.id))
  const of = (test: (law: string) => boolean) => sum(rows.filter((r) => test(r.law)).map((r) => r.amount))
  const deduction = of((law) => law.startsWith('§ 7g Abs. 1 '))
  const surcharge = of((law) => law.startsWith('§ 6b '))
  const total = sum(rows.map((r) => r.amount))
  return { deduction: -deduction, surcharge, addBack: of((law) => law.startsWith('§ 7g ')) - deduction, total }
}

/** Expenses in the books that no tax return accepts (§ 4 Abs. 5 and 5b, § 12 EStG, § 10 KStG). */
const refusedIn = ({ addBacks: b }: BookFigures): Cents => b.tradeTax.amount + b.corporateTax.amount + b.soli.amount + b.capitalTax.amount + b.capitalSoli.amount + b.surcharges.amount + Math.round(b.entertainment.amount * 0.3) + b.gifts.amount + b.fines.amount + b.other.amount
/** Result on the cash basis with every expense in it, as a corporation tax return starts from it; null with a balance sheet. The Anlage EÜR leaves out what is refused, the return adds it back itself. */
export function cashResult(db: Db, client: Client, years: FiscalYear[], f: BookFigures): Cents | null {
  return client.profitMethod === 'euer' ? sum(years.map((fy) => eur(db, client.id, fy).profit)) - refusedIn(f) : null
}

/** Profit for income tax or Feststellung: Anlage EÜR with the interest refused by § 4 Abs. 4a EStG, or the annual result with everything that § 4 Abs. 5, 5b EStG refuses; without exempt income, with 60 % of what shares in corporations bring, and with the corrections of the fixed assets. */
export function businessProfit(db: Db, client: Client, years: FiscalYear[]): { profit: Cents; source: string } | null {
  const corrections = assetCorrections(db, client.id, years).total
  if (client.profitMethod === 'euer') {
    const chart = getChart(db, client)
    const [exempt, shares] = [exemptIn(chart), sharesIn(chart)]
    const reports = years.map((fy) => eur(db, client.id, fy)).filter((r) => r.income || r.expenses)
    const booked = reports.flatMap((r) => r.lines).filter((l) => l.type !== 'info' && l.deductible).flatMap((l) => l.accounts.map((a) => ({ nr: a.nr, amount: l.type === 'income' ? a.amount : -l.sign * a.amount })))
    const of = (wanted: { has(nr: string): boolean }) => sum(booked.filter((a) => wanted.has(a.nr)).map((a) => a.amount))
    const refused = sum(years.map((fy) => overdrawnInterest(db, client, fy)?.joint ?? 0))
    return reports.length ? { profit: sum(reports.map((r) => r.profit)) + refused - of(exempt) - untaxedPart(of(shares)) + corrections, source: `Anlage EÜR ${namesOf(years)}` } : null
  }
  const f = bookFigures(db, client, years)
  if (!f.booked) return null
  // Private donations of an owner do not reduce the profit either (§ 10b EStG).
  return { profit: f.result + f.taxAdjustments + refusedIn(f) + f.addBacks.donations.amount - f.exempt.amount - untaxedPart(sum(Object.values(f.shares).map((v) => v.amount))) + corrections, source: `Jahresabschluss ${namesOf(years)}` }
}

export const isPartnership = (client: Pick<Client, 'legalForm'>): boolean => partnerships.includes(client.legalForm)
export const isCorporation = (client: Pick<Client, 'legalForm'>): boolean => corporations.includes(client.legalForm)
