import { type Cents, sum } from '../money.ts'
import type { Positions } from './consolidation.ts'
import { type EquityFlows, isEquityFlow, type YearChange } from './groupEquity.ts'

export type { YearChange } from './groupEquity.ts'
export type AssetClass = 'intangible' | 'tangible' | 'financial'
/** What two closings alone do not tell; from the books of the companies and the consolidation. */
export interface FlowDetails {
  /** Depreciation less write-ups. */
  written: Record<AssetClass, Cents>
  /** Book values of what was sold. */
  disposed: Record<AssetClass, Cents>
  disposalGain: Cents
  loansTaken: Cents
  /** Change of loans that stand among the other liabilities, more debt is plus. */
  otherLoans: Cents
  /** Interest on provisions that nobody paid (§ 277 Abs. 5 HGB). */
  unwinding: { expense: Cents; income: Cents }
  /** Associated companies: change of their value without a payment, and what they paid the group. */
  associates: { change: Cents; received: Cents }
}

/** Rows of DRS 21, Anlage 1, Tabelle 6 (BAnz AT 08.04.2014 B2), with the changes of DRÄS 13 (BAnz AT 27.07.2023 B3) for grants. */
export const cashLines = [
  ['result', 'operating', 'Periodenergebnis einschließlich Anteile anderer Gesellschafter'],
  ['depreciation', 'operating', 'Abschreibungen abzüglich Zuschreibungen auf das Anlagevermögen'],
  ['provisions', 'operating', 'Zunahme, Abnahme der Rückstellungen'],
  ['nonCash', 'operating', 'Sonstige zahlungsunwirksame Aufwendungen und Erträge'],
  ['assets', 'operating', 'Zunahme, Abnahme der Vorräte, Forderungen und anderer Aktiva'],
  ['liabilities', 'operating', 'Zunahme, Abnahme der Verbindlichkeiten aus Lieferungen und Leistungen und anderer Passiva'],
  ['disposalGain', 'operating', 'Gewinn, Verlust aus dem Abgang von Anlagevermögen'],
  ['interest', 'operating', 'Zinsaufwendungen und Zinserträge'],
  ['participation', 'operating', 'Sonstige Beteiligungserträge'],
  ['taxExpense', 'operating', 'Ertragsteueraufwand, Ertragsteuerertrag'],
  ['exceptional', 'operating', 'Aufwendungen, Erträge von außergewöhnlicher Größe oder Bedeutung'],
  ['exceptionalPaid', 'operating', 'Zahlungen aus Vorgängen von außergewöhnlicher Größe oder Bedeutung'],
  ['taxPaid', 'operating', 'Ertragsteuerzahlungen'],
  ['disposalIntangible', 'investing', 'Einzahlungen aus Abgängen des immateriellen Anlagevermögens'],
  ['investIntangible', 'investing', 'Auszahlungen für das immaterielle Anlagevermögen'],
  ['disposalTangible', 'investing', 'Einzahlungen aus Abgängen des Sachanlagevermögens'],
  ['investTangible', 'investing', 'Auszahlungen für das Sachanlagevermögen'],
  ['disposalFinancial', 'investing', 'Einzahlungen aus Abgängen des Finanzanlagevermögens'],
  ['investFinancial', 'investing', 'Auszahlungen für das Finanzanlagevermögen'],
  ['scopeIn', 'investing', 'Einzahlungen aus Abgängen aus dem Konsolidierungskreis'],
  ['scopeOut', 'investing', 'Auszahlungen für Zugänge zum Konsolidierungskreis'],
  ['securities', 'investing', 'Finanzmittelanlagen der kurzfristigen Finanzdisposition'],
  ['grants', 'investing', 'Einzahlungen aus erhaltenen Investitionszuschüssen'],
  ['interestReceived', 'investing', 'Erhaltene Zinsen'],
  ['dividendsReceived', 'investing', 'Erhaltene Dividenden'],
  ['equityInParent', 'financing', 'Einzahlungen aus Eigenkapital von Gesellschaftern des Mutterunternehmens'],
  ['equityInMinority', 'financing', 'Einzahlungen aus Eigenkapital von anderen Gesellschaftern'],
  ['equityOutParent', 'financing', 'Auszahlungen aus Eigenkapital an Gesellschafter des Mutterunternehmens'],
  ['equityOutMinority', 'financing', 'Auszahlungen aus Eigenkapital an andere Gesellschafter'],
  ['loansTaken', 'financing', 'Einzahlungen aus der Aufnahme von Anleihen und Krediten'],
  ['loansRepaid', 'financing', 'Auszahlungen für die Tilgung von Anleihen und Krediten'],
  ['interestPaid', 'financing', 'Gezahlte Zinsen'],
  ['dividendsParent', 'financing', 'Gezahlte Dividenden an Gesellschafter des Mutterunternehmens'],
  ['dividendsMinority', 'financing', 'Gezahlte Dividenden an andere Gesellschafter'],
  ['currencyEffect', 'fund', 'Wechselkurs- und bewertungsbedingte Änderungen des Finanzmittelfonds'],
  ['scopeEffect', 'fund', 'Konsolidierungskreisbedingte Änderungen des Finanzmittelfonds'],
] as const
export type CashLine = (typeof cashLines)[number][0]
export type CashSection = (typeof cashLines)[number][1]
export const cashSections = { operating: 'Cashflow aus der laufenden Geschäftstätigkeit', investing: 'Cashflow aus der Investitionstätigkeit', financing: 'Cashflow aus der Finanzierungstätigkeit' } as const
export interface GroupCashRow {
  id: CashLine | keyof typeof cashSections | 'change' | 'opening' | 'closing'
  section: CashSection
  label: string
  amount: Cents
  sum?: boolean
}
export interface CashMove {
  from: CashLine
  to: CashLine
  amount: Cents
}

const within = (id: string, ...parents: string[]) => parents.some((p) => id === p || id.startsWith(`${p}.`))
const isTax = (id: string) => within(id, 'guv.14', 'passiva.B.2', 'aktiva.D', 'passiva.E')
const classes = { intangible: ['aktiva.A.I', 'disposalIntangible', 'investIntangible'], tangible: ['aktiva.A.II', 'disposalTangible', 'investTangible'], financial: ['aktiva.A.III', 'disposalFinancial', 'investFinancial'] } as const

/** Group cash flow statement, indirect method, from two consolidated closings. Every position lands in one row, so the rows always add up to the change of the fund. */
export function groupCashflow(c: YearChange, equity: EquityFlows, d: FlowDetails, moves: CashMove[]): GroupCashRow[] {
  const flow = new Map<string, Cents>()
  const take = (p: Positions, factor: 1 | -1) => {
    for (const [id, amount] of Object.entries(p)) flow.set(id, (flow.get(id) ?? 0) + factor * amount)
  }
  take(c.after, -1)
  // Last year's result has become equity.
  take(Object.fromEntries(Object.entries(c.before).filter(([id]) => !id.startsWith('guv.'))), 1)
  take({ 'passiva.A.IV': sum(Object.entries(c.before).filter(([id]) => id.startsWith('guv.')).map(([, v]) => v)) }, 1)
  take(c.scope, 1)
  take(c.shares, 1)
  take(c.currency, 1)
  const of = (test: (id: string) => boolean) => sum([...flow].filter(([id]) => id !== 'fund' && test(id)).map(([, v]) => v))

  const rows = new Map<CashLine, Cents>(cashLines.map(([id]) => [id, 0]))
  const add = (id: CashLine, amount: Cents) => rows.set(id, rows.get(id)! + amount)
  add('result', of((id) => id.startsWith('guv.') && id !== 'guv.nb'))
  for (const [name, [position, disposal, invest]] of Object.entries(classes) as [AssetClass, (typeof classes)[AssetClass]][]) {
    add('depreciation', d.written[name])
    add(disposal, d.disposed[name])
    add(invest, of((id) => within(id, position)) - d.written[name] - d.disposed[name])
  }
  const sold = (Object.keys(classes) as AssetClass[]).sort((a, b) => d.disposed[b] - d.disposed[a])[0]!
  add('disposalGain', -d.disposalGain - c.gain)
  add(classes[d.disposed[sold] ? sold : 'tangible'][1], d.disposalGain)

  const unwound = d.unwinding.income - d.unwinding.expense
  add('provisions', of((id) => within(id, 'passiva.B') && !isTax(id)) + unwound)
  const interestPaid = of((id) => within(id, 'guv.13'))
  const interestReceived = of((id) => within(id, 'guv.10', 'guv.11'))
  add('interest', -interestPaid - interestReceived)
  add('interestPaid', interestPaid + d.unwinding.expense)
  add('interestReceived', interestReceived - d.unwinding.income)
  const dividends = of((id) => within(id, 'guv.9', 'guv.9a'))
  add('participation', -dividends)
  add('dividendsReceived', dividends + d.associates.received)
  add('investFinancial', d.associates.change)
  add('nonCash', -d.associates.change - d.associates.received)
  add('taxExpense', -of((id) => within(id, 'guv.14')))
  add('taxPaid', of(isTax))

  // Write-downs of current securities are in the same row of the income statement as those of long-term ones.
  const writtenSecurities = Math.min(Math.max(0, -of((id) => within(id, 'guv.12')) - d.written.financial), Math.max(0, of((id) => within(id, 'aktiva.B.III'))))
  add('nonCash', writtenSecurities)
  add('securities', of((id) => within(id, 'aktiva.B.III')) - writtenSecurities)
  const grants = of((id) => within(id, 'passiva.SP'))
  add(grants > 0 ? 'grants' : 'nonCash', grants)
  add('nonCash', of((id) => id === 'passiva.UB'))

  const owners = of((id) => isEquityFlow(id) || within(id, 'passiva.ST', 'passiva.AP', 'aktiva.B.II.einlagen', 'aktiva.F', 'aktiva.G'))
  for (const [id, amount] of Object.entries(equity) as [keyof EquityFlows, Cents][]) add(id, amount)
  const fromOthers = c.shares.fund ?? 0
  add(fromOthers > 0 ? 'equityInMinority' : 'equityOutMinority', fromOthers)
  const outsideStatement = of((id) => within(id, 'passiva.ST', 'passiva.AP', 'aktiva.B.II.einlagen'))
  add(outsideStatement > 0 ? 'equityInParent' : 'equityOutParent', outsideStatement)
  add('nonCash', owners - outsideStatement - sum(Object.values(equity)))

  const loans = of((id) => within(id, 'passiva.C.1', 'passiva.C.2')) + d.otherLoans
  const taken = Math.max(d.loansTaken, loans, 0)
  add('loansTaken', taken)
  add('loansRepaid', loans - taken)
  add('liabilities', of((id) => within(id, 'passiva.C', 'passiva.D') && !within(id, 'passiva.C.1', 'passiva.C.2')) - d.otherLoans)
  add('assets', of((id) => within(id, 'aktiva.B.I', 'aktiva.B.II', 'aktiva.C', 'aktiva.E') && id !== 'aktiva.B.II.einlagen'))
  add('scopeIn', c.sold)
  add('scopeOut', (c.scope.fund ?? 0) - c.sold - c.joined)
  add('scopeEffect', c.joined)
  add('currencyEffect', c.currency.fund ?? 0)
  for (const m of moves) (add(m.from, -m.amount), add(m.to, m.amount))

  const result: GroupCashRow[] = []
  const amountOf = (section: CashSection) => sum(cashLines.filter(([, s]) => s === section).map(([id]) => rows.get(id)!))
  const lines = (section: CashSection) => cashLines.filter(([, s]) => s === section).map(([id, , label]): GroupCashRow => ({ id, section, label, amount: rows.get(id)! || 0 }))
  for (const [section, label] of Object.entries(cashSections) as [keyof typeof cashSections, string][]) result.push(...lines(section), { id: section, section, label, amount: amountOf(section), sum: true })
  const opening = c.before.fund ?? 0
  const paid = amountOf('operating') + amountOf('investing') + amountOf('financing')
  result.push(
    { id: 'change', section: 'fund', label: 'Zahlungswirksame Veränderungen des Finanzmittelfonds', amount: paid, sum: true }, ...lines('fund'),
    { id: 'opening', section: 'fund', label: 'Finanzmittelfonds am Anfang der Periode', amount: opening },
    { id: 'closing', section: 'fund', label: 'Finanzmittelfonds am Ende der Periode', amount: opening + paid + amountOf('fund'), sum: true },
  )
  return result
}
