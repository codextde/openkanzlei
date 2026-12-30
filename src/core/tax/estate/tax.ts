import data from '../../../data/steuer/erbschaft.json'
import rules from '../../../data/beratung/erbst.json'
import { allowance, giftTaxRate, pensionAllowance, type Relation, taxClass, type TransferKind } from '../../advisory/giftTax.ts'
import { addMonths, type IsoDate } from '../../dates.ts'
import { type Cents, formatEuro, sum } from '../../money.ts'
import { down, german, positive, type Step, up } from './params.ts'
import type { Acquirer } from './types.ts'

const hundreds = (cents: Cents): Cents => Math.floor(positive(cents) / 100_00) * 100_00
/** Two decimals, rounded up as in H E 19a.2, H E 27 and H E 28 (4). */
export const percentUp = (part: number, whole: number): number => (whole > 0 ? Math.min(100, Math.ceil((positive(part) / whole) * 10_000 - 1e-9) / 100) : 0)

/** § 27 Abs. 1 ErbStG: percent by the time between the two acquisitions. */
export function repeatPercent(then: IsoDate, now: IsoDate): number {
  if (then > now) return 0
  return (data.repeat as [number, number][]).find(([years]) => now <= addMonths(then, 12 * years))?.[1] ?? 0
}

/** § 14 ErbStG: ten years counted back from the day of the last acquisition, that day included. */
export const recent = (who: Acquirer, date: IsoDate) => who.prior.filter((p) => p.date && p.date > addMonths(date, -120) && p.date <= date)

export interface TaxInput {
  kind: TransferKind
  date: IsoDate
  who: Acquirer
  /** Enrichment after § 5 ErbStG, before allowances. */
  current: Cents
  /** Part of `current` that comes from the first deceased (§ 6 Abs. 2, § 15 Abs. 3 ErbStG). */
  bound: Cents
  /** Limited liability: assets of ten years that are not taxed here, and all assets of these years (§ 16 Abs. 2 ErbStG). */
  cut: { outside: Cents; all: Cents } | null
  limited: 'no' | 'assisted' | 'yes'
  /** Assets after exemptions less the debts that belong to them, and what of it is favoured business property (§ 19a Abs. 3 ErbStG). */
  base: Cents
  business: Cents
}
export interface TaxOutput {
  cls: 1 | 2 | 3
  prior: Cents
  taxable: Cents
  rate: number
  hardship: boolean
  relief19a: Cents
  relief27: Cents
  tax: Cents
  /** Enrichment with the tax the giver takes over. */
  current: Cents
  steps: Step[]
  notes: string[]
}

/** § 15 Abs. 2 Satz 1 ErbStG: a later endowment of a family foundation is class III, whoever gives it. */
export const relationOf = (who: Acquirer): Relation => (who.foundation === 'later' ? 'other' : who.relation)

/** § 1 Abs. 1 Nr. 4, § 15 Abs. 2 Satz 3 ErbStG: twice the allowance of a child and the rate of class I for half of what is taxable. */
export function periodicTax(current: Cents): TaxOutput {
  const free = 2 * allowance('child', 'gift')
  const taxable = hundreds(current - free)
  // The half may end on 50 euro: the full hundreds below and above it give the same tax together.
  const low = hundreds(taxable / 2)
  const half = giftTaxRate(taxable - low, 1)
  const tax = giftTaxRate(low, 1).tax + half.tax
  const steps: Step[] = [
    { label: 'Doppelter Freibetrag', law: '§ 15 Abs. 2 Satz 3 ErbStG', amount: -Math.min(free, current) },
    { label: 'Steuerpflichtiges Vermögen, auf 100 € abgerundet', law: '§ 10 Abs. 1 Satz 6 ErbStG', amount: taxable, strong: true },
    { label: `Steuersatz für die Hälfte, ${formatEuro(taxable / 2)}: ${half.rate} %${half.hardship ? ' mit Härteausgleich' : ''}`, law: '§ 15 Abs. 2 Satz 3, § 19 ErbStG', text: `${half.rate} %` },
    { label: 'Festzusetzende Steuer', law: '§ 19 ErbStG', amount: tax, strong: true },
  ]
  return { cls: 1, prior: 0, taxable, rate: half.rate, hardship: half.hardship, relief19a: 0, relief27: 0, tax, current, steps, notes: [] }
}

/** §§ 14, 16, 17, 19, 19a, 21, 22, 27 ErbStG in the order of R E 10.1. */
export function taxOf(input: TaxInput): TaxOutput {
  const { kind, date, who, cut, limited } = input
  const relation = relationOf(who)
  const cls = taxClass(relation, kind)
  const free = (r: Relation): Cents => allowance(r, kind) - (cut?.all ? down((allowance(r, kind) * cut.outside) / cut.all) : 0)
  const own = free(relation)
  const first = who.after.on ? { cls: taxClass(who.after.relation, kind), own: free(who.after.relation) } : null
  const pension = limited === 'yes' ? 0 : pensionAllowance({ kind, relation, receiverBirthDate: who.birthDate, date, pensionValue: who.pensionValue })
  const earlier = recent(who, date).filter((p) => p.value > 0)
  const before = sum(earlier.map((p) => p.value))
  const boundBefore = first ? sum(earlier.filter((p) => p.bound).map((p) => p.value)) : 0
  const used = (bound: boolean, most: Cents) => Math.min(most, sum(earlier.filter((p) => !first || Boolean(p.bound) === bound).map((p) => p.allowance)))
  const paid = sum(earlier.map((p) => p.tax))
  const share = percentUp(input.business, input.base)

  /** Taxable parts from the first deceased and from the last one, each at the rate for both (§ 6 Abs. 2 Satz 3 to 5 ErbStG). */
  const parts = (bound: Cents, rest: Cents) => {
    const left = first ? positive(first.own - bound) : 0
    const mine = first ? Math.min(own, left) : own
    return { bound: first ? positive(bound - first.own) : 0, rest: positive(rest - mine - pension), mine }
  }
  const rated = (x: { bound: Cents; rest: Cents }, only?: 1) => {
    const taxable = hundreds(x.bound + x.rest)
    const whole = giftTaxRate(taxable, only ?? cls)
    if (!first || !x.bound || only) return { taxable, ...whole, split: null }
    const bound = hundreds(x.bound)
    const higher = giftTaxRate(taxable, first.cls)
    const split = { bound, tax: down((higher.tax * bound) / taxable), rate: higher.rate, rest: taxable - bound, restTax: down((whole.tax * (taxable - bound)) / taxable) }
    return { taxable, tax: split.tax + split.restTax, rate: split.rest ? whole.rate : higher.rate, hardship: whole.hardship || higher.hardship, split }
  }
  const run = (current: Cents) => {
    const bound = first ? Math.min(input.bound, current) : 0
    const now = parts(boundBefore + bound, before - boundBefore + current - bound)
    const whole = rated(now)
    const then = { bound: first ? positive(boundBefore - used(true, first.own)) : 0, rest: positive(before - boundBefore - used(false, own)) }
    const credit = before ? Math.max(rated(then).tax, paid) : 0
    const relief = (tax: Cents, tax1: Cents) => (cls > 1 && share > 0 ? positive(up((positive(tax) * share) / 100) - down((positive(tax1) * share) / 100)) : 0)
    const relief19a = relief(whole.tax - credit, rated(now, 1).tax - (before ? rated(then, 1).tax : 0))
    const single = parts(bound, current - bound)
    const alone = rated(single).tax
    const minimum = before ? alone - relief(alone, rated(single, 1).tax) : 0
    return { taxable: whole.taxable, now, whole, credit, relief19a, first: positive(whole.tax - credit - relief19a), minimum }
  }
  let current = input.current
  let r = run(current)
  const steps: Step[] = []
  const notes: string[] = []
  const add = (label: string, law: string, amount: Cents) => amount && steps.push({ label, law, amount })
  if (kind === 'gift' && who.taxPaidByGiver && r.first > 0) {
    const taken = Math.max(r.first, r.minimum)
    current += taken
    add('Vom Schenker übernommene Steuer', '§ 10 Abs. 2 ErbStG', taken)
    r = run(current)
  }
  add('Frühere Erwerbe der letzten zehn Jahre', '§ 14 Abs. 1 ErbStG', before)
  if (cut && cut.outside > 0) steps.push({ label: `Freibetrag ${formatEuro(allowance(relation, kind))}, gekürzt um ${german((cut.outside / cut.all) * 100, 2, 2)} % für nicht steuerpflichtiges Vermögen`, law: '§ 16 Abs. 2 ErbStG', text: formatEuro(own) })
  const allBound = first ? boundBefore + Math.min(input.bound, current) : 0
  if (first) {
    steps.push({ label: 'davon vom zuerst Verstorbenen', law: '§ 6 Abs. 2, § 15 Abs. 3 ErbStG', text: formatEuro(allBound) })
    add('Freibetrag nach dem Verhältnis zum zuerst Verstorbenen', '§ 16 ErbStG', -Math.min(first.own, allBound))
  }
  const others = before + current - allBound
  add(first ? 'Freibetrag für das übrige Vermögen, soweit noch nicht verbraucht' : 'Persönlicher Freibetrag', first ? '§ 6 Abs. 2 Satz 4 ErbStG' : '§ 16 ErbStG', -Math.min(r.now.mine, others))
  add('Besonderer Versorgungsfreibetrag', '§ 17 ErbStG', -Math.min(pension, positive(others - r.now.mine)))
  steps.push({ label: 'Steuerpflichtiger Erwerb, auf 100 € abgerundet', law: '§ 10 Abs. 1 Satz 6 ErbStG', amount: r.taxable, strong: true })
  const law19 = r.whole.hardship ? '§ 19 Abs. 1, 3 ErbStG' : '§ 19 Abs. 1 ErbStG'
  const hard = r.whole.hardship ? ' mit Härteausgleich' : ''
  const two = r.whole.split
  if (two) {
    steps.push({ label: `Steuer ${two.rate} % auf ${formatEuro(two.bound)}, Steuerklasse ${'I'.repeat(first!.cls)}${hard}`, law: law19, amount: two.tax })
    if (two.rest) steps.push({ label: `Steuer ${giftTaxRate(r.taxable, cls).rate} % auf ${formatEuro(two.rest)}, Steuerklasse ${'I'.repeat(cls)}${hard}`, law: law19, amount: two.restTax })
  } else steps.push({ label: `Steuer ${r.whole.rate} %, Steuerklasse ${'I'.repeat(cls)}${hard}`, law: law19, amount: r.whole.tax })
  add(`Steuer auf die früheren Erwerbe${paid >= r.credit && r.credit ? ' (tatsächliche Steuer)' : ''}`, '§ 14 Abs. 1 Satz 2, 3 ErbStG', -Math.min(r.credit, r.whole.tax))
  add(`Entlastung für Betriebsvermögen, Anteil ${german(share, 2, 2)} %`, '§ 19a ErbStG', -r.relief19a)

  let tax = r.first
  let relief27 = 0
  const again = who.repeat
  if (kind === 'death' && cls === 1 && again.date && again.tax > 0 && again.now > 0 && tax > 0) {
    const percent = repeatPercent(again.date, date)
    const part = percentUp(Math.min(again.now, again.then), input.base)
    const falls = up((tax * part) / 100)
    const limit = up((again.tax * percent) / 100)
    relief27 = Math.min(up((falls * percent) / 100), limit, tax)
    add(`Mehrfacher Erwerb: ${percent} % von ${formatEuro(falls)} (Anteil ${german(part, 2, 2)} %), höchstens ${formatEuro(limit)}`, '§ 27 ErbStG', -relief27)
    tax -= relief27
  }
  const gone = positive(who.after.paid - who.after.kept)
  if (gone) {
    const set = Math.min(gone, tax)
    add('Steuer des Vorerben, soweit sie nicht auf seine eigene Bereicherung entfällt', '§ 6 Abs. 3 ErbStG', -set)
    tax -= set
  }
  const ended = who.dissolved.date && who.dissolved.date <= date ? (data.dissolved as [number, number][]).find(([years]) => date <= addMonths(who.dissolved.date!, 12 * years))?.[1] ?? 0 : 0
  if (ended && who.dissolved.tax > 0) {
    const set = Math.min(up((who.dissolved.tax * ended) / 100), tax)
    add(`Letzte Ersatzerbschaftsteuer der Stiftung, ${ended} %`, '§ 26 ErbStG', -set)
    tax -= set
  }
  const foreign = limited === 'no' ? Math.min(who.foreignTax, tax) : 0
  add('Anrechenbare ausländische Steuer', '§ 21 ErbStG', -foreign)
  tax -= foreign
  if (before) {
    if (tax < r.minimum) {
      add('Mindestens die Steuer, die der letzte Erwerb allein auslöst', '§ 14 Abs. 1 Satz 4 ErbStG', r.minimum - tax)
      tax = r.minimum
    }
    const most = down(current / 2)
    if (tax > most) {
      add('Höchstens die Hälfte des letzten Erwerbs', '§ 14 Abs. 3 ErbStG', most - tax)
      tax = most
    }
  }
  if (tax > 0 && tax <= rules.smallGift.taxUpTo * 100) {
    notes.push('Steuer bis 50 € wird nicht festgesetzt (§ 22 ErbStG).')
    tax = 0
  }
  steps.push({ label: 'Festzusetzende Steuer', law: '§ 19 ErbStG', amount: tax, strong: true })
  return { cls: first && two && !two.rest ? first.cls : cls, prior: before, taxable: r.taxable, rate: r.whole.rate, hardship: r.whole.hardship, relief19a: r.relief19a, relief27, tax, current, steps, notes }
}
