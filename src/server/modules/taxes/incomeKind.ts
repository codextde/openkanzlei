import { flatAccounts, flatStandard, regularAccounts } from '../../../core/industry/farming/accounts.ts'
import type { Cents } from '../../../core/money.ts'
import { type OwnKind, owesTradeTax, taxDuties } from '../../../core/tax/legalForms.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { clientSetting, saveClientSetting } from '../clients/index.ts'
import { hasPack, packAccount } from '../industry/store.ts'
import { getChart } from '../ledger/chart.ts'
import { incomeKinds } from './forms/fest.ts'

export interface OwnIncome {
  kind: OwnKind
  /** What it follows from. */
  source: string
  /** Set by a person. */
  chosen: OwnKind | null
  offers: readonly OwnKind[]
  /** The same books hold a trade and a farm of a sole owner; the pack says which part is the farm. */
  farmBeside: boolean
}
export interface Settings {
  kind: OwnKind | null
  /** Tax office of the owner's home when it is not the one of the business. */
  homeOffice: string | null
}
/** Chosen in the E-Bilanz before the returns had this setting. */
const earlier: Record<string, OwnKind | undefined> = { selfEmployment: 'free', forestryAndAgriculture: 'farm' }
const settings = (c: Client): Settings => clientSetting<Settings>(c, 'taxes.income', { kind: earlier[clientSetting(c, 'ebilanz', { income: '' }).income] ?? null, homeOffice: null })
export const homeOfficeOf = (c: Client): string | null => settings(c).homeOffice

/** Trade beside another activity of a partnership that does not colour the rest (BFH 27.08.2014, VIII R 6/12; H 15.8 Abs. 5 EStH). */
const small = { percent: 3, sales: 2_450_000 }

/** Sales by account over the books: those of the farm accounts and the others. */
export function salesOf(db: Db, c: Client): { farm: Cents; other: Cents } {
  const farm = new Set([...flatAccounts, flatStandard, ...regularAccounts].map((a) => packAccount(c, a.nr)))
  const chart = getChart(db, c)
  const sums = { farm: 0, other: 0 }
  const year = db.value<number>('SELECT id FROM fiscalYears f WHERE clientId = ? AND EXISTS (SELECT 1 FROM postings WHERE clientId = f.clientId AND fiscalYearId = f.id) ORDER BY start DESC LIMIT 1', [c.id])
  if (!year) return sums
  for (const { account, amount } of db.all<{ account: string; amount: Cents }>('SELECT account, sum(credit - debit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId = ? GROUP BY account', [c.id, year])) {
    if (farm.has(account)) sums.farm += amount
    else if (chart.get(account)?.hgb === 'guv.1') sums.other += amount
  }
  return sums
}
const tradeBeside = (db: Db, c: Client): boolean => {
  const { farm, other } = salesOf(db, c)
  return other > small.sales || other * 100 > (farm + other) * small.percent
}

const letting = /Vermietung und Verpachtung|Grundstückserträge/
/** What the income in all books consists of: only rent, mostly rent, only interest and dividends. */
function booksOf(db: Db, c: Client): 'rent' | 'mostlyRent' | 'capital' | null {
  const chart = getChart(db, c)
  const sums = { rent: 0, capital: 0, other: 0 }
  const years = db.all<{ id: number }>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id]).map((y) => y.id)
  for (const { account, amount } of db.all<{ account: string; amount: Cents }>('SELECT account, sum(credit - debit) AS amount FROM postings WHERE clientId = ? AND fiscalYearId IN (SELECT value FROM json_each(?)) GROUP BY account', [c.id, JSON.stringify(years)])) {
    const found = chart.get(account)
    if (found?.kind !== 'revenue' || !amount) continue
    if (letting.test(found.name)) sums.rent += amount
    else if (/^guv\.(9|10|11)/.test(found.hgb ?? '')) sums.capital += amount
    else sums.other += amount
  }
  if (sums.rent > 0 && !sums.other) return 'rent'
  if (sums.rent > sums.other) return 'mostlyRent'
  return sums.capital > 0 && !sums.other && !sums.rent ? 'capital' : null
}

/** Kind of income the books of a sole owner or a partnership lead to: what somebody has set, the pack, the books, the legal form. null for those who pay corporation tax. */
export function ownIncome(db: Db, c: Client): OwnIncome | null {
  const { kinds: offers, trade } = taxDuties[c.legalForm]
  const farming = () => hasPack(db, c.id, 'farming')
  if (!offers.length) return c.legalForm === 'privat' && farming() ? { kind: 'farm', source: 'Branche Landwirtschaft', chosen: null, offers, farmBeside: false } : null
  const saved = settings(c).kind
  const chosen = saved && offers.includes(saved) ? saved : null
  const alone = () => taxDuties[c.legalForm].income === 'est' && farming() && farmApart(db, c)
  const found = (kind: OwnKind, source: string, farmBeside = false): OwnIncome => ({ kind, source, chosen, offers, farmBeside })
  if (chosen) return found(chosen, 'Von der Kanzlei festgelegt', chosen === 'trade' && alone())
  if (offers.length === 1) return found(offers[0]!, 'Rechtsform')
  // § 15 Abs. 3 Nr. 2 EStG: by its form alone, whatever it does.
  if (trade === 'always') return found('trade', 'Rechtsform (§ 15 Abs. 3 Nr. 2 EStG)')
  if (farming()) {
    if (taxDuties[c.legalForm].income === 'est') return alone() ? found('trade', 'Branche: Gewerbe neben der Landwirtschaft', true) : found('farm', 'Branche Landwirtschaft')
    return tradeBeside(db, c) ? found('trade', 'Verkäufe neben der Landwirtschaft machen alles gewerblich (§ 15 Abs. 3 Nr. 1 EStG)') : found('farm', 'Branche Landwirtschaft')
  }
  const books = booksOf(db, c)
  if (books === 'rent') return found('rent', 'Nur Mieten in der Buchführung')
  if (c.tradeTaxRate !== null) return found('trade', 'Rechtsform und Hebesatz')
  if (books === 'mostlyRent') return found('rent', 'Vor allem Mieten in der Buchführung')
  if (books === 'capital') return found('capital', 'Nur Kapitalerträge in der Buchführung')
  return c.legalForm === 'gbr' ? found('free', 'Rechtsform, ohne Hebesatz') : found('trade', 'Rechtsform')
}

const farmMethod = (db: Db, c: Client): string => db.value<string>('SELECT a.method FROM farmAverages a JOIN fiscalYears f ON f.id = a.fiscalYearId WHERE a.clientId = ? ORDER BY f.start DESC LIMIT 1', [c.id]) ?? 'books'
/** The profit of the farm comes from § 13a EStG. */
export function averageRates(db: Db, c: Client): boolean {
  const own = ownIncome(db, c)
  return (own?.kind === 'farm' || own?.farmBeside === true) && hasPack(db, c.id, 'farming') && farmMethod(db, c) === 'average'
}

/** The pack counts only a part of the books of the last year as the farm; the rest is another business. */
function farmApart(db: Db, c: Client): boolean {
  const method = farmMethod(db, c)
  return method === 'alone' || (method !== 'books' && tradeBeside(db, c))
}

/** Files a trade tax return. */
export const paysTradeTax = (db: Db, c: Client): boolean => {
  const { kinds } = taxDuties[c.legalForm]
  if (!kinds.length || !owesTradeTax(c.legalForm, c.tradeTaxRate, 'trade')) return owesTradeTax(c.legalForm, c.tradeTaxRate)
  return ownIncome(db, c)?.kind === 'trade'
}

/** A farm whose fiscal year is not the calendar year has seven months from the end of that year (§ 149 Abs. 2 Satz 2 AO). */
export const farmDeadline = (db: Db, c: Client): boolean => !c.fiscalYearStart.endsWith('-01-01') && ownIncome(db, c)?.kind === 'farm'

export const kindLabel = (kind: OwnKind): string => incomeKinds[kind]

export function saveIncome(db: Db, c: Client, next: Partial<Settings>): void {
  const { kinds, income } = taxDuties[c.legalForm]
  if (next.kind && !kinds.includes(next.kind)) throw new AppError(`Bei dieser Rechtsform sind die Einkünfte nicht frei wählbar.`, 'kind')
  if (next.homeOffice && income !== 'est') throw new AppError('Ein Finanzamt des Wohnsitzes gibt es nur bei Einzelpersonen.', 'homeOffice')
  saveClientSetting(db, c.id, 'taxes.income', { ...settings(c), ...next })
}
