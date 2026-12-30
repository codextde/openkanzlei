import { type Cents, round } from '../money.ts'
import { inGross, type PayLine, type Slip } from './slip.ts'

/**
 * Pay gap between women and men. Figures of Art. 9 Abs. 1 of Directive (EU) 2023/970, which Germany had not put into law on 29.12.2026
 * (BT-Drs. 21/9572 of 03.12.2026: the draft is being prepared). In force is the Entgelttransparenzgesetz of 30.06.2017.
 */

/** Fewest people of each sex behind a figure: the number § 12 Abs. 3 EntgTranspG sets for the answer to a request. */
export const fewest = 6

export interface PayPerson {
  id: number
  sex: 'm' | 'w' | 'd' | 'x'
  group: string
  /** Paid hours of the year, and the pay for them. */
  hours: number
  basic: Cents
  variable: Cents
}
/** In percent of the men's pay; negative: women get more. Null: too few people. */
export interface Gap {
  mean: number | null
  median: number | null
}
export interface GapGroup {
  name: string
  women: number
  men: number
  hidden: boolean
  total: Gap
  basic: Gap
  variable: Gap
}
export interface GapReport {
  women: number
  men: number
  others: number
  total: Gap
  basic: Gap
  variable: Gap
  /** Share of the women and of the men who got variable pay, in percent. */
  withVariable: { women: number | null; men: number | null }
  quartiles: { people: number; women: number; men: number }[] | null
  groups: GapGroup[]
}

export function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const half = sorted.length >> 1
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2
}
const mean = (values: number[]) => values.reduce((n, v) => n + v, 0) / (values.length || 1)
const share = (part: number, all: number) => round((part / all) * 100, 1)

type Pick = (p: PayPerson) => number
const total: Pick = (p) => (p.basic + p.variable) / p.hours
const basic: Pick = (p) => p.basic / p.hours
const variable: Pick = (p) => p.variable / p.hours

function gapOf(people: PayPerson[], pick: Pick): Gap {
  const [women, men] = [people.filter((p) => p.sex === 'w').map(pick), people.filter((p) => p.sex === 'm').map(pick)]
  if (women.length < fewest || men.length < fewest) return { mean: null, median: null }
  const between = (of: (v: number[]) => number) => (of(men) ? share(of(men) - of(women), of(men)) : null)
  return { mean: between(mean), median: between(median) }
}
/** Variable pay is compared between those who get any; how many do is a figure of its own. */
const gaps = (people: PayPerson[]) => ({ total: gapOf(people, total), basic: gapOf(people, basic), variable: gapOf(people.filter((p) => p.variable > 0), variable) })

export function gapReport(all: PayPerson[]): GapReport {
  const people = all.filter((p) => p.sex === 'w' || p.sex === 'm')
  const [women, men] = [people.filter((p) => p.sex === 'w'), people.filter((p) => p.sex === 'm')]
  const enough = women.length >= fewest && men.length >= fewest
  const sorted = [...people].sort((a, b) => total(a) - total(b) || a.id - b.id)
  const part = (list: PayPerson[]) => (list.length >= fewest ? share(list.filter((p) => p.variable > 0).length, list.length) : null)
  return {
    women: women.length, men: men.length, others: all.length - people.length, ...gaps(people), withVariable: { women: part(women), men: part(men) },
    quartiles: enough
      ? [0, 1, 2, 3].map((i) => {
          const list = sorted.slice(Math.round((sorted.length * i) / 4), Math.round((sorted.length * (i + 1)) / 4))
          const w = share(list.filter((p) => p.sex === 'w').length, list.length)
          return { people: list.length, women: w, men: round(100 - w, 1) }
        })
      : null,
    groups: [...Map.groupBy(people, (p) => p.group)].map(([name, list]) => {
      const [w, m] = [list.filter((p) => p.sex === 'w').length, list.filter((p) => p.sex === 'm').length]
      return { name, women: w, men: m, hidden: w < fewest || m < fewest, ...gaps(list) }
    }).sort((a, b) => Number(a.hidden) - Number(b.hidden) || b.women + b.men - a.women - a.men || a.name.localeCompare(b.name, 'de')),
  }
}

/** Basic pay: the wage or salary for the working time, whatever it is called. */
export const isBasic = (l: PayLine) => /^(10\d\d|1500)$/.test(l.nr)
/** Everything else for the work (recital 21): bonuses, overtime, allowances, benefits, the employer's part of a pension. Pay that replaces lost wages stays out. */
export const isVariable = (l: PayLine) => !isBasic(l) && !/^60\d\d$/.test(l.nr) && (l.nr === '5120' || l.nr === '5130' || (inGross(l) && l.amount !== 0))
export const payOf = (s: Slip, test: (l: PayLine) => boolean): Cents => s.lines.reduce((n, l) => (test(l) ? n + l.amount : n), 0)
