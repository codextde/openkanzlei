import { makeDate, today, year as yearOf } from '../../../../core/dates.ts'
import { incomeKinds, kindLabel } from '../../../../core/industry/health/kinds.ts'
import { smallBusiness } from '../../../../core/industry/health/smallBusiness.ts'
import { health as pack } from '../../../../core/industry/packs/health.ts'
import { rateAt } from '../../../../core/industry/rates.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { type Client, client, zId } from '../../../module.ts'
import { fiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { requirePack } from '../store.ts'
import { type IncomeLine, incomeLines } from './income.ts'
import { healthSettings } from './settings.ts'

/** Turnover of § 19 Abs. 2 UStG: treatments are exempt and do not count, unknown income counts when it stands on a taxed account. */
const counts = (l: IncomeLine) => (l.kind ? incomeKinds[l.kind].group === 'taxed' : !l.free)

export function vatView(db: Db, c: Client, year: number) {
  const { house, small, turnoverBefore } = healthSettings(db, c)
  const chart = getChart(db, c)
  const inYear = (y: number) => incomeLines(db, c, makeDate(y, 1, 1), makeDate(y, 12, 31))
  const lines = inYear(year)
  const taxed = lines.filter(counts)
  const kept = db.value<string>('SELECT MIN(start) FROM fiscalYears WHERE clientId = ?', [c.id])!
  const previous = kept <= makeDate(year - 1, 1, 1) ? sum(inYear(year - 1).filter(counts).map((l) => l.amount)) : turnoverBefore
  const day = makeDate(year, 12, 31) < today() ? makeDate(year, 12, 31) : today()
  const limits = { previousLimit: rateAt(pack.rates!, 'smallPrevious', day), currentLimit: rateAt(pack.rates!, 'smallCurrent', day) }
  /** The limits kept here came with 2025; older years need the law of their time. */
  const olderLaw = day < pack.rates!.find((r) => r.key === 'smallPrevious')!.values[0]!.from
  const state = { ...smallBusiness({ previous, turnover: taxed, ...limits }), ...(olderLaw && { exempt: null, crossedOn: null }) }
  const groups = new Map<string, { label: string; rate: number | null; amount: number; count: number }>()
  for (const l of taxed) {
    const key = l.kind ?? l.account
    const g = groups.get(key) ?? { label: l.kind ? kindLabel(l.kind, house) : `${l.account} ${l.name}`, rate: l.kind ? incomeKinds[l.kind].rate : null, amount: 0, count: 0 }
    groups.set(key, { ...g, amount: g.amount + l.amount, count: g.count + 1 })
  }
  /** Taxed services that stand on an account without VAT although the exemption does not apply. */
  const onlyFrom = state.previous !== null && state.previous <= limits.previousLimit ? state.crossedOn : null
  const withoutTax = small && state.exempt !== false ? [] : taxed.filter((l) => (l.free || chart.get(l.account)?.auto === 'KU') && (!small || !onlyFrom || l.date >= onlyFrom))
  return {
    year, small, olderLaw, ...state, previousKnown: kept <= makeDate(year - 1, 1, 1), groups: [...groups.values()].sort((a, b) => b.amount - a.amount),
    free: sum(lines.filter((l) => !counts(l)).map((l) => l.amount)), open: lines.filter((l) => l.kind === null).length, withoutTax,
  }
}

export const vatApi = {
  healthVat: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, 'health')
    return vatView(c.db, c.client, yearOf(fiscalYear(c.db, c.clientId, i.fiscalYearId).end))
  }),
}
