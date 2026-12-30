import { allocate, type Cents, formatCents, sum } from '../../../core/money.ts'
import type { TaxStep } from '../../../core/tax/est.ts'
import { type LimitedInput, limitedLoss, type LimitedResult } from '../../../core/tax/limitedLoss.ts'
import type { IncomeKind } from './forms/fest.ts'
import type { Entry, Reader } from './forms/types.ts'

export interface CapitalShare {
  taxed: Cents
  stocks: Cents
  untaxed: Cents
  tax: Cents
  soli: Cents
}
/** The account of a limited partner at the end of a year; the next one starts from here. */
export interface LimitedAccount extends LimitedResult, Pick<LimitedInput, 'opening' | 'registered' | 'paid'> {
  /** Losses deducted by year, for the limit of eleven years. */
  history: { year: number; amount: Cents }[]
}
export interface PartnerShare {
  id: string
  name: string
  numerator: number
  denominator: number
  advance: Cents
  /** Share of what is left after the advance profits. */
  share: Cents
  /** Special income, costs and supplementary balance sheet of the common profit. */
  special: Cents
  costs: Cents
  supplement: Cents
  /** Share of the common profit with all of that; the profit for trade tax. */
  total: Cents
  /** What the partner declares, by kind, after § 15a EStG. The common profit comes first. */
  incomes: { kind: IncomeKind; amount: Cents }[]
  capital: CapitalShare | null
  limited: LimitedAccount | null
  tradeTaxBase: Cents
  tradeTaxPaid: Cents
  donations: Cents
  capitalTax: Cents
  soli: Cents
  clientId: number | null
  person: 'A' | 'B'
}
export interface Allocation {
  kind: IncomeKind
  profit: Cents
  /** With special income, costs and supplementary balance sheets: the profit for trade tax. */
  total: Cents
  /** Income of all partners together, by kind. */
  incomes: { kind: IncomeKind; amount: Cents }[]
  partners: PartnerShare[]
  steps: TaxStep[]
  warnings: string[]
}

const words: Record<IncomeKind, string> = { trade: 'Gewerbebetrieb', free: 'selbständige Arbeit', farm: 'Land- und Forstwirtschaft', rent: 'Vermietung', capital: 'Kapitalvermögen', sale: 'private Veräußerungen', service: 'sonstige Leistungen' }
const paragraphs: Record<IncomeKind, string> = { trade: '§ 15 Abs. 1 Satz 1 Nr. 2 EStG', free: '§ 18 Abs. 4 EStG', farm: '§ 13 Abs. 7 EStG', rent: '§ 21 EStG', capital: '§ 20 EStG', sale: '§ 23 EStG', service: '§ 22 Nr. 3 EStG' }
const own = { pay: 'Tätigkeitsvergütung', rent: 'Miete von der Gesellschaft', interest: 'Zinsen von der Gesellschaft', sale: 'Verkauf aus dem Sondervermögen', other: 'Sonderbetriebseinnahme', costs: 'Sonderbetriebsausgabe' } as const
/** Without a business there is no special business property, only income and costs of one's own. */
const ownPlain = { ...own, sale: 'Eigene Einnahme', other: 'Eigene Einnahme', costs: 'Sonderwerbungskosten' } as const
const isBusiness = (kind: IncomeKind) => kind === 'trade' || kind === 'free' || kind === 'farm'
/** Where the share paid in comes from when nothing says otherwise. */
export const assumedPaid = 'Angenommen: voll eingezahlt'
const amountOf = (e: Entry): Cents => ((e.text('kind') || 'other') === 'costs' ? -e.money('amount') : e.money('amount'))

/** §§ 179, 180 Abs. 1 Nr. 2 Buchst. a AO, § 15 Abs. 1 Nr. 2 EStG: common profit by share after advances, then what belongs to each person alone, then § 15a EStG. */
export function allocatePartners(r: Reader): Allocation {
  const result = r.one('result')
  const kind = (result.text('kind') || 'trade') as IncomeKind
  const profit = result.money('profit')
  const entries = r.list('partner')
  const weights = entries.map((p) => (p.number('denominator') ? p.number('numerator') / p.number('denominator') : 0))
  const advances = entries.map((p) => p.money('advance'))
  const rest = profit - sum(advances)
  const split = (amount: Cents) => (sum(weights) > 0 ? allocate(amount, weights) : entries.map(() => 0))
  const shares = split(rest)
  const outside = split(result.money('offBalance'))
  const others = r.list('income').map((e) => {
    const its = (e.text('kind') || 'rent') as IncomeKind
    const fields = its === 'capital' ? (['taxed', 'untaxed'] as const) : (['amount'] as const)
    return { kind: its, name: e.name, amounts: split(sum(fields.map((f) => e.money(f)))), parts: Object.fromEntries((['taxed', 'stocks', 'untaxed', 'tax', 'soli'] as const).map((f) => [f, split(its === 'capital' ? e.money(f) : 0)])) as Record<keyof CapitalShare, Cents[]> }
  })
  // § 35 Abs. 2 Satz 2 EStG: by the general key, advance profits do not count.
  const [base, paid] = ['base', 'paid'].map((f) => split(r.one('trade').money(f))) as [Cents[], Cents[]]
  const [donations, capitalTax, soli] = ['donations', 'capitalTax', 'soli'].map((f) => split(r.one('credits').money(f))) as [Cents[], Cents[], Cents[]]
  const steps: TaxStep[] = []
  const add = (label: string, law: string, amount: Cents) => (steps.push({ step: steps.length + 1, label, law, amount }), amount)

  add('Gewinn der Gesellschaft', paragraphs[kind], profit)
  if (sum(advances)) add('Vorabgewinne', '§ 15 Abs. 1 Satz 1 Nr. 2 EStG', -sum(advances))
  if (sum(advances)) add('Nach Anteilen zu verteilen', '§ 180 Abs. 1 Nr. 2 Buchst. a AO', rest)
  for (const o of others) add(`${o.name || 'Weitere Einkünfte'} (${words[o.kind]})`, paragraphs[o.kind], sum(o.amounts))

  const partners = entries.map((p, i): PartnerShare => {
    const name = p.name || `Person ${i + 1}`
    const line = (label: string, law: string, amount: Cents) => (amount ? add(`${name}: ${label}`, law, amount) : 0)
    add(`${name}: Anteil ${p.number('numerator')}/${p.number('denominator')}`, paragraphs[kind], shares[i]!)
    line('Vorabgewinn', '§ 15 Abs. 1 Satz 1 Nr. 2 EStG', advances[i]!)
    const mine = (group: string) => r.list(group).filter((e) => e.text('partner') === p.id)
    const extra = mine('supplement').map((e) => line(`Ergänzungsbilanz${e.text('what') && `, ${e.text('what')}`}`, '§ 6 Abs. 1, § 15 EStG', e.money('amount')))
    const supplement = sum(extra)
    const limit = mine('limited')[0]
    const limited = limit ? { ...limitedLoss({ ...limitedInput(limit), result: shares[i]! + advances[i]! + supplement - outside[i]! }), opening: limit.money('opening'), registered: limit.money('registered'), paid: limit.money('paid'), history: [] } : null
    if (limited) {
      line('verrechenbarer Verlust, zählt erst gegen spätere Gewinne', '§ 15a Abs. 1 Satz 1 EStG', limited.restricted)
      line('verrechenbarer Verlust aus Vorjahren', '§ 15a Abs. 2 EStG', -limited.offset)
      line('Gewinn aus Einlage- oder Haftungsminderung', '§ 15a Abs. 3 EStG', limited.attributed)
    }
    const specials = mine('special').map((e) => {
      const of = (e.text('of') || kind) as IncomeKind
      const what = (isBusiness(of) ? own : ownPlain)[(e.text('kind') || 'other') as keyof typeof own]
      return { of, amount: line(e.text('what') && e.text('what') !== what ? `${what}, ${e.text('what')}` : what, e.text('kind') === 'costs' ? (isBusiness(of) ? '§ 4 Abs. 4 EStG' : '§ 9 Abs. 1 EStG') : '§ 15 Abs. 1 Satz 1 Nr. 2 Halbsatz 2 EStG', amountOf(e)) }
    })
    const common = specials.filter((s) => s.of === kind).map((s) => s.amount)
    const total = shares[i]! + advances[i]! + supplement + sum(common)
    const byKind = new Map<IncomeKind, Cents>([[kind, limited ? limited.taxable + outside[i]! + sum(common) : total]])
    for (const o of others) byKind.set(o.kind, (byKind.get(o.kind) ?? 0) + o.amounts[i]!)
    for (const s of specials) if (s.of !== kind) byKind.set(s.of, (byKind.get(s.of) ?? 0) + s.amount)
    const incomes = [...byKind].map(([k, amount]) => ({ kind: k, amount: add(`${name}: Einkünfte${byKind.size > 1 ? ` aus ${words[k]}` : ''}`, '§ 180 Abs. 1 Nr. 2 Buchst. a AO', amount) }))
    const part = (f: keyof CapitalShare) => sum(others.map((o) => o.parts[f][i]!))
    return {
      id: p.id, name, numerator: p.number('numerator'), denominator: p.number('denominator'), advance: advances[i]!, share: shares[i]!, special: sum(common.filter((a) => a > 0)), costs: -sum(common.filter((a) => a < 0)) || 0, supplement, total, incomes, limited,
      capital: byKind.has('capital') ? { taxed: part('taxed'), stocks: part('stocks'), untaxed: part('untaxed'), tax: part('tax'), soli: part('soli') } : null,
      tradeTaxBase: base[i]!, tradeTaxPaid: paid[i]!, donations: donations[i]!, capitalTax: capitalTax[i]!, soli: soli[i]!, clientId: p.number('client') || null, person: p.text('person') === 'B' ? 'B' : 'A',
    }
  })
  const total = sum(partners.map((p) => p.total))
  const together = new Map<IncomeKind, Cents>()
  for (const x of partners.flatMap((p) => p.incomes)) together.set(x.kind, (together.get(x.kind) ?? 0) + x.amount)
  add('Einkünfte aller Beteiligten', '§ 180 Abs. 1 Nr. 2 Buchst. a AO', sum([...together.values()]))
  return { kind, profit, total, incomes: [...together].map(([k, amount]) => ({ kind: k, amount })), partners, steps, warnings: warningsFor(r, kind, profit, weights, partners) }
}

function limitedInput(e: Entry): Omit<LimitedInput, 'result'> {
  const m = (field: string) => e.money(field)
  return {
    opening: m('opening'), deposits: m('deposits'), withdrawals: m('withdrawals'), registered: m('registered'), registeredBefore: e.has('registeredBefore') ? m('registeredBefore') : m('registered'), paidBefore: m('paidBefore'), paid: m('paid'),
    unlikely: e.flag('unlikely'), forward: m('forward'), extendedUsed: m('extendedUsed'), deductedBefore: m('deductedBefore'),
  }
}

function warningsFor(r: Reader, kind: IncomeKind, profit: Cents, weights: number[], partners: PartnerShare[]): string[] {
  const warnings: string[] = []
  if (partners.length < 2) warnings.push('Eine Feststellung braucht mindestens zwei Beteiligte.')
  else if (Math.abs(sum(weights) - 1) > 1e-9) warnings.push('Die Anteile ergeben zusammen nicht 100 %. Verteilt wird im Verhältnis der eingetragenen Anteile.')
  const spread = sum(partners.map((p) => p.share + p.advance))
  if (spread !== profit && partners.length) warnings.push(`Verteilt sind ${formatCents(spread)} €, das passt nicht zum Gewinn.`)
  if (kind === 'trade' && r.list('income').length) warnings.push('Neben einem Gewerbebetrieb gibt es keine weiteren Einkunftsarten: Alles, was die Gesellschaft einnimmt, ist gewerblich (§ 15 Abs. 3 EStG). Bitte die weiteren Einkünfte prüfen.')
  const known = new Set(partners.map((p) => p.id))
  const lost = ['special', 'supplement'].flatMap((g) => r.list(g)).filter((e) => e.money('amount') && !known.has(e.text('partner'))).length
  if (lost) warnings.push(`Im Sonder- und Ergänzungsbereich fehlt bei ${lost === 1 ? 'einem Posten' : `${lost} Posten`} die beteiligte Person. ${lost === 1 ? 'Er zählt' : 'Sie zählen'} noch nicht mit.`)
  for (const e of r.list('limited')) {
    const p = partners.find((x) => x.id === e.text('partner'))
    if (p?.limited?.forward) warnings.push(`${p.name}: ${formatCents(p.limited.forward)} € verrechenbarer Verlust sind gesondert festzustellen (§ 15a Abs. 4 EStG).`)
    if (p?.limited?.restricted && !e.has('opening')) warnings.push(`${p.name}: Das Kapitalkonto am Jahresanfang fehlt. Ohne Einlage zählt der ganze Verlust erst gegen spätere Gewinne.`)
    if (p && e.money('registered') && e.sourceOf('paidBefore') === assumedPaid) warnings.push(`${p.name}: Wie viel der Haftsumme eingezahlt ist, steht nicht in der Buchführung. Gerechnet wird mit voller Einzahlung.`)
  }
  return warnings
}
