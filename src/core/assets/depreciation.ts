import raw from '../../data/afa.json'
import { addDays, addMonths, endOfMonth, type IsoDate, monthsBetween, startOfMonth } from '../dates.ts'
import type { Book } from '../ledger/types.ts'
import { allocate, type Cents, sum } from '../money.ts'
import { mulDiv } from '../tax/est.ts'
import { decliningMaximum, housingLimit, housingProblem, housingWindow, increasedRate, smeSpecialMaximum } from './rules.ts'
import { type FiscalCalendar, type FiscalPeriod, regularCalendar } from './years.ts'

export * from './rules.ts'

const RULES = raw.rules

/** hgb: commercial, tax: tax balance sheet, calc: cost accounting. ifrs: values for the group, own1 and own2: valuations of the firm, all three in the register only, never booked. */
export type DepreciationBook = Exclude<Book, 'all'> | 'ifrs' | 'own1' | 'own2'

export type Method =
  /** Equal amounts pro rata temporis (§ 7 Abs. 1 EStG, § 253 Abs. 3 HGB). */
  | { kind: 'linear'; months: number }
  /** Falling amounts. `rate` in basis points, in the tax book the legal maximum when missing. Switches to linear when that is higher. */
  | { kind: 'declining'; months: number; rate?: number; switch?: boolean }
  /** By output (§ 7 Abs. 1 Satz 6 EStG): units per fiscal year. */
  | { kind: 'units'; total: number; used: Record<number, number> }
  /** Full amount in the year of purchase: GWG up to 800 euro (§ 6 Abs. 2 EStG) or up to 250 euro (Abs. 2a Satz 4). */
  | { kind: 'immediate' }
  /** Computers and software with a life of one year, full amount in the year of purchase (BMF 22.02.2022). */
  | { kind: 'digital' }
  /** Pool of a year, one fifth each (§ 6 Abs. 2a EStG). */
  | { kind: 'pool' }
  /** 75, 10, 5, 5, 3, 2 % for electric vehicles (§ 7 Abs. 2a EStG). */
  | { kind: 'electricCar' }
  /** Fixed percentage in basis points (§ 7 Abs. 4 EStG), see `buildingRate`. */
  | { kind: 'building'; rate: number }
  /** 5 % of the book value for new housing, then § 7 Abs. 4 on the rest (§ 7 Abs. 5a EStG). `begun`: start of the construction, or the contract of a purchase. */
  | { kind: 'buildingDeclining'; switch?: boolean; begun?: IsoDate }
  /** Certified work on a building in a redevelopment area or on a monument: up to 9 % for eight years and 7 % for four, then `rate` of the building on the rest (§ 7h, § 7i EStG). `shares` in basis points per fiscal year, the maximum when missing. */
  | { kind: 'monument'; law: '7h' | '7i'; rate: number; shares?: Record<number, number> }
  /** Land, financial assets, assets under construction. */
  | { kind: 'none' }

/** What § 7b Abs. 2 and 3 EStG ask about new rental housing. */
export interface RentalHousing {
  /** Living space in square metres. */
  area: number
  /** Day of the building application. */
  application: IsoDate
  /** Effizienzhaus 40 with the seal for sustainable buildings, needed for applications from 2023 on. */
  efficient: boolean
}

export interface SpecialDepreciation {
  /** sme: § 7g Abs. 5 EStG. rentalHousing: § 7b EStG. other: with own period and maximum. */
  kind: 'sme' | 'rentalHousing' | 'other'
  /** Share of the cost per fiscal year in basis points. */
  shares: Record<number, number>
  /** Own base when it is lower than the cost. */
  base?: Cents
  housing?: RentalHousing
  years?: number
  max?: number
}

/** Significant part of an asset with a life of its own, written off in equal parts (IAS 16.43). */
export interface Component {
  name: string
  cost: Cents
  months: number
  residual?: Cents
  /** A replacement: comes on top of the cost of the asset on this day (IAS 16.13). */
  from?: IsoDate
  /** Day it was replaced. */
  until?: IsoDate
}

export interface BookPlan {
  method: Method
  /** Own cost of the book, e.g. the replacement value in cost accounting. */
  cost?: Cents
  /** Value that stays at the end: scrap value or memo value. */
  residual?: Cents
  special?: SpecialDepreciation
  /** § 7g Abs. 2 Satz 3 EStG: reduction of the cost in the year of purchase. */
  reduction?: Cents
  /** Certificate of the authority for increased depreciation (§ 7h Abs. 2, § 7i Abs. 2 EStG). */
  proof?: string
  /** Parts of the cost with an own life; `method` is for the rest. See componentSchedule. */
  components?: Component[]
  /** Goes on with a given book value, e.g. from the former tax firm, instead of computing the years before. */
  takeover?: Takeover
}

/**
 * Percentages (buildings, special depreciation, pool, electric car) keep the original cost as their base, the declining maximum the
 * original day of purchase. Events before `date` are part of `value`; keep them anyway: later cost changes the base, and only a
 * known write-down allows a later write-up.
 */
export interface Takeover {
  /** First day of a fiscal year after the one of the purchase. */
  date: IsoDate
  /** Book value at the start of that day. */
  value: Cents
  /** Life left from that day, default: useful life less the months since the purchase. */
  monthsLeft?: number
}

export type AssetEvent =
  /** Later cost (negative: later reduction). Counts from the start of the fiscal year (R 7.4 Abs. 9 EStR). `monthsLeft`: new estimate from that start. */
  | { type: 'cost'; date: IsoDate; amount: Cents; monthsLeft?: number; /** Only this component. */ component?: string; books?: DepreciationBook[] }
  /** Lower or recovered value at the end of the fiscal year: write-down or write-up up to the continued cost (§ 6 Abs. 1 Nr. 1 EStG, § 253 Abs. 3, 5 HGB, IAS 36). `free`: fair value of the revaluation model, which knows no such limit (IAS 16.31). */
  | { type: 'value'; date: IsoDate; value: Cents; free?: boolean; books?: DepreciationBook[] }

export interface Disposal {
  date: IsoDate
  kind: 'sale' | 'scrap' | 'withdrawal'
  /** Net proceeds, or the Teilwert of a withdrawal. */
  proceeds?: Cents
}

export interface Asset {
  /** Day of purchase or completion. */
  acquired: IsoDate
  /** Cost net of deductible VAT. */
  cost: Cents
  type?: 'movable' | 'intangible' | 'building' | 'goodwill' | 'land' | 'financial'
  books: Partial<Record<DepreciationBook, BookPlan>>
  events?: AssetEvent[]
  disposal?: Disposal
}

export interface MonthRow {
  /** YYYY-MM */
  month: string
  /** Planned and special depreciation. */
  depreciation: Cents
  /** Book value at the end of the month. */
  value: Cents
}

/** One fiscal year; the columns of the fixed asset schedule. */
export interface YearRow {
  /** Number of the fiscal year, see FiscalPeriod. */
  year: number
  name: string
  from: IsoDate
  to: IsoDate
  opening: Cents
  additions: Cents
  reduction: Cents
  depreciation: Cents
  special: Cents
  writeDown: Cents
  writeUp: Cents
  /** Book value that left with the disposal. */
  disposed: Cents
  closing: Cents
  method: string
  months: MonthRow[]
}

export interface Schedule {
  book: DepreciationBook
  years: YearRow[]
  /** Everything written off, equals cost (or the value taken over) less residual at the end of the plan. */
  total: Cents
  disposal?: { date: IsoDate; bookValue: Cents; proceeds: Cents; gain: Cents }
  warnings: string[]
}

export interface ScheduleOptions {
  /** The fiscal years as they are, with short ones. */
  calendar?: FiscalCalendar
  /** Without a calendar: first month of every fiscal year, default January. */
  fiscalYearStart?: number
  /** Last fiscal year to show for assets without an end. */
  until?: number
  /** Month of the disposal: only full months (default) or the whole month. */
  disposalMonth?: 'completed' | 'full'
}

const labels: Record<Method['kind'], string> = {
  linear: 'linear',
  declining: 'degressiv',
  units: 'Leistung',
  immediate: 'Sofortabschreibung',
  digital: 'Nutzungsdauer ein Jahr',
  pool: 'Sammelposten',
  electricCar: 'Elektrofahrzeug',
  building: 'Gebäude linear',
  buildingDeclining: 'Gebäude degressiv',
  monument: 'erhöhte Absetzung',
  none: 'keine',
}

/** Life in months that the method implies, 0 when it has none. */
function lifeOf(method: Method): number {
  if (method.kind === 'linear' || method.kind === 'declining') return method.months
  if (method.kind === 'building' || method.kind === 'monument') return Math.ceil(120_000 / method.rate)
  if (method.kind === 'buildingDeclining') return 400
  return 0
}

/** Refuses what tax law does not allow. The other books are free. */
function checkTax(asset: Asset, plan: BookPlan, cost: Cents): void {
  const fail = (text: string): never => {
    throw new RangeError(text)
  }
  const { method, special } = plan
  const base = cost - (plan.reduction ?? 0)
  if (method.kind === 'declining') {
    if ((asset.type ?? 'movable') !== 'movable') fail('Degressive AfA nur für bewegliche Wirtschaftsgüter (§ 7 Abs. 2 EStG)')
    const max = decliningMaximum(asset.acquired, method.months)
    if (!max) fail('Degressive AfA ist für dieses Anschaffungsdatum nicht zulässig (§ 7 Abs. 2, § 52 Abs. 15 EStG)')
    else if (method.rate !== undefined && method.rate * max.den > max.num * 10_000) fail('Satz über dem Höchstsatz des § 7 Abs. 2 Satz 2 EStG')
  }
  if (method.kind === 'electricCar') {
    const { from, to } = RULES.electricCar.value
    if (asset.acquired < from || asset.acquired > to) fail('§ 7 Abs. 2a EStG gilt nur für Anschaffungen vom 01.07.2025 bis 31.12.2027')
    if (special) fail('Neben § 7 Abs. 2a EStG ist keine Sonderabschreibung zulässig (Satz 2)')
  }
  if (method.kind === 'immediate' && base > RULES.lowValue.value.immediateUpTo) fail('Sofortabzug nur bis 800 Euro (§ 6 Abs. 2 EStG)')
  if (method.kind === 'buildingDeclining') {
    const { from, to } = RULES.buildingDeclining.value
    if (asset.acquired < from || (method.begun && (method.begun < from || method.begun > to))) fail('§ 7 Abs. 5a EStG setzt einen Baubeginn oder Kaufvertrag nach dem 30.09.2023 und vor dem 01.10.2029 voraus')
  }
  if (method.kind === 'monument') {
    if (asset.type !== 'building') fail('Erhöhte Absetzungen nach § 7h und § 7i EStG gibt es nur für Gebäude')
    if (special) fail('Neben erhöhten Absetzungen ist keine Sonderabschreibung zulässig (§ 7a Abs. 5 EStG)')
  }
  const problem = special?.housing && housingProblem(cost, special.housing)
  if (problem) fail(problem)
  if (plan.reduction && plan.reduction > mulDiv(cost, RULES.investmentDeduction.value.max, 10_000, 'down')) fail('Herabsetzung höchstens 50 % der Anschaffungskosten (§ 7g Abs. 2 Satz 3 EStG)')
}

function specialRule(special: SpecialDepreciation, acquired: IsoDate): { years: number; max: number; perYear: number } {
  if (special.kind === 'sme') return { years: RULES.specialSmeYears.value, max: smeSpecialMaximum(acquired), perYear: 10_000 }
  if (special.kind === 'rentalHousing') {
    const { years, perYear } = RULES.rentalHousing.value
    return { years, max: years * perYear, perYear }
  }
  return { years: special.years ?? 5, max: special.max ?? 10_000, perYear: 10_000 }
}

interface Run {
  years: YearRow[]
  disposal?: Schedule['disposal']
}

function run(asset: Asset, book: DepreciationBook, plan: BookPlan, options: ScheduleOptions, warnings: string[], withValues: boolean): Run {
  const { method, special } = plan
  const calendar = options.calendar ?? regularCalendar(options.fiscalYearStart)
  const residual = plan.residual ?? 0
  const cost = plan.cost ?? asset.cost
  const events = (asset.events ?? []).filter((x) => !x.books || x.books.includes(book)).toSorted((a, b) => a.date.localeCompare(b.date))
  const disposal = asset.disposal
  const inPool = method.kind === 'pool'

  const firstPeriod = calendar.at(asset.acquired)
  const firstYear = firstPeriod.year
  const fiscalYearOf = (date: IsoDate) => calendar.at(date).year
  /** Month index since the start of a fiscal year. */
  const index = (date: IsoDate, p: FiscalPeriod) => monthsBetween(p.from, date)

  const { takeover } = plan
  const startPeriod = takeover ? calendar.at(takeover.date) : firstPeriod
  const startYear = startPeriod.year
  if (takeover) {
    if (index(takeover.date, startPeriod) !== 0 || startYear <= firstYear) throw new RangeError('Die Übernahme muss auf den ersten Tag eines Wirtschaftsjahres nach dem Zugang fallen')
    if (!Number.isSafeInteger(takeover.value) || takeover.value < 0) throw new RangeError('Der übernommene Buchwert fehlt oder ist negativ')
    if (takeover.monthsLeft !== undefined && !(Number.isInteger(takeover.monthsLeft) && takeover.monthsLeft > 0)) throw new RangeError('Restnutzungsdauer in vollen Monaten angeben')
    if (disposal && !inPool && disposal.date < takeover.date) throw new RangeError('Abgang vor der Übernahme')
  }

  const life = lifeOf(method)
  const rule = special && specialRule(special, asset.acquired)
  if (special && rule) {
    const used = Object.entries(special.shares)
    if (used.some(([y, share]) => Number(y) < firstYear || Number(y) >= Math.floor(firstYear) + rule.years || share > rule.perYear)) throw new RangeError('Sonderabschreibung außerhalb des Begünstigungszeitraums oder über dem Jahreshöchstsatz')
    if (sum(used.map((x) => x[1])) > rule.max) throw new RangeError(`Sonderabschreibung höchstens ${rule.max / 100} % der Anschaffungskosten`)
    const last = calendar.shift(firstPeriod, rule.years - 1)
    if (used.some(([y]) => Number(y) > last.year)) warnings.push(`Durch ein kurzes Wirtschaftsjahr endet der Begünstigungszeitraum schon mit ${last.name}. Sonderabschreibungen danach entfallen.`)
  }

  if (special?.kind === 'rentalHousing') {
    if (!special.housing) warnings.push('Wohnfläche und Tag des Bauantrags fehlen (§ 7b Abs. 2, 3 EStG).')
    const until = special.housing && housingWindow(special.housing)?.until
    if (until && Object.keys(special.shares).some((y) => Number(y) > calendar.shift(calendar.at(addDays(until, 1)), -1).year)) throw new RangeError('Bei Bauanträgen bis 2021 gibt es § 7b EStG letztmals 2026 (§ 52 Abs. 15a EStG)')
    const later = sum(events.map((x) => (x.type === 'cost' && fiscalYearOf(x.date) <= calendar.shift(firstPeriod, 3).year ? x.amount : 0)))
    if (special.housing && housingProblem(cost + later, special.housing)) warnings.push('Mit den nachträglichen Kosten ist die Baukostenobergrenze überschritten. Die Sonderabschreibung ist rückgängig zu machen (§ 7b Abs. 4 Satz 1 Nr. 3 EStG).')
  }
  const specialBase = (of: Cents): Cents => Math.min(of, special?.base ?? of, special?.housing ? housingLimit(special.housing) : of)
  if (method.kind === 'buildingDeclining' && !method.begun) warnings.push('Tag von Baubeginn oder Kaufvertrag fehlt (§ 7 Abs. 5a Satz 1 EStG).')
  if (method.kind === 'monument') {
    if (!plan.proof) warnings.push(`Die Bescheinigung der ${method.law === '7h' ? 'Gemeinde' : 'Denkmalbehörde'} fehlt (§ ${method.law} Abs. 2 EStG).`)
    const highest = new Map(Array.from({ length: 12 }, (_, n) => [calendar.shift(firstPeriod, n).year, increasedRate(n)]))
    for (const [y, share] of Object.entries(method.shares ?? {})) {
      const max = highest.get(Number(y)) ?? 0
      if (share > max) throw new RangeError(max ? `Im Jahr ${y} sind höchstens ${max / 100} % zulässig (§ ${method.law} Abs. 1 EStG)` : `Das Jahr ${y} liegt außerhalb der zwölf Jahre des § ${method.law} Abs. 1 EStG`)
    }
  }

  let base = 0
  let value = 0
  let monthsLeft = life
  let linear = method.kind === 'linear'
  let valued = false
  let specialTaken = 0
  let share = 0
  const { takeover: _, ...fromPurchase } = plan
  /** Write-downs before the takeover are known only as events. */
  const valuedBefore = takeover !== undefined && events.some((x) => x.type === 'value' && x.date < takeover.date)
  if (takeover) {
    base = cost - (plan.reduction ?? 0)
    let since = index(asset.acquired, firstPeriod)
    for (const event of events) {
      if (event.type !== 'cost' || event.date >= takeover.date) continue
      base += event.amount
      if (event.monthsLeft === undefined) continue
      monthsLeft = event.monthsLeft
      since = Math.max(since, index(calendar.at(event.date).from, firstPeriod))
    }
    if (takeover.value > base) throw new RangeError('Der übernommene Buchwert liegt über den Anschaffungskosten')
    monthsLeft = takeover.monthsLeft ?? Math.max(0, monthsLeft - (index(startPeriod.from, firstPeriod) - since))
    if (special) {
      share = sum(Object.entries(special.shares).filter(([y]) => Number(y) < startYear).map((x) => x[1]))
      specialTaken = mulDiv(specialBase(base), share, 10_000)
    }
    if (valuedBefore && withValues && !inPool) {
      const before = run(asset, book, fromPurchase, options, [], true).years.filter((row) => row.year < startYear)
      valued = before.some((row) => row.writeDown > 0)
      base += sum(before.map((row) => row.writeUp - row.writeDown))
    }
    value = takeover.value
  }
  const years: YearRow[] = []
  let result: Run['disposal']
  const lastEvent = Math.max(startYear, disposal && !inPool ? fiscalYearOf(disposal.date) : 0, ...events.map((x) => fiscalYearOf(x.date)))
  /** Methods without an end of their own stop with the last known year. */
  const horizon =
    method.kind === 'none' ? Math.max(options.until ?? 0, lastEvent) : method.kind === 'units' ? Math.max(lastEvent, ...Object.keys(method.used).map(Number)) : Infinity

  for (let period = startPeriod; period.year <= horizon; period = calendar.shift(period, 1)) {
    const { year: y, from, to, months: length } = period
    const position = period.index - firstPeriod.index
    const isFirst = y === firstYear
    const isLast = disposal !== undefined && !inPool && fiscalYearOf(disposal.date) === y
    if (y > startYear && value <= residual && y > lastEvent && method.kind !== 'none') break

    const opening = value
    const firstMonth = isFirst ? index(asset.acquired, period) : 0
    /** Exclusive index of the last month with depreciation. */
    let endMonth = length
    if (isLast) {
      const at = index(disposal.date, period)
      endMonth = Math.max(firstMonth, at + (options.disposalMonth === 'full' || disposal.date === endOfMonth(disposal.date) ? 1 : 0))
    }
    const active = endMonth - firstMonth
    const possible = length - firstMonth

    const planned = Array.from({ length }, () => 0)
    const spread = (amount: Cents, start: number, count: number) => {
      if (amount === 0) return
      const n = Math.max(1, count)
      allocate(amount, Array.from({ length: n }, () => 1)).forEach((part, i) => (planned[Math.min(length - 1, start + i)]! += part))
    }

    /** Planned depreciation of the year for the current base and value, and the months it takes. */
    const regular = (): [Cents, number] => {
      const rest = Math.max(0, value - residual)
      if (rest === 0 || (active === 0 && !['immediate', 'digital', 'pool', 'monument'].includes(method.kind))) return [0, 0]
      const favoured = rule !== undefined && position < rule.years && !valued
      /** What is left over the months that are left. */
      const straight = (): [Cents, number] => {
        const months = monthsLeft > 0 ? Math.min(active, monthsLeft) : active
        return [mulDiv(rest, months, Math.max(monthsLeft, months)), months]
      }
      /** Fixed percentage of the cost a year. */
      const percentage = (rate: number): [Cents, number] => {
        const months = Math.min(active, Math.ceil((rest * 120_000) / (base * rate)))
        return [Math.min(rest, mulDiv(base, rate * months, 120_000)), months]
      }
      const falling = (num: number, den: number, mayChange = true): [Cents, number] => {
        const line = straight()
        if (active >= monthsLeft) linear ||= mayChange
        if (linear || active >= monthsLeft) return line
        const amount = Math.min(rest, mulDiv(value, num * active, den * 12))
        if (!mayChange || line[0] < amount) return [amount, active]
        linear = true
        return line
      }
      switch (method.kind) {
        case 'linear': {
          // special depreciation leaves the yearly amount alone until its period ends (§ 7a Abs. 9 EStG)
          return favoured && active < monthsLeft ? [Math.min(rest, mulDiv(base - residual, active, life)), active] : straight()
        }
        case 'declining': {
          const max = book === 'tax' ? decliningMaximum(asset.acquired, method.months) : null
          if (method.rate === undefined && !max) throw new RangeError('Der degressive Satz fehlt')
          return method.rate === undefined ? falling(max!.num, max!.den, method.switch) : falling(method.rate, 10_000, method.switch)
        }
        case 'buildingDeclining':
          return falling(RULES.buildingDeclining.value.rate, 10_000, method.switch)
        case 'building':
          return rule && !favoured ? straight() : percentage(method.rate)
        case 'monument': {
          const max = increasedRate(position)
          if (max) return [Math.min(rest, Math.max(mulDiv(base, method.shares ? (method.shares[y] ?? 0) : max, 10_000), percentage(method.rate)[0])), Math.max(1, active)]
          // The rest joins the cost of the building (§ 7h Abs. 1 Satz 5, § 7i Abs. 1 Satz 8 EStG)
          if (!linear) base = value
          linear = true
          return percentage(method.rate)
        }
        case 'units': {
          const used = method.used[y]
          if (used === undefined) {
            warnings.push(`Leistung für ${period.name} fehlt (§ 7 Abs. 1 Satz 6 EStG).`)
            return [0, 0]
          }
          const units = (n: number) => Math.round(n * 1000)
          const left = method.total - sum(Object.entries(method.used).filter(([other]) => Number(other) < y).map((x) => x[1]))
          if (units(used) >= units(left)) return [rest, active]
          return [favoured ? Math.min(rest, mulDiv(base - residual, units(used), units(method.total))) : mulDiv(rest, units(used), units(left)), active]
        }
        case 'immediate':
        case 'digital':
          return [rest, 1]
        case 'pool':
          return [position >= RULES.lowValue.value.poolYears - 1 ? rest : Math.min(rest, mulDiv(base, 1, RULES.lowValue.value.poolYears)), possible]
        case 'electricCar': {
          const shares = RULES.electricCar.value.shares
          const full = position >= shares.length - 1 ? rest : Math.min(rest, mulDiv(base, shares[position]!, 10_000))
          return [active === possible ? full : mulDiv(full, active, possible), active]
        }
        case 'none':
          return [0, 0]
      }
    }

    // Cost, later cost and planned depreciation
    let additions = 0
    let reduction = 0
    let planTotal = 0
    const added = new Map<number, Cents>()
    const add = (amount: Cents, month: number) => {
      base += amount
      value += amount
      added.set(month, (added.get(month) ?? 0) + amount)
    }
    if (isFirst) {
      additions += cost
      add(cost, firstMonth)
      if (plan.reduction) {
        reduction = plan.reduction
        add(-reduction, firstMonth)
      }
    }
    const wasLinear = linear
    const [first, count] = regular()
    spread(first, firstMonth, count)
    planTotal = first
    let usedMonths = count
    for (const event of events) {
      if (event.type !== 'cost' || fiscalYearOf(event.date) !== y || (isLast && event.date > disposal.date)) continue
      const month = Math.max(firstMonth, index(event.date, period))
      additions += event.amount
      add(event.amount, month)
      if (event.monthsLeft !== undefined) monthsLeft = event.monthsLeft
      linear = wasLinear
      const [next, nextCount] = regular()
      usedMonths = Math.max(usedMonths, nextCount)
      spread(next - planTotal, month, Math.max(1, endMonth - month))
      planTotal = next
    }

    // Special depreciation: cumulative share of the current cost less what was taken (H 7a EStH, example 1)
    let extra = 0
    if (special && rule && position < rule.years) {
      share += special.shares[y] ?? 0
      extra = Math.max(0, Math.min(mulDiv(specialBase(base), share, 10_000) - specialTaken, value - residual - planTotal))
      specialTaken += extra
      spread(extra, firstMonth, Math.max(1, active))
    }
    value -= planTotal + extra
    monthsLeft = Math.max(0, monthsLeft - (method.kind === 'building' ? active : usedMonths))

    // Lower value at the end of the fiscal year
    let writeDown = 0
    let writeUp = 0
    if (withValues && !isLast && !inPool)
      for (const event of events) {
        if (event.type !== 'value' || fiscalYearOf(event.date) !== y) continue
        let target = event.value
        if (target > value && !event.free) {
          if (!valued) continue
          if (asset.type === 'goodwill' && (book === 'hgb' || book === 'ifrs')) {
            warnings.push(`Ein niedrigerer Wertansatz des Geschäfts- oder Firmenwerts ist beizubehalten (${book === 'hgb' ? '§ 253 Abs. 5 Satz 2 HGB' : 'IAS 36.124'}).`)
            continue
          }
          const continued = run(asset, book, valuedBefore ? fromPurchase : plan, options, [], false).years.find((row) => row.year === y)?.closing ?? residual
          target = Math.max(value, Math.min(target, continued))
        }
        writeDown += Math.max(0, value - target)
        writeUp += Math.max(0, target - value)
        base += target - value // § 11c Abs. 2 EStDV: buildings go on from the changed base
        value = target
        valued = true
      }

    let disposed = 0
    if (isLast) {
      disposed = value
      const proceeds = disposal.proceeds ?? 0
      result = { date: disposal.date, bookValue: disposed, proceeds, gain: proceeds - disposed }
      value = 0
    }

    // Months
    const months: MonthRow[] = []
    let running = opening
    const last = isLast ? index(disposal.date, period) : length - 1
    for (let m = firstMonth; m <= last; m++) {
      running += (added.get(m) ?? 0) - planned[m]!
      months.push({ month: addMonths(from, m).slice(0, 7), depreciation: planned[m]!, value: running })
    }
    const lastRow = months.at(-1)!
    lastRow.value += writeUp - writeDown - disposed

    years.push({
      year: y,
      name: period.name,
      from: isFirst ? startOfMonth(asset.acquired) : from,
      to: isLast ? disposal.date : to,
      opening,
      additions,
      reduction,
      depreciation: planTotal,
      special: extra,
      writeDown,
      writeUp,
      disposed,
      closing: value,
      method: linear && method.kind === 'declining' ? 'linear nach Wechsel (§ 7 Abs. 3 EStG)' : linear && method.kind === 'buildingDeclining' ? 'linear nach Wechsel (§ 7 Abs. 5a Satz 7 EStG)' : linear && method.kind === 'monument' ? 'Rest mit dem Satz des Gebäudes' : labels[method.kind],
      months,
    })
    if (isLast) break
  }

  if (method.kind === 'units' && takeover && !Object.keys(method.used).some((y) => Number(y) < startYear)) warnings.push('Die Leistung der Jahre vor der Übernahme fehlt; der Buchwert wird auf die Gesamtleistung verteilt.')
  if (method.kind === 'units' && !disposal && value > residual) warnings.push('Die erfasste Leistung erreicht die Gesamtleistung noch nicht; es bleibt ein Buchwert.')
  // A pool goes on without the asset (§ 6 Abs. 2a Satz 3 EStG)
  if (disposal && inPool) result = { date: disposal.date, bookValue: 0, proceeds: disposal.proceeds ?? 0, gain: disposal.proceeds ?? 0 }
  return { years, disposal: result }
}

/** Yearly and monthly depreciation of an asset in one book. Ends exactly at the residual value. */
export function schedule(asset: Asset, book: DepreciationBook, options: ScheduleOptions = {}): Schedule {
  const plan = asset.books[book]
  if (!plan) throw new RangeError(`No plan for book ${book}`)
  const cost = plan.cost ?? asset.cost
  if (book === 'tax') checkTax(asset, plan, cost)
  if (asset.disposal && asset.disposal.date < asset.acquired) throw new RangeError('Abgang vor dem Zugang')
  const life = lifeOf(plan.method)
  if ((plan.method.kind === 'linear' || plan.method.kind === 'declining') && !(Number.isInteger(life) && life > 0)) throw new RangeError('Nutzungsdauer in vollen Monaten angeben')
  const warnings: string[] = []
  const { years, disposal } = run(asset, book, plan, options, warnings, true)
  return { book, years, total: sum(years.map((x) => x.depreciation + x.special + x.writeDown - x.writeUp)), ...(disposal ? { disposal } : {}), warnings: [...new Set(warnings)] }
}

/** All books of an asset next to each other. */
export const schedules = (asset: Asset, options: ScheduleOptions = {}): Schedule[] => (Object.keys(asset.books) as DepreciationBook[]).map((book) => schedule(asset, book, options))
