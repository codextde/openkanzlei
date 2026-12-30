import data from '../../../data/steuer/zulagen-energie.json' with { type: 'json' }
import { endOfMonth, type IsoDate, makeDate, monthNames } from '../../dates.ts'
import { type Cents, sum } from '../../money.ts'
import { mulDiv } from '../est.ts'

export const energyLaw = data
export type Firm = keyof typeof data.firms
export type Energy = keyof typeof data.energies
export type ReliefId = keyof typeof data.reliefs
/** The form lists electricity first, then the fuels. */
export const reliefIds = ['9b', '9a', '9c', '46', '47', '47lager', '47netz', '47a', '48', '49', '51', '51abluft', '52', '53', '53a', '54', '56', '57'] as const satisfies ReliefId[]

/** The stretch of time one application covers, with its number of months. */
export const periodMonths = { year: 12, half: 6, quarter: 3, month: 1 } as const
export type Period = keyof typeof periodMonths
export const periodNames: Record<Period, string> = { year: 'Kalenderjahr', half: 'Halbjahr', quarter: 'Quartal', month: 'Monat' }
export const partOf = (period: Period, month: number): number => (period === 'year' ? 0 : Math.ceil(month / periodMonths[period]))
const spanOf = (period: Period, part: number): string => (period === 'year' ? periodNames.year : period === 'month' ? monthNames[part - 1]! : `${part}. ${periodNames[period]}`)
interface PeriodRule {
  options: string[]
  /** Euro the first period has to reach before the firm bears its share. */
  first: number | null
  /** Euro the first period has to exceed. */
  over: number | null
  /** Only for a firm that is classified by the running year (§ 15 Abs. 3 StromStV). */
  ownYear: boolean
  law: string
  consent?: string
}
export const periodRule = (id: ReliefId): PeriodRule => data.reliefs[id].periods

interface Rate {
  energy: string
  use: string
  from: IsoDate
  /** Euro per 1,000 units. */
  rate: number
  firms?: string[]
}
export interface Quantity {
  energy: Energy
  use: string
  /** In the unit of the energy: kWh, litres, kilograms, gigajoules. */
  quantity: number
  /** null: the whole year. */
  month: number | null
}
export interface ReliefRow {
  energy: Energy
  use: string
  quantity: number
  /** Cents per 1,000 units. */
  rate: Cents
  amount: Cents
}
export interface EnergyRelief {
  id: ReliefId
  period: Period
  /** 0 for the whole year, else the number of the half, quarter or month. */
  part: number
  span: string
  /** Last day of the period: the application follows it. */
  end: IsoDate
  law: string
  title: string
  form: string | null
  portal: string
  rows: ReliefRow[]
  gross: Cents
  /** What the firm bears itself. */
  deducted: Cents
  amount: Cents
  /** Why nothing is granted. */
  reason: string | null
  /** Form 1139 goes with it. */
  selfDeclaration: boolean
}

const ratesOf = (id: ReliefId): Rate[] => data.reliefs[id].rates
const inForce = (id: ReliefId, x: { energy: string; use: string }, date: IsoDate, firm: Firm | null): Rate | undefined =>
  ratesOf(id)
    .filter((r) => r.energy === x.energy && r.use === x.use && r.from <= date && (!r.firms || firm === null || r.firms.includes(firm)))
    .sort((a, b) => a.from.localeCompare(b.from) || (a.firms ? 1 : 0) - (b.firms ? 1 : 0))
    .at(-1)

/** Uses to choose from in a year, with the energies they are known for. */
export const usesOf = (year: number): { id: string; label: string; hint: string; energies: Energy[] }[] =>
  data.uses
    .map((u) => {
      const advantage = data.advantages.find((a) => a.use === u.id)
      const fits = (energy: Energy) => (u.relief ? inForce(u.relief as ReliefId, { energy, use: u.id }, `${year}-12-31`, null) : advantage ? advantage.rates.some((r) => r.energy === energy) : u.id === 'mobil' ? energy === 'strom' : true)
      return { id: u.id, label: u.label, hint: u.hint, energies: (Object.keys(data.energies) as Energy[]).filter(fits) }
    })
    .filter((u) => u.energies.length > 0)
export const reliefOf = (use: string): ReliefId | null => (data.uses.find((u) => u.id === use)?.relief ?? null) as ReliefId | null

/** The rate changed within the year, so the month decides. */
export const needsMonth = (year: number, x: { energy: string; use: string }): boolean => {
  const id = reliefOf(x.use)
  return id !== null && ratesOf(id).some((r) => r.energy === x.energy && r.use === x.use && r.from > `${year}-01-01` && r.from <= `${year}-12-31`)
}

const share = (gross: Cents, relief: { deduct: number }): Cents => Math.min(gross, relief.deduct * 100)

export function energyRelief(i: { year: number; firm: Firm; quantities: Quantity[]; periods?: Partial<Record<ReliefId, Period>> }): EnergyRelief[] {
  return reliefIds.flatMap((id): EnergyRelief[] => {
    const relief = data.reliefs[id]
    const rule = periodRule(id)
    const period = i.periods?.[id] ?? 'year'
    const wanted = i.quantities.filter((x) => reliefOf(x.use) === id && x.quantity > 0)
    if (!wanted.length) return []
    const entitled = (relief.firms as string[]).includes(i.firm)
    if (period !== 'year' && wanted.some((x) => x.month === null)) throw new Error(`Der Antrag nach ${relief.law} läuft nicht nach dem Kalenderjahr. Bitte den Monat angeben.`)
    const numbers = [...new Set(wanted.map((x) => (x.month === null ? 0 : partOf(period, x.month))))].sort((a, b) => a - b)
    const parts = (period === 'year' ? [0] : numbers).map((part) => {
      const rows = new Map<string, ReliefRow>()
      let missing = false
      for (const x of wanted.filter((w) => part === 0 || partOf(period, w.month!) === part)) {
        if (x.month === null && needsMonth(i.year, x)) throw new Error(`${i.year} hat sich der Satz im Laufe des Jahres geändert. Bitte den Monat angeben.`)
        const found = inForce(id, x, makeDate(i.year, x.month ?? 1, 1), i.firm)
        if (!found) missing = true
        const rate = found ? Math.round(found.rate * 100) : 0
        const key = `${x.energy}:${x.use}:${rate}`
        const row = rows.get(key) ?? rows.set(key, { energy: x.energy, use: x.use, quantity: 0, rate, amount: 0 }).get(key)!
        row.quantity = Math.round((row.quantity + x.quantity) * 1000) / 1000
      }
      const list = [...rows.values()].map((r) => ({ ...r, amount: entitled ? mulDiv(Math.round(r.quantity * 1000), r.rate, 1_000_000) : 0 }))
      return { part, missing, rows: list, gross: sum(list.map((r) => r.amount)) }
    })
    const whole = sum(parts.map((p) => p.gross))
    const enough = relief.minimum === null || whole >= relief.minimum * 100
    const first = parts[0]!.gross
    const early = period === 'year' || ((rule.first === null || first >= rule.first * 100) && (rule.over === null || first > rule.over * 100))
    const granted = enough && early ? whole - share(whole, relief) : 0
    let before = 0
    let declared = false
    return parts.map((p): EnergyRelief => {
      const deducted = share(before + p.gross, relief) - share(before, relief)
      before += p.gross
      const amount = enough && early ? p.gross - deducted : 0
      const reason =
        !entitled ? `Nur für ${(relief.firms as Firm[]).map((f) => data.firms[f].split(' (')[0]).join(', ')}.`
        : !enough ? `Unter ${relief.minimum} € im Jahr wird nichts erstattet.`
        : !early ? `Der erste Zeitraum muss ${rule.first !== null ? `mindestens ${rule.first.toLocaleString('de-DE')} €` : `mehr als ${rule.over} €`} erreichen (${rule.law}). Bitte einen längeren Zeitraum wählen.`
        : p.gross > 0 && amount === 0 ? `Die ersten ${relief.deduct} € im Jahr trägt der Betrieb selbst.`
        : p.missing ? 'Für einen Teil der Mengen gibt es in dieser Branche keinen Satz.'
        : null
      const selfDeclaration = !declared && amount > 0 && (relief.selfDeclaration === 'always' || (relief.selfDeclaration === 'threshold' && granted >= data.selfDeclaration.from * 100))
      if (amount > 0) declared = true
      const end = endOfMonth(makeDate(i.year, period === 'year' ? 12 : p.part * periodMonths[period], 1))
      return { id, period, part: p.part, span: spanOf(period, p.part), end, law: relief.law, title: relief.title, form: relief.form, portal: relief.portal, rows: p.rows, gross: p.gross, deducted, amount, reason, selfDeclaration }
    })
  })
}

export interface BusTrip {
  /** Kilometres of the vehicle in the period, and those on favoured trips. */
  km: number
  lineKm: number
  /** Charged or filled up in the period, in the unit of the energy. */
  total: number
}
/** Electricity or fuel of the favoured trips out of the average of the vehicle (§ 17e StromStV, § 102b Abs. 3 Nr. 1 EnergieStV). */
export function busUse(i: BusTrip): { total: number; average: number; quantity: number } {
  const total = Math.ceil(i.total)
  const average = Math.round((total * 100_000) / i.km) / 1000
  return { total, average, quantity: Math.round(Math.round(average * 1000) * i.lineKm / 100_000) }
}

/** Uses whose quantity may come from the kilometres of a vehicle. */
export const isTransit = (use: string): boolean => use === 'oepnv' || use === 'nahverkehr'

/** The application has to arrive before the assessment period of one year ends (§ 169 Abs. 2 Satz 1 Nr. 1 AO). */
export const reliefDeadline = (year: number): IsoDate => makeDate(year + 1, 12, 31)

/** Last day of the notice or declaration on state aid of a year, null below the threshold (§ 3 Abs. 1, 3 EnSTransV). */
export function declarationDue(i: { year: number; /** Primary production of farm goods, or fishery. */ primary: boolean; amount: Cents }): IsoDate | null {
  const t = data.transparency
  return i.amount > (i.primary ? t.overPrimary : t.over) * 100 ? makeDate(i.year + 1, t.month, t.day) : null
}

export interface Advantage {
  id: string
  law: string
  rows: ReliefRow[]
  amount: Cents
}
/** What reduced rates and exemptions were worth in a year: difference of the rates times quantity (§ 4 Abs. 5 EnSTransV). */
export const advantages = (year: number, quantities: Quantity[]): Advantage[] =>
  data.advantages.flatMap((a): Advantage[] => {
    const rows = a.rates.filter((r) => r.from <= `${year}-12-31`).reverse().filter((r, n, all) => all.findIndex((x) => x.energy === r.energy) === n).flatMap((r): ReliefRow[] => {
      const quantity = Math.round(quantities.filter((q) => q.use === a.use && q.energy === r.energy).reduce((n, q) => n + q.quantity, 0) * 1000) / 1000
      const rate = Math.round(r.rate * 100)
      return quantity > 0 ? [{ energy: r.energy as Energy, use: a.use, quantity, rate, amount: mulDiv(Math.round(quantity * 1000), rate, 1_000_000) }] : []
    })
    return rows.length ? [{ id: a.use, law: a.law, rows, amount: sum(rows.map((r) => r.amount)) }] : []
  })
