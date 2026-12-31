import raw from '../../../data/steuer/zuckergetraenke.json'
import { addMonths, type IsoDate } from '../../dates.ts'
import { type Cents, sum } from '../../money.ts'
import { nextWorkday, type Place } from '../deadlines.ts'

/** Tax on sugared drinks from 2028 on, ZuckergetränkeStG (BGBl. 2026 I Nr. 393). */
export const drinkLaw = raw

/** How the tax arises, and with it who owes it and when. */
export const drinkWays = {
  warehouse: { label: 'Aus dem Steuerlager entnommen', debtor: 'Inhaber des Steuerlagers', law: '§ 6' },
  maker: { label: 'Ohne Steuerlager hergestellt', debtor: 'Hersteller', law: '§ 7' },
  buyer: { label: 'Aus einem anderen EU-Staat bezogen', debtor: 'Bezieher', law: '§ 14' },
  mailOrder: { label: 'Aus einem anderen EU-Staat an Privatleute geliefert', debtor: 'Versandhändler oder sein Steuervertreter', law: '§ 15' },
} as const
export type DrinkWay = keyof typeof drinkWays

export interface DrinkRow {
  id: number
  /** YYYY-MM in which the tax arises. */
  month: string
  way: DrinkWay
  product: string
  /** Total sugar in grams per 100 ml; for syrup that of the drink ready to drink (§ 3 Abs. 2). */
  sugar: number
  litres: number
  /** 1: bought from another producer and only stored, so § 24 does not free it. */
  bought: number
}
export interface DrinkFacts {
  /** Independent producer who claims § 24. */
  small: boolean
  /** Litres of sugared drinks made in the calendar year, sold, stored or exported; decides about § 24. */
  produced: number | null
  /** The customs office allowed declarations by month: § 7 Abs. 4 Satz 3, § 14 Abs. 6. */
  makerMonthly: boolean
  buyerMonthly: boolean
}
export const noDrinkFacts: DrinkFacts = { small: false, produced: null, makerMonthly: false, buyerMonthly: false }

export interface DrinkBand {
  law: string
  /** "ab 5 bis unter 7 g" */
  label: string
  /** Per litre. */
  cents: Cents
  litres: number
  amount: Cents
}
export interface DrinkMonth {
  month: string
  way: DrinkWay
  bands: DrinkBand[]
  litres: number
  amount: Cents
  /** null: at once. */
  declare: IsoDate | null
  due: IsoDate | null
}

export const rateOf = (sugar: number) => raw.rates.find((r) => sugar >= r.from && (r.below === null || sugar < r.below)) ?? null
const labelOf = (r: (typeof raw.rates)[number]) => (r.below === null ? `ab ${r.from} g` : `ab ${r.from} bis unter ${r.below} g`)

/** Last day to declare and to pay; both move to the next workday (§ 108 Abs. 3 AO). */
export function drinkDates(month: string, way: DrinkWay, facts: DrinkFacts, place: Place): { declare: IsoDate | null; due: IsoDate | null } {
  const next = addMonths(`${month}-01`, 1).slice(0, 8)
  const day = (n: number) => nextWorkday(`${next}${n}`, place)
  const atOnce = (way === 'maker' && !facts.makerMonthly) || (way === 'buyer' && !facts.buyerMonthly)
  return { declare: atOnce ? null : day(raw.declareDay), due: atOnce && way === 'maker' ? null : day(raw.dueDay) }
}

const ownWays: DrinkWay[] = ['warehouse', 'maker']
/** Tax of one calendar year by month and way. */
export function computeDrinks(rows: DrinkRow[], facts: DrinkFacts, place: Place): { months: DrinkMonth[]; total: Cents; free: boolean } {
  const taxed = rows.filter((r) => rateOf(r.sugar))
  const litresOf = (list: DrinkRow[]) => Math.round(list.reduce((n, r) => n + r.litres, 0) * 100) / 100
  const free = facts.small && facts.produced !== null && facts.produced <= raw.smallLitres
  const months = [...Map.groupBy(taxed, (r) => `${r.month}:${r.way}`)].sort((a, b) => a[0].localeCompare(b[0])).map(([key, list]): DrinkMonth => {
    const [month, way] = key.split(':') as [string, DrinkWay]
    const due = list.filter((r) => !(free && ownWays.includes(way) && !r.bought))
    const bands = raw.rates.flatMap((r): DrinkBand[] => {
      const litres = litresOf(due.filter((x) => rateOf(x.sugar) === r))
      return litres ? [{ law: r.law, label: labelOf(r), cents: r.cents, litres, amount: Math.round(litres * r.cents) }] : []
    })
    return { month, way, bands, litres: litresOf(list), amount: sum(bands.map((b) => b.amount)), ...drinkDates(month, way, facts, place) }
  })
  return { months, total: sum(months.map((m) => m.amount)), free }
}

/** What can be done with a month; one that was filed can be taken back even when nothing is due any more. */
export const actionsOf = (m: Pick<DrinkMonth, 'amount'> & { filed: unknown }, mayFile: boolean): ('sheet' | 'file' | 'withdraw')[] => [...(m.amount > 0 ? ['sheet' as const] : []), ...(!mayFile ? [] : m.filed ? ['withdraw' as const] : m.amount > 0 ? ['file' as const] : [])]
