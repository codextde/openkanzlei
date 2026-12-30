import { year as yearOf } from '../../../../core/dates.ts'
import { businessTax, flatInputTax, optOutUntil, profitWithFlatAds, sportsState } from '../../../../core/industry/nonprofit/limits.ts'
import { averages } from '../../../../core/industry/nonprofit/dues.ts'
import { splitBySphere } from '../../../../core/industry/nonprofit/spheres.ts'
import { sum } from '../../../../core/money.ts'
import { corporateTaxRate } from '../../../../core/tax/kst.ts'
import type { Db } from '../../../db.ts'
import { type Client, client, zId } from '../../../module.ts'
import { type FiscalYear, fiscalYear, fiscalYears } from '../../clients/index.ts'
import { keysOf, ofRole, type SphereBooks, sphereBooks } from './books.ts'
import { need, rate, settingsOf } from './settings.ts'

/** Income of all kinds with VAT, also what has no sphere yet. */
export const allIncome = (b: SphereBooks): number => sum(b.lines.map((l) => l.gross))
export const yearBefore = (db: Db, fy: FiscalYear): FiscalYear | null => fiscalYears(db, fy.clientId).find((y) => y.end < fy.start) ?? null

export function limitView(db: Db, c: Client, fy: FiscalYear, b: SphereBooks = sphereBooks(db, c, fy)) {
  const year = yearOf(fy.end)
  const s = settingsOf(db, c)
  const keys = keysOf(db, c.id)
  const optedOut = s.optOut !== null && year >= s.optOut
  const sports = ofRole(b, ['sport'], keys, null, 'gross')
  const state = sportsState(sports, rate('sportsLimit', fy.end), optedOut)
  const adsLines = b.lines.filter((l) => l.role === 'ads' && l.target === 'geschaeft')
  const ads = { income: sum(adsLines.filter((l) => l.income).map((l) => l.amount)), costs: -sum(adsLines.filter((l) => !l.income).map((l) => l.amount)) }
  const profit = s.flatAds ? profitWithFlatAds({ profit: b.result.geschaeft, adsIncome: ads.income, adsCosts: ads.costs }, rate('adsProfit', fy.end)) : b.result.geschaeft
  const limit = rate('businessLimit', fy.end)
  // § 10 Nr. 2 KStG, § 4 Abs. 5b EStG: the taxes themselves do not lower the profit.
  const taxes = -sum(b.lines.filter((l) => l.target && /^(Körperschaftsteuer|Solidaritätszuschlag|Gewerbesteuer|Kapitalertragsteuer)/.test(l.name)).map((l) => splitBySphere(l.amount, l.target!, keys).geschaeft))
  const tax = businessTax({ income: b.gross.geschaeft, profit: profit + taxes, limit }, { corporateAllowance: rate('corporateAllowance', fy.end), corporateTax: corporateTaxRate(year), tradeAllowance: rate('tradeAllowance', fy.end), tradeRate: rate('tradeRate', fy.end), municipal: c.tradeTaxRate ?? null })
  const income = allIncome(b)
  const members = db.one<{ members: number; joined: number }>('SELECT count(*) AS members, coalesce(sum(joined BETWEEN $from AND $to), 0) AS joined FROM npMembers WHERE clientId = $c AND joined <= $to AND (left IS NULL OR left >= $from)', { c: c.id, from: fy.start, to: fy.end })!
  const before = yearBefore(db, fy)
  const taxable = (x: SphereBooks) => sum(x.lines.filter((l) => l.income && l.vatCode && l.gross !== l.amount).map((l) => l.amount))
  const last = before ? taxable(sphereBooks(db, c, before)) : null
  return {
    year, flatAds: s.flatAds, municipal: c.tradeTaxRate ?? null,
    business: { income: b.gross.geschaeft, limit, profit, booked: b.result.geschaeft, ads, adsPercent: rate('adsProfit', fy.end), tax, corporateTax: corporateTaxRate(year), allowance: rate('corporateAllowance', fy.end) },
    /** § 64 Abs. 3 Satz 2 AO: nobody has to tell Zweckbetrieb and Geschäftsbetrieb apart. */
    noSplit: b.gross.geschaeft + b.gross.zweck <= limit && b.result.geschaeft + b.result.zweck >= 0,
    sports: s.sports ? { income: sports, limit: rate('sportsLimit', fy.end), state, optOut: s.optOut, boundUntil: s.optOut === null ? null : optOutUntil(s.optOut), purpose: ofRole(b, ['sport'], keys, 'zweck', 'gross'), business: ofRole(b, ['sport'], keys, 'geschaeft', 'gross') } : null,
    funds: { income, limit: rate('fundsLimit', fy.end) },
    fees: { ...averages({ dues: ofRole(b, ['dues', 'levy'], keys, null), members: members.members, entryFees: ofRole(b, ['entry'], keys, null), joined: members.joined }), members: members.members, limit: rate('averageFee', fy.end), entryLimit: rate('averageEntry', fy.end), judged: year >= 2026 },
    inputTax: { now: taxable(b), last, limit: rate('flatInputLimit', fy.end), percent: rate('flatInput', fy.end), possible: last !== null && last <= rate('flatInputLimit', fy.end) && c.profitMethod === 'euer', amount: flatInputTax(taxable(b), rate('flatInput', fy.end)) },
  }
}

export const limitApi = {
  npLimits: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    need(c.db, c.clientId)
    return limitView(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))
  }),
}
