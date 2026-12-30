import { type Cents, sum } from '../money.ts'
import type { Positions } from './consolidation.ts'

/** Two closings of a group and what of the difference is no event of the year. The bank less overdrafts stands under "fund"; every list adds up to zero. */
export interface YearChange {
  before: Positions
  after: Positions
  /** What came and went with subsidiaries; the fund is their bank with the price. Adds up to `gain`. */
  scope: Positions
  /** Results of the sales in it (DRS 23). */
  gain: Cents
  /** Parts of the fund in `scope`: from sales, and what moved without a price (DRS 21 Tz. 36). */
  sold: Cents
  joined: Cents
  /** Shares bought from and sold to others as a matter among owners: no result, no change of the group's circle. */
  shares: Positions
  /** Effect of other exchange rates. */
  currency: Positions
  /** What rounding may leave, because parts of a company and other currencies are rounded row by row. */
  rounding: Cents
  /** Parts of "passiva.A.NB": what stands at the ends, and what `scope` and `shares` moved. `left` is the result of the year that went with companies. */
  minority: Record<'before' | 'after', { result: Cents; currency: Cents }> & { left: Cents; scopeCurrency: Cents; sharesCurrency: Cents }
}

/** Statement of changes in group equity (DRS 22), columns cut down to what the balance sheet shows. Read in the draft E-DRS 31, Anlage 1 and 2, because the DRSC does not offer the adopted text for download. */
export const equityColumns = [
  { id: 'capital', label: 'Gezeichnetes Kapital', side: 'parent', positions: ['passiva.A.I'] },
  { id: 'partners', label: 'Kapitalanteile', side: 'parent', positions: ['passiva.A.KA', 'passiva.A.EK'] },
  { id: 'premium', label: 'Kapitalrücklage', side: 'parent', positions: ['passiva.A.II'] },
  { id: 'reserves', label: 'Gewinnrücklagen', side: 'parent', positions: ['passiva.A.III', 'passiva.A.RL'] },
  { id: 'currency', label: 'Währungsumrechnung', side: 'parent', positions: ['passiva.A.WU'] },
  { id: 'retained', label: 'Gewinnvortrag, Verlustvortrag', side: 'parent', positions: ['passiva.A.IV', 'passiva.A.BG'] },
  { id: 'result', label: 'Konzernergebnis', side: 'parent', positions: [] },
  { id: 'minority', label: 'Anteile vor Währung und Ergebnis', side: 'minority', positions: ['passiva.A.NB'] },
  { id: 'minorityCurrency', label: 'Währungsumrechnung', side: 'minority', positions: [] },
  { id: 'minorityResult', label: 'Ergebnis', side: 'minority', positions: [] },
] as const
export type EquityColumn = (typeof equityColumns)[number]['id']
export const equityRows = {
  opening: 'Stand am Anfang', carry: 'Vortrag des Vorjahresergebnisses', capital: 'Kapitalerhöhung, Kapitalherabsetzung', transfer: 'Einstellung in Rücklagen, Entnahme', dividends: 'Ausschüttung',
  currency: 'Währungsumrechnung', other: 'Sonstige Veränderungen', scope: 'Änderungen des Konsolidierungskreises', result: 'Konzernjahresergebnis', closing: 'Stand am Ende',
} as const
export type EquityRow = keyof typeof equityRows
/** Rows a person may move amounts between. */
export const openRows = ['capital', 'transfer', 'dividends', 'other'] as const
export interface EquityMove {
  column: EquityColumn
  from: (typeof openRows)[number]
  to: (typeof openRows)[number]
  amount: Cents
}
/** Money that went to or came from the owners. */
export type EquityFlows = Record<'equityInParent' | 'equityOutParent' | 'equityInMinority' | 'equityOutMinority' | 'dividendsParent' | 'dividendsMinority', Cents>
export interface EquityStatement {
  rows: { id: EquityRow; label: string; values: Record<string, Cents> }[]
  flows: EquityFlows
  /** What "Sonstige Veränderungen" shows without anybody having said why. */
  unexplained: Record<EquityColumn, Cents>
}

const within = (id: string, parents: readonly string[]) => parents.some((p) => id === p || id.startsWith(`${p}.`))
export const isEquityFlow = (id: string): boolean => id.startsWith('passiva.A.') || id === 'guv.nb'
const share = (p: Positions, parents: readonly string[]) => -sum(Object.entries(p).filter(([id]) => within(id, parents)).map(([, v]) => v)) || 0
const results = (p: Positions) => -sum(Object.entries(p).filter(([id]) => id.startsWith('guv.')).map(([, v]) => v)) || 0

/** Statement of changes in group equity after DRS 22. What the books do not explain stays in "Sonstige Veränderungen". */
export function equityStatement(c: YearChange, moves: EquityMove[]): EquityStatement {
  const cells = new Map<EquityRow, Record<string, Cents>>((Object.keys(equityRows) as EquityRow[]).map((id) => [id, Object.fromEntries(equityColumns.map((x) => [x.id, 0]))]))
  const put = (row: EquityRow, column: EquityColumn, amount: Cents) => {
    const values = cells.get(row)!
    values[column] = values[column]! + amount || 0
  }
  const standing = (p: Positions, m: { result: Cents; currency: Cents }, column: (typeof equityColumns)[number]) =>
    column.id === 'result' ? results(p) : column.id === 'minority' ? share(p, column.positions) - m.result - m.currency : column.id === 'minorityCurrency' ? m.currency : column.id === 'minorityResult' ? m.result : share(p, column.positions)

  const minorityCurrency = c.minority.after.currency - c.minority.before.currency - c.minority.scopeCurrency - c.minority.sharesCurrency
  const rest = {} as Record<EquityColumn, Cents>
  const known = {} as Record<EquityColumn, Cents>
  for (const column of equityColumns) {
    const { id } = column
    const opening = standing(c.before, c.minority.before, column)
    const closing = standing(c.after, c.minority.after, column)
    const { left, scopeCurrency, sharesCurrency } = c.minority
    const moved = (p: Positions, currency: Cents) => (id === 'minorityCurrency' ? currency : share(p, column.positions) - (id === 'minority' ? currency : 0))
    const scope = moved(c.scope, scopeCurrency) + (id === 'minority' ? left : id === 'minorityResult' ? -left : 0)
    const shares = (known[id] = moved(c.shares, sharesCurrency))
    const currency = id === 'minorityCurrency' ? minorityCurrency : share(c.currency, column.positions) - (id === 'currency' ? minorityCurrency : 0)
    const carry = id === 'result' ? -opening : id === 'retained' ? results(c.before) : id === 'minorityResult' ? -opening : id === 'minority' ? c.minority.before.result : 0
    const result = id === 'result' ? closing : id === 'minorityResult' ? closing + left : 0
    put('opening', id, opening)
    put('carry', id, carry)
    put('currency', id, currency)
    put('scope', id, scope)
    put('other', id, shares)
    put('result', id, result)
    put('closing', id, closing)
    rest[id] = closing - opening - carry - currency - scope - shares - result
  }
  for (const id of ['capital', 'partners', 'premium'] as const) put('capital', id, rest[id])
  put('transfer', 'reserves', rest.reserves)
  put('transfer', 'retained', -rest.reserves)
  const left = rest.retained + rest.reserves
  const paid = (amount: Cents) => amount < -c.rounding
  put(paid(left) ? 'dividends' : 'other', 'retained', left)
  put(paid(rest.minority) ? 'dividends' : rest.minority > c.rounding ? 'capital' : 'other', 'minority', rest.minority)
  put('other', 'currency', rest.currency)
  for (const id of ['retained', 'minority', 'currency'] as const) if (Math.abs(cells.get('other')![id]! - known[id]) <= c.rounding) known[id] = cells.get('other')![id]!
  for (const m of moves) (put(m.from, m.column, -m.amount), put(m.to, m.column, m.amount))

  const sides = (values: Record<string, Cents>, side: 'parent' | 'minority') => sum(equityColumns.filter((x) => x.side === side).map((x) => values[x.id]!))
  const rows = [...cells].map(([id, values]) => {
    const [parent, minorities] = [sides(values, 'parent'), sides(values, 'minority')]
    return { id, label: equityRows[id], values: { ...values, parent, minorities, group: parent + minorities } }
  })
  const of = (row: EquityRow, side: 'parent' | 'minorities') => rows.find((r) => r.id === row)!.values[side]!
  return {
    rows, unexplained: Object.fromEntries(equityColumns.map(({ id }) => [id, cells.get('other')![id]! - known[id]])) as Record<EquityColumn, Cents>,
    flows: {
      equityInParent: Math.max(0, of('capital', 'parent')), equityOutParent: Math.min(0, of('capital', 'parent')), equityInMinority: Math.max(0, of('capital', 'minorities')), equityOutMinority: Math.min(0, of('capital', 'minorities')),
      dividendsParent: of('dividends', 'parent'), dividendsMinority: of('dividends', 'minorities'),
    },
  }
}
