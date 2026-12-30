import { addDays, day, type IsoDate, makeDate, year as yearOf } from '../dates.ts'
import { allocate, type Cents, sum } from '../money.ts'
import { mulDiv } from '../tax/est.ts'

/** Withholding tax on the profit of a business without legal personality (§ 20 Abs. 1 Nr. 10 Buchst. b EStG). Rz: letter of the BMF of 28 January 2019, BStBl I p. 97, as changed on 4 April 2022. */
export const yieldLimits = { turnover: 350_000_00, profit: 30_000_00 }
export const businessKinds = { regie: 'Regiebetrieb', eigen: 'Eigenbetrieb', exempt: 'Steuerbegünstigt oder befreit' } as const
export type BusinessKind = keyof typeof businessKinds

export interface YieldYear {
  year: number
  /** The profit is found by comparing balance sheets. */
  balance: boolean
  turnover: Cents
  /** Annual result after taxes; null: not known. */
  profit: Cents | null
  /** Left in the Regiebetrieb by resolution. */
  kept: Cents
  keptOn: IsoDate | null
  /** Reinvested or used for debts of the Regiebetrieb within the year; needs no resolution. */
  invested: Cents
  /** Profit of this year the Eigenbetrieb hands over by resolution. */
  paidOut: Cents
  paidOutOn: IsoDate | null
  adoptedOn: IsoDate | null
  released: Cents
  releasedOn: IsoDate | null
  /** Hidden distributions. */
  hidden: Cents
  paidIn: Cents
  /** Equity at the end of the year before. */
  equity: Cents
  nominal: Cents
  /** Contribution account at the start; null: goes on from the year before. */
  opening: Cents | null
  /** The return of contributions was certified in time (§ 27 Abs. 3 and 5 KStG). */
  certified: boolean
}
export const yieldEvents = { profit: 'Gewinn', hidden: 'Verdeckte Gewinnausschüttung', released: 'Aufgelöste Rücklagen' } as const
export interface YieldEvent {
  kind: keyof typeof yieldEvents
  /** Year whose profit or resolution it is. */
  year: number
  /** Year of the contribution account it counts in. */
  service: number
  arisesOn: IsoDate
  amount: Cents
  /** Paid out of the contribution account, no income (Rz 42). */
  used: Cents
  taxed: Cents
}
export interface YieldAccount {
  year: number
  opening: Cents
  paidIn: Cents
  /** Loss of the Regiebetrieb the municipality has covered (Rz 55), or profit left in it in a year without the tax (Rz 45). */
  added: Cents
  /** Everything the business has handed over. */
  services: Cents
  distributable: Cents
  /** What the account would give; counts only once it is certified. */
  possible: Cents
  used: Cents
  closing: Cents
}
export interface YieldResult {
  year: number
  /** Balance sheet or above a limit (Rz 17, 18). */
  applies: boolean
  profit: Cents | null
  reserves: Cents
  /** The resolution came after the eight months and does not count (Rz 35). */
  late: boolean
  events: YieldEvent[]
  account: YieldAccount
}

/** § 44 Abs. 6 Satz 2 EStG: with the adopted balance sheet, at the latest eight months after the end of the year. */
export const latestDay = (year: number): IsoDate => makeDate(year + 1, 8, 31)
const reached = (y: YieldYear): boolean => y.balance || y.turnover > yieldLimits.turnover || (y.profit ?? 0) > yieldLimits.profit

/** Consecutive years of one business. The contribution account goes on from year to year. */
export function yieldsOf(kind: BusinessKind, years: YieldYear[]): YieldResult[] {
  const events: Omit<YieldEvent, 'used' | 'taxed'>[] = []
  const facts = years.map((y) => {
    const applies = kind !== 'exempt' && reached(y)
    const profit = Math.max(0, y.profit ?? 0)
    const late = y.kept > 0 && applies && (!y.keptOn || y.keptOn > latestDay(y.year))
    const reserves = kind === 'eigen' ? profit - Math.min(profit, y.paidOut) : Math.min(profit, y.invested + (late ? 0 : y.kept))
    const arisesOn = y.adoptedOn && y.adoptedOn < latestDay(y.year) ? y.adoptedOn : latestDay(y.year)
    const moved = kind === 'eigen' ? profit - reserves : applies ? profit - reserves : 0
    if (kind !== 'exempt') {
      if (moved) events.push({ kind: 'profit', year: y.year, service: kind === 'eigen' ? yearOf(y.paidOutOn ?? arisesOn) : y.year, arisesOn, amount: moved })
      if (y.hidden && applies) events.push({ kind: 'hidden', year: y.year, service: y.year, arisesOn, amount: y.hidden })
      if (y.released && y.releasedOn) events.push({ kind: 'released', year: y.year, service: y.year, arisesOn: addDays(y.releasedOn, 1), amount: y.released })
    }
    const covered = kind === 'regie' ? Math.max(0, -(y.profit ?? 0)) : 0
    const left = applies || kind === 'exempt' ? 0 : kind === 'eigen' ? profit : reserves
    return { applies, late, reserves, added: covered + left }
  })
  const done: YieldEvent[] = []
  let carried = 0
  const results = years.map((y, i): YieldResult => {
    const own = events.filter((e) => e.service === y.year)
    const opening = y.opening ?? carried
    const distributable = Math.max(0, y.equity - y.nominal - opening)
    const services = sum(own.map((e) => e.amount))
    const possible = Math.min(Math.max(0, opening), Math.max(0, services - distributable))
    const used = y.certified ? possible : 0
    // Several payments of a year share the account by their amounts.
    const parts = own.length ? allocate(used, own.map((e) => e.amount)) : []
    done.push(...own.map((e, n) => ({ ...e, used: parts[n]!, taxed: e.amount - parts[n]! })))
    const { applies, late, reserves, added } = facts[i]!
    carried = opening + y.paidIn + added - used
    return { year: y.year, applies, late, reserves, profit: y.profit, events: [], account: { year: y.year, opening, paidIn: y.paidIn, added, services, distributable, possible, used, closing: carried } }
  })
  return results.map((r) => ({ ...r, events: done.filter((e) => e.year === r.year) }))
}

export interface YieldTax {
  taxed: Cents
  capitalTax: Cents
  soli: Cents
  total: Cents
}
/** 15 % (§ 43a Abs. 1 Satz 1 Nr. 2 EStG) and 5.5 % surcharge. */
export function yieldTax(taxed: Cents): YieldTax {
  const capitalTax = mulDiv(taxed, 15, 100, 'down')
  const soli = mulDiv(capitalTax, 55, 1000, 'down')
  return { taxed, capitalTax, soli, total: capitalTax + soli }
}
/** The return is one of the month; tax and return are due on the tenth of the next (§ 44 Abs. 1 Satz 5 EStG). */
export const dueAfter = (arisesOn: IsoDate): IsoDate => {
  const next = addDays(arisesOn, 32 - day(arisesOn))
  return makeDate(yearOf(next), Number(next.slice(5, 7)), 10)
}

/** § 8 Abs. 7 Satz 2 KStG names the reasons for a price that does not cover the costs; the list is closed (Rz 40 to 46 of the BMF letter of 12 November 2009, BStBl I p. 1303). */
export const lossReasons = {
  traffic: { label: 'Verkehr', examples: 'Öffentlicher Nahverkehr, Flughafen, Parkraumbewirtschaftung, Hafen, Fähre' },
  environment: { label: 'Umwelt', examples: 'Entsorgung von Gewerbemüll, soweit nicht hoheitlich' },
  social: { label: 'Soziales', examples: 'Kindergärten, Jugend- und Erwachsenenhilfe, Senioreneinrichtungen; nicht Wirtschaftsförderung' },
  culture: { label: 'Kultur', examples: 'Bibliothek, Zoo, Museum, Ausstellung, Kino, Oper, Theater, Orchester' },
  education: { label: 'Bildung', examples: 'Schulen, Kurse, Volkshochschule' },
  health: { label: 'Gesundheit', examples: 'Krankenhaus, Bäder, Kuranlagen, Sportanlagen; nicht Beherbergung' },
  none: { label: 'Keiner dieser Gründe', examples: 'Zum Beispiel Fremdenverkehr, Wirtschaftsförderung, Mehrzweckhalle, Ratskeller' },
} as const
export type LossReason = keyof typeof lossReasons
export const lossOutcomes = { none: 'Kein Verlust', open: 'Dauerverlust prüfen', temporary: 'Kein Dauerverlust', favoured: 'Begünstigter Dauerverlust', hidden: 'Verdeckte Gewinnausschüttung' } as const
export type LossOutcome = keyof typeof lossOutcomes
export interface LossFacts {
  /** Forecast: neither a balanced result nor a profit over the whole life is to be expected (Rz 36). Null: not judged. */
  lasting: boolean | null
  reason: LossReason | null
  /** The business acts itself and does not only let others act (Rz 47). */
  self: boolean
}
export function judgeLoss(profit: Cents, f: LossFacts): LossOutcome {
  if (f.lasting === null) return profit < 0 ? 'open' : 'none'
  if (!f.lasting) return profit < 0 ? 'temporary' : 'none'
  if (!f.reason) return 'open'
  if (f.reason !== 'none' && f.self) return 'favoured'
  return profit < 0 ? 'hidden' : 'none'
}
/** From here on the tax office may ask for a balance sheet (§ 141 Abs. 1 AO). */
export const bookLimits = { turnover: 800_000_00, profit: 80_000_00 }
