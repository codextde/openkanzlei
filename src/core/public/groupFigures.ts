import type { Positions } from '../costing/consolidation.ts'
import type { Cents } from '../money.ts'

/** What the reports on the bodies of a town show of a balance sheet and an income statement. */
export const figureFields = {
  fixed: ['a', 'Anlagevermögen'], current: ['a', 'Umlaufvermögen'], prepaid: ['a', 'Rechnungsabgrenzung und Sonstiges'],
  equity: ['p', 'Eigenkapital'], special: ['p', 'Sonderposten'], provisions: ['p', 'Rückstellungen'], debts: ['p', 'Verbindlichkeiten'], deferred: ['p', 'Rechnungsabgrenzung und Sonstiges'],
  sales: ['in', 'Umsatzerlöse'], otherIncome: ['in', 'Sonstige Erträge'], financialIncome: ['in', 'Finanzerträge'],
  materials: ['out', 'Materialaufwand'], staffCosts: ['out', 'Personalaufwand'], depreciation: ['out', 'Abschreibungen'], otherCosts: ['out', 'Sonstige Aufwendungen'], interest: ['out', 'Zinsen und ähnliche Aufwendungen'], taxes: ['out', 'Steuern'],
} as const
/** Part of the debts; not in the sums. */
export const debtFields = { loans: 'davon Kredite und Anleihen', long: 'davon mit Restlaufzeit über fünf Jahre' } as const
export type FigureField = keyof typeof figureFields | keyof typeof debtFields
export type BaseFigures = Record<FigureField, Cents>
export interface Figures extends BaseFigures {
  assets: Cents
  income: Cents
  expenses: Cents
  result: Cents
}
export const figureKeys = Object.keys({ ...figureFields, ...debtFields }) as FigureField[]
const kinds = Object.entries(figureFields) as [keyof typeof figureFields, readonly ['a' | 'p' | 'in' | 'out', string]][]
export const sideOf = (f: BaseFigures, side: 'a' | 'p' | 'in' | 'out'): Cents => kinds.reduce((n, [key, [kind]]) => n + (kind === side ? f[key] : 0), 0)
export function complete(f: BaseFigures): Figures {
  const [income, expenses] = [sideOf(f, 'in'), sideOf(f, 'out')]
  return { ...f, assets: sideOf(f, 'a'), income, expenses, result: income - expenses }
}

const incomeRows: Record<number, FigureField> = { 1: 'sales', 2: 'otherIncome', 3: 'otherIncome', 4: 'otherIncome', 5: 'materials', 6: 'staffCosts', 7: 'depreciation', 9: 'financialIncome', 10: 'financialIncome', 11: 'financialIncome', 12: 'interest', 13: 'interest', 14: 'taxes', 16: 'taxes' }
const place = (id: string): FigureField => {
  const nr = /^guv\.(\d+)/.exec(id)?.[1]
  if (nr) return id.startsWith('guv.16a') ? 'otherIncome' : (incomeRows[Number(nr)] ?? 'otherCosts')
  const [side, letter] = id.split('.')
  if (side === 'aktiva') return letter === 'A' ? 'fixed' : letter === 'B' ? 'current' : 'prepaid'
  return letter === 'A' ? 'equity' : letter === 'SP' ? 'special' : letter === 'B' ? 'provisions' : letter === 'C' ? 'debts' : 'deferred'
}
const credit = new Set<FigureField>(['equity', 'special', 'provisions', 'debts', 'deferred', 'sales', 'otherIncome', 'financialIncome'])
/** Figures of a set of positions, debit minus credit; the result of the year counts to the equity. */
export function figuresFrom(positions: Positions, long = 0): Figures {
  const f = Object.fromEntries(figureKeys.map((key) => [key, 0])) as BaseFigures
  for (const [id, amount] of Object.entries(positions)) {
    if (id === 'guv.nb') continue
    const key = place(id)
    f[key] += credit.has(key) ? -amount : amount
    if (id.startsWith('guv.')) f.equity -= amount
    if (/^passiva\.C\.[12](\.|$)/.test(id)) f.loans -= amount
  }
  for (const key of figureKeys) f[key] ||= 0
  return complete({ ...f, long })
}

/** Ratios of the report on holdings, in percent. */
export function ratios(f: Figures): { label: string; value: number | null; how: string }[] {
  const share = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null)
  return [
    { label: 'Eigenkapitalquote', value: share(f.equity, f.assets), how: 'Eigenkapital zu Bilanzsumme' },
    { label: 'Eigenkapitalrentabilität', value: share(f.result, f.equity), how: 'Jahresergebnis zu Eigenkapital' },
    { label: 'Anlagendeckungsgrad 2', value: share(f.equity + f.long, f.fixed), how: 'Eigenkapital und Verbindlichkeiten über fünf Jahre zu Anlagevermögen' },
    { label: 'Verschuldungsgrad', value: share(f.debts + f.provisions, f.equity), how: 'Verbindlichkeiten und Rückstellungen zu Eigenkapital' },
    { label: 'Umsatzrentabilität', value: share(f.result, f.sales), how: 'Jahresergebnis zu Umsatzerlösen' },
  ]
}
