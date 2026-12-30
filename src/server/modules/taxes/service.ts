import { year as yearOf } from '../../../core/dates.ts'
import type { Cents } from '../../../core/money.ts'
import { type Holder, withheld, withholding } from '../../../core/tax/distribution.ts'
import type { State } from '../../../core/tax/est.ts'
import type { GewstResult } from '../../../core/tax/gewst.ts'
import type { KstResult } from '../../../core/tax/kst.ts'
import { getClient } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import type { FiscalYear } from '../clients/index.ts'
import { fullName, shareholders } from '../closing/shareholders.ts'
import { taxedAs } from './formChange.ts'
import { fiscalYearsOf, isCorporation } from './books.ts'
import { gewstFigures, kstFigures } from './corporate.ts'
import { paysTradeTax } from './incomeKind.ts'
import { bookedSources } from './posting.ts'
import { dataOf, type ReturnRow } from './store.ts'

/**
 * Corporation tax and surcharge on the results of all fiscal years that end in `year`, from the books and the return if there is one.
 * `provision` is the year-end position after prepayments. Taxes already booked are added back, so booking the provision
 * does not change the outcome. null when the client does not pay corporation tax or has no such year.
 */
export function kstForYear(db: Db, clientId: number, year: number): KstResult | null {
  const client = taxedAs(db, getClient(db, clientId), year)
  return isCorporation(client) && fiscalYearsOf(db, clientId, year).length ? kstFigures(db, client, year).result : null
}

/** Trade tax of the same year; null for freelancers, farms, private clients and clients without a Hebesatz. */
export function gewstForYear(db: Db, clientId: number, year: number): GewstResult | null {
  const client = taxedAs(db, getClient(db, clientId), year)
  return paysTradeTax(db, client) && fiscalYearsOf(db, clientId, year).length ? gewstFigures(db, client, year).result : null
}

export { type Holder, type HolderShare, withheld, withholding } from '../../../core/tax/distribution.ts'
export { type LedgerRow, ledgerComparison } from './comparison.ts'

export interface FiscalYearTaxes {
  kst: Pick<KstResult, 'taxableIncome' | 'corporateTax' | 'soli' | 'warnings'> | null
  gewst: Pick<GewstResult, 'taxableIncome' | 'tax' | 'warnings'> | null
}
/**
 * What one fiscal year adds to the taxes, for its provision. Usually that is the tax of the calendar year; when several fiscal
 * years end in it, the earlier ones count from the books and the last one takes the rest, so that together they make up the whole.
 */
export function taxesOfFiscalYear(db: Db, clientId: number, fy: FiscalYear): FiscalYearTaxes {
  const year = yearOf(fy.end)
  const client = taxedAs(db, getClient(db, clientId), year)
  const years = fiscalYearsOf(db, clientId, year)
  const position = years.findIndex((y) => y.id === fy.id)
  /** The fiscal years up to this one and the ones before it; the full year follows the return. */
  const both = <T>(figures: (part?: FiscalYear[]) => { result: T }): [now: T, before: T | null] => {
    const upTo = (n: number) => figures(n === years.length ? undefined : years.slice(0, n)).result
    return [upTo(position + 1), position ? upTo(position) : null]
  }
  const [kst, kstBefore] = isCorporation(client) ? both((part) => kstFigures(db, client, year, undefined, part)) : []
  const [gewst, gewstBefore] = paysTradeTax(db, client) ? both((part) => gewstFigures(db, client, year, undefined, part)) : []
  return {
    kst: kst ? { taxableIncome: kst.taxableIncome - (kstBefore?.taxableIncome ?? 0), corporateTax: kst.corporateTax - (kstBefore?.corporateTax ?? 0), soli: kst.soli - (kstBefore?.soli ?? 0), warnings: kst.warnings } : null,
    gewst: gewst ? { taxableIncome: gewst.taxableIncome - (gewstBefore?.taxableIncome ?? 0), tax: gewst.tax - (gewstBefore?.tax ?? 0), warnings: gewst.warnings } : null,
  }
}

/**
 * What a corporation withholds from a distribution: capital gains tax, surcharge and church tax. The one on file for this day and
 * amount counts; otherwise the known shareholders by share, with church tax for those who paid it last time.
 * `booked`: its entries are in the books already.
 */
export function distributionTax(db: Db, clientId: number, d: { date: string; amount: Cents }): { tax: Cents; net: Cents; saved: boolean; booked: boolean } {
  const client = getClient(db, clientId)
  const rows = db.all<{ id: number; resolvedOn: string; paidOn: string; amount: Cents; fromContribution: Cents; holders: string }>('SELECT id, resolvedOn, paidOn, amount, fromContribution, holders FROM taxDistributions WHERE clientId = ? ORDER BY paidOn DESC, id DESC', [clientId])
  const saved = rows.find((r) => r.amount === d.amount && (r.resolvedOn === d.date || r.paidOn === d.date))
  const last = new Set(json<Holder[]>(rows[0]?.holders, []).filter((h) => h.church).map((h) => h.name))
  const people = shareholders(db, clientId, d.date).filter((s) => s.numerator > 0).map((s): Holder => ({ name: fullName(s), street: '', city: '', numerator: s.numerator, denominator: s.denominator, church: last.has(fullName(s)) }))
  const holders = saved ? json<Holder[]>(saved.holders, []) : people.length ? people : [{ name: '', street: '', city: '', numerator: 1, denominator: 1, church: false }]
  const tax = withheld(withholding(d.amount, saved?.fromContribution ?? 0, holders, client.state as State))
  return { tax, net: d.amount - tax, saved: Boolean(saved), booked: Boolean(saved) && bookedSources(db, clientId, 'distributionId').has(saved!.id) }
}

/** The people of the newest income tax return with a name in it; both of a couple. */
export function taxPersons(db: Db, clientId: number): { title: string; firstName: string; lastName: string; birthDate: string | null; taxId: string | null }[] {
  for (const row of db.all<ReturnRow>("SELECT * FROM taxReturns WHERE clientId = ? AND kind = 'est' ORDER BY year DESC", [clientId])) {
    const data = dataOf(row)
    const found = (['A', 'B'] as const).flatMap((p) => {
      const v = data[`person:${p}`]?.[0]?.values
      return v?.lastName ? [{ title: '', firstName: String(v.firstName ?? ''), lastName: String(v.lastName), birthDate: (v.birthDate as string) || null, taxId: (v.taxId as string) || null }] : []
    })
    if (found.length) return found
  }
  return []
}
