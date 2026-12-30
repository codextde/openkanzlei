import { formatDate, year as yearOf } from '../../../../core/dates.ts'
import { nonprofitNr } from '../../../../core/industry/nonprofit/accounts.ts'
import { gemAnnexes, gemParts } from '../../../../core/industry/nonprofit/gem.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { type Client, client, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { sphereBooks } from './books.ts'
import { fundsView } from './funds.ts'
import { allIncome, limitView } from './limits.ts'
import { need, settingsOf } from './settings.ts'

export function gemView(db: Db, c: Client, fy: FiscalYear) {
  const s = settingsOf(db, c)
  const b = sphereBooks(db, c, fy)
  const limits = limitView(db, c, fy, b)
  const funds = fundsView(db, c, fy)
  const by = (sphere: 'geschaeft' | 'zweck') => {
    const rows = new Map<string, number>()
    for (const l of b.lines) if (l.income && l.target === sphere) rows.set(l.name, (rows.get(l.name) ?? 0) + l.gross)
    return [...rows].map(([name, income]) => ({ name, income })).sort((x, y) => y.income - x.income)
  }
  const business = by('geschaeft')
  const passed = getChart(db, c).std(nonprofitNr(c.chart, 68))
  const period = Number(s.notice?.period?.match(/\d{4}(?!.*\d{4})/)?.[0])
  const year = yearOf(fy.end)
  return {
    year,
    parts: gemParts({
      years: { from: period && year - period <= 3 && year > period ? period + 1 : year, to: year }, purposes: s.purposes, statutes: s.statutes ? formatDate(s.statutes) : null, income: allIncome(b), business: business.length ? { names: business.map((x) => x.name), income: b.income.geschaeft, costs: b.costs.geschaeft } : null,
      businessIncome: b.gross.geschaeft, allBusinessIncome: b.gross.geschaeft + b.gross.zweck, limit: limits.business.limit, purpose: by('zweck'),
      sports: limits.sports ? { income: limits.sports.income, optOut: limits.sports.optOut, outside: limits.sports.business } : null,
      reserves: funds.reserves.map((r) => ({ kind: r.kind, amount: r.amount })), toAssets: sum(funds.reserves.filter((r) => r.kind === 'vermoegen' || r.kind === 'aufbau').flatMap((r) => r.moves.filter((m) => m.date >= fy.start && m.amount > 0).map((m) => m.amount))),
      passedOn: -sum(b.lines.filter((l) => l.account === passed).map((l) => l.amount)),
    }),
    annexes: gemAnnexes({ businessIncome: b.gross.geschaeft, limit: limits.business.limit, profit: limits.business.profit, allowance: limits.business.allowance }),
    unassigned: b.open.count, period: s.notice?.period ?? null,
    /** Public register at the Bundeszentralamt für Steuern, § 60b AO. */
    register: { id: s.registerId, purposes: s.purposes, office: s.notice?.office ?? null, notice: s.notice?.date ?? null, name: c.name, address: [c.street, [c.zip, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), iban: c.iban },
  }
}
export const gemApi = {
  npGem: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    need(c.db, c.clientId)
    return gemView(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))
  }),
}
