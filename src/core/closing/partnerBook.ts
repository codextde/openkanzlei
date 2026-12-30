import { type FiscalCalendar } from '../assets/years.ts'
import { type Method, schedule, type YearRow } from '../assets/depreciation.ts'
import type { IsoDate } from '../dates.ts'
import { type Cents, sum } from '../money.ts'

/** special: what a partner owns, owes, earns and pays himself for the partnership. supplement: what his share cost more or less than the books show (§ 15 Abs. 1 Satz 1 Nr. 2 EStG). */
export type BookKind = 'special' | 'supplement'
export const bookNames: Record<BookKind, string> = { special: 'Sonderbilanz', supplement: 'Ergänzungsbilanz' }

export interface BookAccount {
  nr: string
  name: string
  side: 'asset' | 'debt' | 'capital' | 'income' | 'cost'
  /** Position in the balance sheet or P&L, for the E-Bilanz. */
  hgb: string
  /** Capital accounts that count one way. */
  flow?: 'deposit' | 'withdrawal'
  /** Kind of special income the Feststellung asks for on its own. */
  income?: 'pay' | 'rent' | 'interest'
  /** Interest on debts, for § 4 Abs. 4a EStG. */
  interest?: boolean
  /** VAT is income and cost only with cash accounting; a balance sheet shows it as a claim or a debt. */
  cash?: boolean
}
const account = (nr: string, side: BookAccount['side'], name: string, hgb: string, more: Partial<BookAccount> = {}): BookAccount => ({ nr, name, side, hgb, ...more })

export const capitalNr = '2000'
const capital = [
  account(capitalNr, 'capital', 'Kapital', 'passiva.A.I'), account('2100', 'capital', 'Einlagen', 'passiva.A.I', { flow: 'deposit' }), account('2200', 'capital', 'Entnahmen', 'passiva.A.I', { flow: 'withdrawal' }),
]
/** The small set of accounts of each book. */
export const bookAccounts: Record<BookKind, BookAccount[]> = {
  special: [
    account('0100', 'asset', 'Grund und Boden', 'aktiva.A.II.1'), account('0200', 'asset', 'Gebäude', 'aktiva.A.II.1'), account('0300', 'asset', 'Fahrzeuge und andere bewegliche Güter', 'aktiva.A.II.3'),
    account('0400', 'asset', 'Beteiligungen, z. B. an der Komplementär-GmbH', 'aktiva.A.III.3'), account('0500', 'asset', 'Darlehen an die Gesellschaft', 'aktiva.B.II.4'), account('0600', 'asset', 'Andere Forderungen und Guthaben', 'aktiva.B.II.4'),
    ...capital,
    account('3000', 'debt', 'Rückstellungen', 'passiva.B.3'), account('3100', 'debt', 'Darlehen', 'passiva.C.2'), account('3200', 'debt', 'Andere Schulden', 'passiva.C.8'),
    account('4000', 'income', 'Tätigkeitsvergütung', 'guv.4', { income: 'pay' }), account('4100', 'income', 'Miete und Pacht', 'guv.4', { income: 'rent' }), account('4200', 'income', 'Zinsen von der Gesellschaft', 'guv.4', { income: 'interest' }), account('4300', 'income', 'Andere Sonderbetriebseinnahmen', 'guv.4'),
    account('4700', 'income', 'Private Kfz-Nutzung', 'guv.4'), account('4800', 'income', 'Vereinnahmte Umsatzsteuer', 'guv.4', { cash: true }), account('4810', 'income', 'Vom Finanzamt erstattete Umsatzsteuer', 'guv.4', { cash: true }),
    account('5000', 'cost', 'Abschreibungen', 'guv.7'), account('5100', 'cost', 'Schuldzinsen', 'guv.13', { interest: true }), account('5200', 'cost', 'Kosten des Grundstücks', 'guv.8'), account('5300', 'cost', 'Fahrt- und Reisekosten', 'guv.8'), account('5400', 'cost', 'Versicherungen und Beiträge', 'guv.8'), account('5500', 'cost', 'Andere Sonderbetriebsausgaben', 'guv.8'),
    account('5600', 'cost', 'Wege zum Betrieb, nicht abziehbar', 'guv.8'), account('5800', 'cost', 'Gezahlte Vorsteuer', 'guv.8', { cash: true }), account('5810', 'cost', 'An das Finanzamt gezahlte Umsatzsteuer', 'guv.8', { cash: true }),
  ],
  supplement: [
    account('0100', 'asset', 'Firmenwert', 'aktiva.A.I.3'), account('0200', 'asset', 'Grund und Boden', 'aktiva.A.II.1'), account('0300', 'asset', 'Gebäude', 'aktiva.A.II.1'), account('0400', 'asset', 'Andere Anlagen', 'aktiva.A.II.3'), account('0500', 'asset', 'Vorräte', 'aktiva.B.I.3'), account('0600', 'asset', 'Andere Wirtschaftsgüter', 'aktiva.B.II.4'),
    ...capital,
    account('3000', 'debt', 'Rückstellungen und Schulden', 'passiva.C.8'),
    account('4000', 'income', 'Auflösung von Minderwerten', 'guv.4'), account('5000', 'cost', 'Mehrabschreibung', 'guv.7'), account('5500', 'cost', 'Abgang und andere Minderung von Mehrwerten', 'guv.8'),
  ],
}
/** Accounts and usual entries by the way the profit is figured. */
export const accountsFor = (kind: BookKind, cash: boolean): BookAccount[] => bookAccounts[kind].filter((a) => cash || !a.cash)
export const templatesFor = (kind: BookKind, cash: boolean) => bookTemplates[kind].filter((t) => [t.debit, t.credit].every((nr) => accountsFor(kind, cash).some((a) => a.nr === nr)))
export const bookAccount = (kind: BookKind, nr: string): BookAccount | undefined => bookAccounts[kind].find((a) => a.nr === nr)

/** What usually happens, with its accounts. Money goes to or comes from the private purse, so capital is the other side. */
export const bookTemplates: Record<BookKind, { label: string; debit: string; credit: string; opening?: boolean }[]> = {
  special: [
    { label: 'Tätigkeitsvergütung erhalten', debit: '2200', credit: '4000' }, { label: 'Miete oder Pacht erhalten', debit: '2200', credit: '4100' }, { label: 'Zinsen von der Gesellschaft erhalten', debit: '2200', credit: '4200' }, { label: 'Andere Einnahme', debit: '2200', credit: '4300' },
    { label: 'Schuldzinsen bezahlt', debit: '5100', credit: '2100' }, { label: 'Kosten des Grundstücks bezahlt', debit: '5200', credit: '2100' }, { label: 'Fahrt- oder Reisekosten', debit: '5300', credit: '2100' }, { label: 'Versicherung oder Beitrag bezahlt', debit: '5400', credit: '2100' }, { label: 'Andere Ausgabe', debit: '5500', credit: '2100' },
    { label: 'Umsatzsteuer vereinnahmt', debit: '2200', credit: '4800' }, { label: 'Vorsteuer bezahlt', debit: '5800', credit: '2100' }, { label: 'Umsatzsteuer an das Finanzamt bezahlt', debit: '5810', credit: '2100' }, { label: 'Umsatzsteuer vom Finanzamt erstattet', debit: '2200', credit: '4810' },
    { label: 'Darlehen aufgenommen', debit: '2200', credit: '3100' }, { label: 'Darlehen getilgt', debit: '3100', credit: '2100' }, { label: 'Der Gesellschaft Geld geliehen', debit: '0500', credit: '2100' }, { label: 'Geliehenes Geld zurückbekommen', debit: '2200', credit: '0500' },
    { label: 'Anfangsbestand Darlehen', debit: '2000', credit: '3100', opening: true }, { label: 'Anfangsbestand Forderung oder Beteiligung', debit: '0600', credit: '2000', opening: true },
  ],
  supplement: [{ label: 'Mehrwert geht ab, z. B. Verkauf', debit: '5500', credit: '0600' }, { label: 'Minderwert löst sich auf', debit: '0600', credit: '4000' }, { label: 'Anfangsbestand Mehrwert', debit: '0600', credit: '2000', opening: true }],
}

export interface BookEntry {
  debit: string
  credit: string
  amount: Cents
  /** Taken over from the time before the program. */
  opening: boolean
}
export interface BookRow extends BookAccount {
  /** Assets and costs debit minus credit, the others credit minus debit. */
  start: Cents
  moved: Cents
  end: Cents
}
export interface PartnerBook {
  rows: BookRow[]
  income: Cents
  costs: Cents
  result: Cents
  capital: { opening: Cents; deposits: Cents; withdrawals: Cents; result: Cents; closing: Cents }
  /** Balance sheet total, assets less debts equals the capital. */
  assets: Cents
  debts: Cents
}

/** One year of a partner's book: what was there at the end of the year before, and the entries. */
export function partnerBook(kind: BookKind, before: Pick<PartnerBook, 'rows' | 'capital'> | null, entries: BookEntry[]): PartnerBook {
  const moved = (nr: string, opening: boolean) => sum(entries.filter((e) => e.opening === opening).map((e) => (e.debit === nr ? e.amount : 0) - (e.credit === nr ? e.amount : 0)))
  const rows = bookAccounts[kind].map((a): BookRow => {
    const sign = a.side === 'asset' || a.side === 'cost' ? 1 : -1
    const kept = a.side === 'asset' || a.side === 'debt' ? (before?.rows.find((r) => r.nr === a.nr)?.end ?? 0) : a.nr === capitalNr ? (before?.capital.closing ?? 0) : 0
    const start = kept + sign * moved(a.nr, true) || 0
    const own = sign * moved(a.nr, false) || 0
    return { ...a, start, moved: own, end: start + own }
  })
  const of = (test: (r: BookRow) => boolean, field: 'start' | 'moved' | 'end' = 'end') => sum(rows.filter(test).map((r) => r[field]))
  const [income, costs] = [of((r) => r.side === 'income'), of((r) => r.side === 'cost')]
  const opening = of((r) => r.side === 'capital', 'start')
  const deposits = of((r) => r.flow === 'deposit', 'moved')
  const withdrawals = -of((r) => r.flow === 'withdrawal', 'moved') || 0
  const result = income - costs
  return {
    rows, income, costs, result, assets: of((r) => r.side === 'asset'), debts: of((r) => r.side === 'debt'),
    capital: { opening, deposits, withdrawals, result, closing: opening + deposits - withdrawals + of((r) => r.nr === capitalNr, 'moved') + result },
  }
}

/** An asset or added value with its yearly depreciation. A lower value (Minderwert) has a negative cost. */
export interface BookAsset {
  acquired: IsoDate
  cost: Cents
  /** Months of useful life, a fixed rate per year in basis points (§ 7 Abs. 4 EStG), or neither. */
  months: number | null
  rate: number | null
  /** Book value at the start of the first year kept here, when it is older. */
  takeover: { date: IsoDate; value: Cents } | null
  left: IsoDate | null
}
/** Plan by fiscal year, by the same rules as the assets of the business. */
export function assetPlan(a: BookAsset, calendar: FiscalCalendar, until: number): YearRow[] {
  const sign = a.cost < 0 ? -1 : 1
  const method: Method = a.months ? { kind: 'linear', months: a.months } : a.rate ? { kind: 'building', rate: a.rate } : { kind: 'none' }
  const { years } = schedule(
    {
      acquired: a.acquired, cost: Math.abs(a.cost), ...(a.rate ? { type: 'building' as const } : {}), ...(a.left ? { disposal: { date: a.left, kind: 'withdrawal' as const } } : {}),
      books: { tax: { method, ...(a.takeover ? { takeover: { date: a.takeover.date, value: Math.abs(a.takeover.value) } } : {}) } },
    }, 'tax', { calendar, until })
  return sign > 0 ? years : years.map((y) => ({ ...y, opening: 0 - y.opening, additions: 0 - y.additions, depreciation: 0 - y.depreciation, disposed: 0 - y.disposed, closing: 0 - y.closing }))
}
