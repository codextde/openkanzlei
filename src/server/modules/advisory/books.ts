import { type CaseInputs, type CaseKind, defaultDiscount, defaultGift, defaultInvestment, defaultLease, defaultLoans, defaultSuccession, defaultWealth } from '../../../core/advisory/cases.ts'
import { defaultLegalForm } from '../../../core/advisory/legalForm.ts'
import { rate, type Rating, ratingValues } from '../../../core/advisory/rating.ts'
import type { AssetLine } from '../../../core/advisory/valuation.ts'
import { diffDays, today, year } from '../../../core/dates.ts'
import { type Cents, round } from '../../../core/money.ts'
import type { State } from '../../../core/tax/est.ts'
import type { Db } from '../../db.ts'
import { type Client, corporations } from '../../module.ts'
import { type FiscalYear, fiscalYearAt, fiscalYears } from '../clients/index.ts'
import { suggestCrisis } from './crisisData.ts'
import { hgbStatement, position, ratios, type StatementNode } from '../reports/service.ts'

export interface BookYear {
  name: string
  end: string
  closed: boolean
  result: Cents
  incomeTaxes: Cents
  beforeTaxes: Cents
  /** Before interest and income taxes. */
  ebit: Cents
  depreciation: Cents
  interest: Cents
  revenue: Cents
}
const booked = (db: Db, fy: FiscalYear) => Boolean(db.value('SELECT 1 FROM postings WHERE clientId = ? AND fiscalYearId = ? AND phase <> \'open\' LIMIT 1', [fy.clientId, fy.id]))

function bookYear(db: Db, fy: FiscalYear, date: string): BookYear {
  const s = hgbStatement(db, fy.clientId, fy)
  const at = (id: string) => position(s, id)?.amount ?? 0
  const closed = fy.end <= date
  const [result, incomeTaxes, interest] = [at('guv.17'), at('guv.14'), at('guv.13')]
  return {
    name: closed ? year(fy.end).toString() : `${year(fy.end)}, laufend`, end: fy.end, closed, result, incomeTaxes, beforeTaxes: result + incomeTaxes, ebit: result + incomeTaxes + interest - at('guv.11'),
    depreciation: at('guv.7'), interest, revenue: at('guv.1'),
  }
}
/** The last three closed years (§ 201 Abs. 2 BewG); the running year only when there is no closed one. */
export function bookYears(db: Db, clientId: number, date: string): BookYear[] {
  const all = fiscalYears(db, clientId).filter((fy) => fy.start <= date && booked(db, fy))
  const closed = all.filter((fy) => fy.end <= date).slice(0, 3)
  return (closed.length ? closed : all.slice(0, 1)).map((fy) => bookYear(db, fy, date)).reverse()
}

/** Groups of the balance sheet as lines of the asset value; equity and deferred items without value stay out. */
function assetLines(db: Db, client: Client, date: string): { lines: AssetLine[]; debt: Cents; cash: Cents } {
  const fy = fiscalYearAt(db, client.id, date) ?? fiscalYears(db, client.id)[0]
  if (!fy) return { lines: [], debt: 0, cash: 0 }
  const s = hgbStatement(db, client.id, fy)
  const wanted: [id: string, side: AssetLine['side']][] = [
    ['aktiva.A.I', 'asset'], ['aktiva.A.II.1', 'asset'], ['aktiva.A.II.2', 'asset'], ['aktiva.A.II.3', 'asset'], ['aktiva.A.II.4', 'asset'], ['aktiva.A.III', 'asset'], ['aktiva.B.I', 'asset'], ['aktiva.B.II', 'asset'], ['aktiva.B.III', 'asset'], ['aktiva.B.IV', 'asset'], ['aktiva.C', 'asset'],
    ['passiva.B', 'debt'], ['passiva.C', 'debt'], ['passiva.D', 'debt'],
  ]
  const lines = wanted.map(([id, side]) => ({ label: position(s, id)?.label ?? '', side, book: position(s, id)?.amount ?? 0, market: null })).filter((l) => l.book !== 0)
  return { lines, debt: position(s, 'passiva.C.2')?.amount ?? 0, cash: position(s, 'aktiva.B.IV')?.amount ?? 0 }
}

/** First input of a new case, filled from master data and bookings. */
export function suggest<K extends CaseKind>(db: Db, client: Client, kind: K): CaseInputs[K] {
  const date = today()
  const years = client.legalForm === 'privat' ? [] : bookYears(db, client.id, date)
  const last = years.at(-1)
  const company = corporations.includes(client.legalForm)
  const make: { [P in CaseKind]: () => CaseInputs[P] } = {
    legalForm: () => ({
      ...defaultLegalForm, year: year(date) + 1, state: client.state as State, multiplier: client.tradeTaxRate ?? defaultLegalForm.multiplier, freelance: client.legalForm === 'freiberufler' || client.legalForm === 'partg',
      partners: ['gbr', 'ohg', 'kg', 'gmbh_co_kg', 'partg'].includes(client.legalForm) ? 2 : 1,
      // The books of a GmbH already carry the pay of the managing partner; the comparison starts before it.
      profit: last ? Math.max(0, round(last.beforeTaxes + (company ? defaultLegalForm.gmbh.salary : 0), -3)) : defaultLegalForm.profit,
    }),
    valuation: () => {
      const books = assetLines(db, client, date)
      const discount = { ...defaultDiscount(), debt: books.debt, cash: books.cash }
      const plan = (n: number) => ({ name: String(year(date) + n + 1), ebit: last?.ebit ?? 0, depreciation: last?.depreciation ?? 0, investment: last?.depreciation ?? 0, workingCapital: 0, interest: last?.interest ?? 0 })
      return {
        date, share: 100, simplified: { years: years.map((y) => ({ name: y.name, profit: y.result, adjustments: y.incomeTaxes ? { taxes: y.incomeTaxes } : {} })), outside: 0, holdings: 0, young: 0 },
        discount: { ...discount, years: last ? [0, 1, 2].map(plan) : [] },
        multiples: last ? [{ label: 'EBIT', basis: last.ebit, low: 4, high: 6, entity: true, source: 'Eigene Annahme' }] : [], assets: books.lines,
      }
    },
    gift: defaultGift, succession: defaultSuccession,
    wealth: () => ({ ...defaultWealth(), persons: [{ name: client.contact ?? client.name, birthDate: null }] }),
    loans: defaultLoans, lease: () => defaultLease(company ? 30 : 35), investment: () => defaultInvestment(company ? 30 : 35), crisis: () => suggestCrisis(db, client, client.legalForm === 'privat' ? [] : assetLines(db, client, date).lines),
  }
  return make[kind]()
}

export interface RatingReport extends Rating {
  year: string | null
  month: string | null
}
export function ratingOf(db: Db, client: Client): RatingReport {
  const fy = fiscalYears(db, client.id).find((x) => x.start <= today() && booked(db, x))
  if (!fy) return { ...rate({}), year: null, month: null }
  const report = ratios(db, client.id, fy)
  const share = (diffDays(fy.start, `${report.month}-28`) + 1) / (diffDays(fy.start, fy.end) + 1)
  return { ...rate(ratingValues(report.ratios, Math.min(1, share))), year: fy.start.slice(0, 4), month: report.month }
}

/** Accounts of the P&L that hint at one-off effects, to help with the adjustments. */
export function unusual(db: Db, clientId: number, date: string): { year: string; account: string; name: string; amount: Cents }[] {
  const words = /außerordentlich|periodenfremd|sonderabschreib|anlagenabg|buchgewinn|buchverlust|auflösung|erstattung.*steuer|steuernachzahl|firmenwert|versicherungsentschäd/i
  const accounts = (nodes: StatementNode[]): { account: string; name: string; amount: Cents }[] =>
    nodes.filter((n) => !n.davon && !n.sum).flatMap((n) => [...n.accounts.filter((a) => a.amount !== 0 && words.test(a.name)).map((a) => ({ account: a.nr, name: a.name, amount: n.sign * a.amount })), ...accounts(n.children)])
  return fiscalYears(db, clientId).filter((fy) => fy.start <= date).slice(0, 3).flatMap((fy) => accounts(hgbStatement(db, clientId, fy).guv).map((a) => ({ year: fy.start.slice(0, 4), ...a })))
}
