import { type Cents, sum } from '../../../core/money.ts'
import type { Client } from '../../module.ts'
import type { Figures } from './figures.ts'
import type { IncomeKind } from './forms/fest.ts'
import type { Entry, Reader, Values } from './forms/types.ts'
import { type Cells, shown, type SheetValues } from './officialLines.ts'
import type { PartnerShare } from './partners.ts'

/** Special income and costs of one partner for a kind of income. */
const specialOf = (r: Reader, partner: string, kind: IncomeKind, main: IncomeKind): Cents =>
  sum(r.list('special').filter((e) => e.text('partner') === partner && (e.text('of') || main) === kind).map((e) => (e.text('kind') === 'costs' ? -e.money('amount') : e.money('amount'))))
const add = (into: Record<string, Cents>, more: Record<string, Cents>) => { for (const [id, amount] of Object.entries(more)) into[id] = (into[id] ?? 0) + amount }

function sharesOf(r: Reader, p: PartnerShare, main: IncomeKind): Record<string, Cents> {
  const out: Record<string, Cents> = {
    [`${main}.current`]: p.share, [`${main}.advance`]: p.advance, [`${main}.supplement`]: p.supplement, [`${main}.special`]: p.special - p.costs,
    'trade.base': p.tradeTaxBase, 'trade.paid': p.tradeTaxPaid, 'credits.donations': p.donations, 'credits.capitalTax': p.capitalTax, 'credits.soli': p.soli,
  }
  for (const { kind, amount } of p.incomes) {
    if (kind === main) continue
    const own = specialOf(r, p.id, kind, main)
    add(out, { [`${kind}.special`]: own, ...(kind === 'capital' ? {} : { [`${kind}.current`]: amount - own }) })
  }
  const { taxed = 0, stocks = 0, untaxed = 0, tax = 0, soli = 0 } = p.capital ?? {}
  add(out, { 'capital.taxed': taxed, 'capital.stocks': stocks, 'capital.untaxed': untaxed, 'capital.tax': tax, 'capital.soli': soli })
  return out
}

/** Accounts of a limited partner: always to be named, zero included. */
function limitedCells(r: Reader, p: PartnerShare, main: IncomeKind): Cells {
  const entry = p.limited && r.list('limited').find((e) => e.text('partner') === p.id)
  if (!p.limited || !entry) return {}
  const { restricted, offset, forward } = p.limited
  return {
    [`${main}.withdrawals`]: shown(entry.money('withdrawals')), [`${main}.deposits`]: shown(entry.money('deposits')),
    [`${main}.limited`]: [`Neu im Jahr ${shown(restricted)}`, `Mit Gewinnen verrechnet ${shown(offset)}`, `Bestand am Jahresende ${shown(forward)}`],
  }
}

export function festValues(owner: Client, { reader: r, outcome }: Figures): SheetValues {
  const partners = outcome?.partners ?? []
  const main = (r.one('result').text('kind') || 'trade') as IncomeKind
  const all: Record<string, Cents> = {}
  const parts = partners.map((p) => {
    const shares = sharesOf(r, p, main)
    add(all, shares)
    return { title: p.name, values: { ...shares, ...limitedCells(r, p, main) } }
  })
  return {
    main,
    notes: partners.length ? ['Der Gewinn der Gesellschaft ist die Summe aus den laufenden Einkünften und den Vorabgewinnen.'] : [],
    values: { ...all, 'main.name': [owner.name, owner.street, [owner.zip, owner.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') },
    parts,
    each: {
      partner: r.list('partner').map((e) => ({
        title: e.name || 'Beteiligte Person',
        values: { 'fb.number': e.has('number') ? String(e.number('number')) : null, 'fb.name': e.name, 'fb.taxNumber': e.text('taxNumber'), 'fb.taxId': e.text('taxId'), 'fb.share': e.has('numerator') ? `${e.number('numerator')}/${e.number('denominator')}` : null },
      })),
    },
  }
}

/** Line that takes a field whose place depends on the kind of income. */
export function festRow(r: Reader, group: string, field: string, values: Values): string | undefined {
  const main = r.one('result').text('kind') || 'trade'
  if (group === 'result') return field === 'profit' ? `${main}.current` : undefined
  if (group === 'partner' && field === 'advance') return `${main}.advance`
  if (group === 'special') return field === 'amount' ? `${String(values.of ?? main)}.special` : undefined
  if (group === 'supplement') return field === 'amount' ? `${main}.supplement` : undefined
  if (group !== 'income') return undefined
  const kind = String(values.kind ?? 'rent')
  return field === 'amount' ? `${kind}.current` : field === 'tax' ? 'capital.tax' : undefined
}

export function soleValues(c: Client, { reader: r }: Figures): SheetValues {
  const [result, owner, trade, credits] = (['result', 'owner', 'trade', 'credits'] as const).map((g) => r.one(g)) as [Entry, Entry, Entry, Entry]
  const main = result.text('kind') || 'trade'
  return {
    main,
    notes: [],
    values: {
      'main.name': [c.name, c.street, [c.zip, c.city].filter(Boolean).join(' '), c.industry].filter(Boolean).join(', '),
      'owner.name': [owner.text('name'), owner.text('street'), owner.text('city')].filter(Boolean).join(', '), 'owner.office': owner.text('office'), 'owner.numbers': [owner.text('taxNumber'), owner.text('taxId')].filter(Boolean).join(', '),
      ...(main === 'farm' ? { 'farm.ending': result.money('ending'), 'farm.beginning': result.money('beginning') } : {}),
      [`${main}.current`]: result.money('profit'), [`${main}.sale`]: result.money('saleGain'),
      'trade.base': trade.money('base'), 'trade.paid': trade.money('paid'), 'credits.donations': credits.money('donations'), 'credits.capitalTax': credits.money('capitalTax'), 'credits.soli': credits.money('soli'),
    },
  }
}
/** Line of a field of ESt 1 D that depends on the kind of income. */
export function soleRow(r: Reader, group: string, field: string): string | undefined {
  if (group === 'owner') return field === 'office' ? 'owner.office' : field === 'taxNumber' || field === 'taxId' ? 'owner.numbers' : 'owner.name'
  if (group !== 'result') return undefined
  const main = r.one('result').text('kind') || 'trade'
  return { profit: `${main}.current`, saleGain: `${main}.sale`, ending: 'farm.ending', beginning: 'farm.beginning' }[field]
}
