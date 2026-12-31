import { formatDate } from '../../../../core/dates.ts'
import { formatEuro, sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client } from '../../../module.ts'
import { loadReserves, reserveCandidates, reserveYear } from '../../assets/reserves.ts'
import { bookDepreciation, depreciationDue } from '../../assets/service.ts'
import type { FiscalYear } from '../../clients/index.ts'
import { allowances } from '../../opos/allowance.ts'
import { accountInterest } from './accountInterest.ts'
import { advances } from './advances.ts'
import { cashLimitHelper } from './cashLimit.ts'
import { entertainment, interest, privateUse } from './costs.ts'
import { currency } from './currency.ts'
import { deferralHelper } from './deferrals.ts'
import { bookDrafts, type Helper, helperState, type HelperState, requireOpenYear, scopeOf, workInput } from './frame.ts'
import { ownGoods } from './ownGoods.ts'
import { provisionHelper } from './provisions.ts'
import { inventory } from './stock.ts'
import { appropriation, deferredTax, taxProvision } from './taxes.ts'
import { vatFindings } from '../vatCheck.ts'

/** Helpers that calculate and book here. Taxes and appropriation need the result, so they stand last. */
export const helpers = { inventory, deferrals: deferralHelper, provisions: provisionHelper, advances, currency, interest, accountInterest, privateUse, ownGoods, cashLimit: cashLimitHelper, entertainment, deferredTax, taxes: taxProvision, appropriation } as const
export type HelperKey = keyof typeof helpers
export const helperKeys = Object.keys(helpers) as HelperKey[]
const order = ['depreciation', 'reserves', 'inventory', 'deferrals', 'provisions', 'advances', 'currency', 'receivables', 'interest', 'accountInterest', 'privateUse', 'ownGoods', 'cashLimit', 'entertainment', 'vat', 'deferredTax', 'taxes', 'appropriation'] as const

const helperOf = (key: HelperKey) => helpers[key] as unknown as Helper<unknown>

export function helperInput(db: Db, fy: FiscalYear, key: HelperKey): unknown {
  return workInput(db, fy, key, helperOf(key).input)
}
export function helperView(db: Db, client: Client, fy: FiscalYear, key: HelperKey): HelperState & { title: string; law: string; input: unknown } {
  const helper = helperOf(key)
  if (!helper.applies(client)) throw new AppError(`„${helper.title}“ gibt es bei diesem Mandanten nicht.`)
  const s = scopeOf(db, client, fy)
  const input = helperInput(db, fy, key)
  return { title: helper.title, law: typeof helper.law === 'string' ? helper.law : helper.law(client), input, ...helperState(s, key, helper.plan(s, input)) }
}
export function bookHelper(db: Db, client: Client, fy: FiscalYear, key: HelperKey, userId: number | null): number {
  const helper = helperOf(key)
  if (!helper.applies(client)) throw new AppError(`„${helper.title}“ gibt es bei diesem Mandanten nicht.`)
  const s = scopeOf(db, client, fy)
  return bookDrafts(s, key, helper.plan(s, helperInput(db, fy, key)), userId)
}

export interface HelperSummary {
  key: (typeof order)[number]
  title: string
  law: string
  state: HelperState['state']
  /** What there is to say in a few words. */
  text: string
  /** Page of another part of the program that does the work. */
  page?: string
}

function depreciationSummary(db: Db, client: Client, fy: FiscalYear): HelperSummary {
  const due = depreciationDue(db, client.id, fy.id, { to: fy.end }).filter((d) => d.book !== 'calc')
  const assets = db.value<number>("SELECT COUNT(*) FROM entries WHERE clientId = ? AND fiscalYearId = ? AND origin LIKE 'asset%'", [client.id, fy.id])!
  const total = sum(due.map((d) => Math.abs(d.amount)))
  return { key: 'depreciation', title: 'Abschreibungen', law: '§ 253 Abs. 3 HGB, § 7 EStG', page: 'anlagen/abschreibung', state: due.length ? (assets ? 'changed' : 'open') : assets ? 'booked' : 'none', text: due.length ? `${formatEuro(total)} fehlen noch` : assets ? 'für das ganze Jahr gebucht' : 'keine Anlagen' }
}
/** Kept by the asset module: hidden reserves of a sale that wait for a new asset. Only clients with a case see the line. */
function reservesSummary(db: Db, client: Client, fy: FiscalYear): HelperSummary[] {
  const list = loadReserves(db, client).filter((r) => r.date <= fy.end).map((r) => ({ ...r, ...reserveYear(r, fy.start, fy.end) })).filter((r) => r.opening || r.formed || r.closing)
  const due = list.filter((r) => r.closing && r.end <= fy.end)
  const chances = reserveCandidates(db, client).filter((c) => !c.problem && c.date >= fy.start && c.date <= fy.end)
  if (!list.length && !chances.length) return []
  const text = due.length ? `${formatEuro(sum(due.map((r) => r.closing)))} bis ${formatDate(fy.end)} übertragen oder auflösen` : list.length ? `${formatEuro(sum(list.map((r) => r.closing)))} am Jahresende` : `Gewinn von ${formatEuro(sum(chances.map((c) => c.gain)))} lässt sich übertragen`
  return [{ key: 'reserves', title: 'Rücklagen für neue Anlagen', law: '§ 6b EStG, R 6.6 EStR', page: 'anlagen/7g', state: due.length ? 'open' : list.length ? 'booked' : 'none', text }]
}
function receivablesSummary(db: Db, client: Client, fy: FiscalYear): HelperSummary {
  const { single, general } = allowances(db, client, fy)
  const change = single.change + general.change
  const target = single.target + general.target
  return { key: 'receivables', title: 'Wertberichtigungen', law: '§ 253 Abs. 4 HGB', page: 'wertberichtigung', state: change ? (single.current + general.current ? 'changed' : 'open') : target ? 'booked' : 'none', text: change ? `${formatEuro(Math.abs(change))} ${change > 0 ? 'zuführen' : 'auflösen'}` : target ? `${formatEuro(target)} gebildet` : 'keine Forderung bewertet' }
}
function vatSummary(db: Db, client: Client, fy: FiscalYear): HelperSummary {
  const off = vatFindings(db, client, fy)
  return { key: 'vat', title: 'Umsatzsteuer-Verprobung', law: '§ 22 UStG', page: 'ust-erklaerung', state: off.length ? 'open' : 'booked', text: off.length > 1 ? `${off.length} Abweichungen` : off[0] ?? 'Umsätze und Steuer passen zusammen' }
}

/** Entries at the end of the year in the order they build on each other. */
export function helperOverview(db: Db, client: Client, fy: FiscalYear): HelperSummary[] {
  return order.flatMap((key): HelperSummary[] => {
    if (key === 'depreciation') return [depreciationSummary(db, client, fy)]
    if (key === 'reserves') return reservesSummary(db, client, fy)
    if (key === 'receivables') return client.profitMethod === 'bilanz' ? [receivablesSummary(db, client, fy)] : []
    if (key === 'vat') return client.vatMethod === 'none' ? [] : [vatSummary(db, client, fy)]
    if (!helpers[key].applies(client)) return []
    const { title, law, state, steps, drafts, obsolete, missing } = helperView(db, client, fy, key)
    // Only clients with such a payment see the line.
    if (key === 'cashLimit' && state === 'none' && !steps.length) return []
    const open = drafts.filter((d) => d.state !== 'booked').length + obsolete.length
    const text = missing && open === 0 ? missing : state === 'none' ? 'nichts zu buchen' : state === 'booked' ? `${drafts.length} ${drafts.length === 1 ? 'Buchung' : 'Buchungen'}, ${formatEuro(sum(drafts.map((d) => Math.abs(d.amount))))}` : `${open} ${open === 1 ? 'Buchung' : 'Buchungen'} offen`
    return [{ key, title, law, state, text }]
  })
}

/** Books depreciation and every helper that is not up to date, in the right order. */
export function bookAll(db: Db, client: Client, fy: FiscalYear, userId: number | null): number {
  requireOpenYear(fy)
  let changes = depreciationDue(db, client.id, fy.id, { to: fy.end }).length ? bookDepreciation(db, client.id, fy.id, { mode: 'year', userId }).entryIds.length : 0
  for (const key of helperKeys) if (helpers[key].applies(client)) changes += bookHelper(db, client, fy, key, userId)
  return changes
}
