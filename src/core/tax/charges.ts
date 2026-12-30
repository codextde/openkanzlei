import { addDays, addMonths, day as dayOf, type IsoDate, makeDate, month as monthOf, year as yearOf } from '../dates.ts'
import { type Cents, sum } from '../money.ts'
import { annualReturn, INTEREST_RATES, interestStart, lateFeeMandatoryAfter, latePaymentCharge, nextWorkday, type Place, startedMonths } from './deadlines.ts'
import { mulDiv } from './est.ts'

/** Interest and surcharges, §§ 152, 233a to 240 AO. The tests are the official examples of the AEAO (as of 2026). */

export interface Dated {
  date: IsoDate
  amount: Cents
}
type Rate = Pick<(typeof INTEREST_RATES)[number], 'from' | 'rate'>
/** § 238 Abs. 1 Satz 1 AO, hundredths of a percent a month. */
const FIXED: readonly Rate[] = [{ from: '1900-01-01', rate: 50 }]

const STEP = 5_000
/** § 238 Abs. 2 AO */
const cut = (amount: Cents): Cents => Math.floor(amount / STEP) * STEP
const later = (a: IsoDate, b: IsoDate): IsoDate => (a > b ? a : b)

// ---------------------------------------------------------------------------------------------------------------------
// § 238 AO

/** Cents x hundredths of a percent x days of a 30-day month: whole numbers until the last rounding. */
const UNIT = 300_000
const cents = (units: number): Cents => Math.trunc(units / UNIT)

export interface Run {
  base: Cents
  from: IsoDate
  to: IsoDate
  /** Full months only. */
  months: number
  parts: { from: IsoDate; to: IsoDate; days: number; rate: number; cents: Cents }[]
  units: number
  cents: Cents
}

/** § 188 Abs. 2, 3 BGB: last day of the n-th month that begins with the start of a day. */
const monthEnd = (from: IsoDate, n: number): IsoDate => (dayOf(from) === 1 ? addDays(addMonths(from, n), -1) : addMonths(addDays(from, -1), n))

/** Interest on an amount that is already cut to 50 euro, `to` included; several rates are split by days of a 360-day year (§ 238 Abs. 1b AO). */
export function runInterest(base: Cents, from: IsoDate, to: IsoDate, rates: readonly Rate[] = FIXED): Run {
  let months = 0
  while (monthEnd(from, months + 1) <= to) months++
  const all = months * 30
  const daysUntil = (change: IsoDate) => Math.min(all, Math.max(0, (yearOf(change) - yearOf(from)) * 360 + (monthOf(change) - monthOf(from)) * 30 + 1 - Math.min(30, dayOf(from))))
  let done = 0
  const parts: Run['parts'] = []
  rates.forEach(({ from: since, rate }, i) => {
    const next = rates[i + 1]
    const days = (next ? daysUntil(next.from) : all) - done
    if (days <= 0) return
    done += days
    parts.push({ from: later(from, since), to: done === all ? monthEnd(from, months) : addDays(next!.from, -1), days, rate, cents: cents(base * rate * days) })
  })
  const units = sum(parts.map((p) => base * p.rate * p.days))
  return { base, from, to, months, parts, units, cents: cents(units) }
}

/** § 239 Abs. 2 Satz 1 AO: full euros in favour of the taxpayer. Positive is owed to the office, negative paid by it. */
const roundEuro = (units: number): Cents => Math.floor(units / (UNIT * 100)) * 100 || 0
/** § 239 Abs. 2 Satz 2 AO: nothing under ten euro. */
const fix = (rounded: Cents): Cents => (Math.abs(rounded) < 1_000 ? 0 : rounded)

/** Takes an amount out of payments in order of date, the latest first; what is earlier than the first payment has no date. */
function takeLatest(pool: Dated[], amount: Cents): Dated[] {
  const taken: Dated[] = []
  let rest = amount
  while (rest > 0) {
    const last = pool.findLastIndex((p) => p.amount > 0)
    if (last < 0) break
    const part = Math.min(rest, pool[last]!.amount)
    taken.push({ date: pool[last]!.date, amount: part })
    pool[last]!.amount -= part
    if (!pool[last]!.amount) pool.splice(last, 1)
    rest -= part
  }
  if (rest > 0) taken.push({ date: '', amount: rest })
  return taken
}
/** Cuts the total to 50 euro at the expense of the last pieces of the list. */
function cutLast(pieces: Dated[]): Dated[] {
  let drop = sum(pieces.map((p) => p.amount)) % STEP
  return pieces.toReversed().map((p) => {
    const off = Math.min(drop, p.amount)
    drop -= off
    return { ...p, amount: p.amount - off }
  }).toReversed().filter((p) => p.amount > 0)
}
/** Payments before the start of the interest all count from the start. */
function sinceStart(pieces: Dated[], start: IsoDate): Dated[] {
  const list: Dated[] = []
  for (const p of pieces) {
    const date = later(p.date, start)
    const same = list.find((l) => l.date === date)
    if (same) same.amount += p.amount
    else list.push({ date, amount: p.amount })
  }
  return list
}

// ---------------------------------------------------------------------------------------------------------------------
// § 233a AO

export interface SpecialPart {
  /** Effect on the tax, negative when it falls. */
  amount: Cents
  /** Year of the event or of the loss carried back (§ 233a Abs. 2a AO). */
  arose: number
}
export interface FullStep {
  /** Day the assessment takes effect. */
  effective: IsoDate
  /** Tax assessed less tax withheld. */
  target: Cents
  special: SpecialPart[]
}
export interface FullInput {
  taxYear: number
  farming: boolean
  /** Prepayments set before the interest period began. */
  prepayments: Cents
  /** The first assessment and its amendments, in order. */
  steps: FullStep[]
  payments: Dated[]
}
export interface FullLine {
  /** owed: additional payment. refund: interest for the taxpayer. dropped: earlier interest that falls away. */
  kind: 'owed' | 'refund' | 'dropped'
  run: Run
  cents: Cents
}
export interface FullPart {
  start: IsoDate
  arose: number | null
  amount: Cents
  lines: FullLine[]
  cents: Cents
}
export interface FullStepResult {
  effective: IsoDate
  before: Cents
  target: Cents
  parts: FullPart[]
  /** Interest of the assessment before, which this one goes on from (§ 233a Abs. 5 Satz 3 AO). */
  carried: Cents
  /** Sum before rounding, cents cut off. */
  total: Cents
  fixed: Cents
  /** § 233a Abs. 8 AO: to be waived for voluntary payments. */
  waived: Cents
}

/** § 233a Abs. 2a AO: always 15 months, the longer periods for 2020 to 2024 only change Abs. 2 (Art. 97 § 36 Abs. 3 Nr. 7, 8 EGAO). */
export const eventStart = (arose: number): IsoDate => makeDate(arose + 2, 4, 1)

/** § 233a AO with amendments, parts with their own start and the order of payments (AEAO zu § 233a Nr. 14 to 59, 70.1). */
export function fullInterest(input: FullInput): FullStepResult[] {
  const regular = interestStart(input.taxYear, input.farming)
  const all = input.payments.map((p) => ({ ...p })).sort((a, b) => a.date.localeCompare(b.date))
  let pool: Dated[] = []
  let charged: { amount: Cents; from: IsoDate; to: IsoDate }[] = []
  let before = input.prepayments
  let carried = 0

  return input.steps.map((step, index) => {
    const known = index ? input.steps[index - 1]!.effective : ''
    pool = [...pool, ...all.filter((p) => p.date <= step.effective && p.date > known)]
    const received = sum(pool.map((p) => p.amount))
    const voluntary = received > before ? takeLatest(pool, received - before) : []

    const parts = splitParts(step.target - before, step.special, regular)
    let target = before
    const result = parts.map(({ start, arose, amount }): FullPart => {
      target += amount
      const lines: FullLine[] = []
      const add = (kind: FullLine['kind'], base: Cents, from: IsoDate, to: IsoDate) => {
        const run = runInterest(base, from, to, INTEREST_RATES)
        if (run.units) lines.push({ kind, run, cents: kind === 'owed' ? run.cents : -run.cents })
      }
      if (amount > 0) {
        add('owed', cut(amount), start, step.effective)
        if (start <= step.effective) charged.push({ amount, from: start, to: step.effective })
      } else {
        const refund = Math.min(-amount, Math.max(0, sum(pool.map((p) => p.amount)) - target))
        for (const p of sinceStart(cutLast(takeLatest(pool, refund)), start)) add('refund', p.amount, p.date, step.effective)
        let fall = -amount
        charged = charged.sort((a, b) => a.from.localeCompare(b.from) || b.to.localeCompare(a.to)).map((c) => {
          const left = Math.max(0, c.amount - fall)
          fall = Math.max(0, fall - c.amount)
          add('dropped', cut(c.amount) - cut(left), later(c.from, start), c.to)
          return { ...c, amount: left }
        }).filter((c) => c.amount > 0)
      }
      return { start, arose, amount, lines, cents: sum(lines.map((l) => l.cents)) }
    })

    const waived = waive(step.target - before, voluntary, regular, step.effective)
    // What stays with the office: voluntary payments first, the rest was refunded on paper only and counts as paid today.
    let missing = Math.min(received, step.target) - sum(pool.map((p) => p.amount))
    for (const p of voluntary.toReversed()) {
      const part = Math.min(missing, p.amount)
      if (part > 0) pool.push({ date: p.date, amount: part })
      missing -= Math.max(0, part)
    }
    if (missing > 0) pool.push({ date: step.effective, amount: missing })
    if (missing < 0) takeLatest(pool, -missing)
    pool.sort((a, b) => a.date.localeCompare(b.date))

    const units = carried * UNIT + sum(result.flatMap((p) => p.lines).map((l) => (l.kind === 'owed' ? l.run.units : -l.run.units)))
    const out = { effective: step.effective, before, target: step.target, parts: result, carried, total: cents(units), fixed: fix(roundEuro(units)), waived: Math.min(waived, Math.max(0, fix(roundEuro(units)))) }
    carried = roundEuro(units)
    before = step.target
    return out
  })
}

/** § 233a Abs. 7 Satz 1 AO: one part for every start, the oldest first. */
function splitParts(difference: Cents, special: SpecialPart[], regular: IsoDate) {
  const parts = [{ start: regular, arose: null as number | null, amount: difference - sum(special.map((s) => s.amount)) }]
  for (const s of special) {
    const start = eventStart(s.arose)
    const same = parts.find((p) => p.start === start)
    if (same) same.amount += s.amount
    else parts.push({ start, arose: s.arose, amount: s.amount })
  }
  return parts.filter((p) => p.amount !== 0).sort((a, b) => a.start.localeCompare(b.start))
}

/** § 233a Abs. 8 AO, AEAO zu § 233a Nr. 70.1.2 */
function waive(difference: Cents, voluntary: Dated[], start: IsoDate, effective: IsoDate): Cents {
  const pool = voluntary.map((p) => ({ ...p })).sort((a, b) => a.date.localeCompare(b.date))
  const usable = Math.min(Math.max(0, difference), sum(pool.map((p) => p.amount)))
  const units = sum(sinceStart(cutLast(takeLatest(pool, usable)), start).map((p) => runInterest(p.amount, p.date, effective, INTEREST_RATES).units))
  return Math.abs(fix(roundEuro(-units)))
}

// ---------------------------------------------------------------------------------------------------------------------
// §§ 234 to 237 AO

export interface ClaimResult {
  start: IsoDate
  lines: { run: Run; cents: Cents }[]
  /** Interest under § 233a AO for the same time. */
  credited: Cents
  total: Cents
  fixed: Cents
}
function claim(start: IsoDate, runs: Run[], credited: Cents, sign: 1 | -1): ClaimResult {
  const units = sign * Math.max(0, sum(runs.map((r) => r.units)) - credited * UNIT)
  return { start, lines: runs.map((run) => ({ run, cents: sign * run.cents || 0 })), credited, total: cents(units) || 0, fixed: fix(roundEuro(units)) }
}

/** § 234 AO with deferral from the due date, § 235 Abs. 2 Satz 2 AO: the day after the last day of payment (§ 108 Abs. 3 AO). */
export const dayAfterDue = (due: IsoDate, place: Place): IsoDate => addDays(nextWorkday(due, place), 1)

/** §§ 234, 235 AO: one claim, paid at once or in instalments. With a place the ends move to the next working day (deferral). */
export function claimInterest(input: { start: IsoDate; instalments: Dated[]; credited?: Cents; place?: Place }): ClaimResult {
  const { start, place } = input
  const list = cutLast(input.instalments.toSorted((a, b) => a.date.localeCompare(b.date)))
  return claim(start, list.map((p) => runInterest(p.amount, start, place ? nextWorkday(p.date, place) : p.date)), input.credited ?? 0, 1)
}

/** § 236 AO: `payments` are those that are refunded. The rounding goes to the one with the shortest term (AEAO zu § 236 Nr. 3). */
export function litigationInterest(input: { pending: IsoDate; refunded: IsoDate; payments: Dated[]; credited?: Cents }): ClaimResult {
  const list = sinceStart(cutLast(input.payments.toSorted((a, b) => a.date.localeCompare(b.date))), input.pending)
  return claim(input.pending, list.map((p) => runInterest(p.amount, p.date, input.refunded)), input.credited ?? 0, -1)
}

/** § 237 Abs. 2 AO, AEAO zu § 237 Nr. 6 */
export function suspensionInterest(input: { amount: Cents; objection: IsoDate; due: IsoDate; effectiveFrom?: IsoDate | null; end: IsoDate; credited?: Cents }): ClaimResult {
  const start = later(later(input.objection, input.due), input.effectiveFrom ?? '')
  return claim(start, [runInterest(cut(input.amount), start, input.end)], input.credited ?? 0, 1)
}

// ---------------------------------------------------------------------------------------------------------------------
// § 240 AO

export interface LateChargeInput {
  amount: Cents
  due: IsoDate
  /** Day the return came in when that was after the due date (§ 240 Abs. 1 Satz 3 AO). */
  filed?: IsoDate | null
  payments: Dated[]
  /** What is still open counts until this day. */
  asOf: IsoDate
  place: Place
  cash?: boolean
}
export interface LateChargeResult {
  /** Last day to pay. */
  due: IsoDate
  months: number
  steps: { month: number; open: Cents; base: Cents; charge: Cents }[]
  charge: Cents
}
/** 1 % per started month on what was open in it, cut to 50 euro. */
export function lateCharge(input: LateChargeInput): LateChargeResult {
  const due = nextWorkday(input.due, input.place)
  const from = input.filed && input.filed > due ? input.filed : due
  const paid = sum(input.payments.map((p) => p.amount))
  const all = [...input.payments, ...(paid < input.amount ? [{ date: input.asOf, amount: input.amount - paid }] : [])]
  const late = all.map((p) => ({ amount: p.amount, months: latePaymentCharge(p.amount, from, p.date, input.place, input.cash).months }))
  const months = Math.max(0, ...late.map((p) => p.months))
  const steps = Array.from({ length: months }, (_, i) => {
    const open = Math.min(input.amount, sum(late.filter((p) => p.months > i).map((p) => p.amount)))
    return { month: i + 1, open, base: cut(open), charge: cut(open) / 100 }
  })
  return { due: from, months, steps, charge: sum(steps.map((s) => s.charge)) }
}

// ---------------------------------------------------------------------------------------------------------------------
// § 152 AO

export type LateFeeKind = 'annual' | 'base' | 'income' | 'event' | 'periodic'
export interface LateFeeInput {
  /** annual: ESt, KSt, GewSt, USt. base: Messbetrag, Zerlegung. income: Feststellung. event: § 48a, § 50a EStG, KapESt. periodic: monthly, quarterly. */
  kind: LateFeeKind
  place: Place
  taxYear?: number
  advised?: boolean
  farming?: boolean
  /** Due date of a registration (event, periodic). */
  due?: IsoDate
  /** § 149 Abs. 4 AO: the office asked for the return early. */
  ordered?: IsoDate | null
  /** § 109 AO */
  extended?: IsoDate | null
  /** § 152 Abs. 5 Satz 3 AO: day in the first request after the deadline. */
  requested?: IsoDate | null
  filed: IsoDate | null
  /** Day the assessment took effect when no return came (§ 152 Abs. 9 AO). */
  effective?: IsoDate | null
  tax?: Cents
  /** Prepayments set and tax withheld. */
  credited?: Cents
  income?: Cents
}
export interface LateFeeResult {
  deadline: IsoDate
  deadlineLaw: string
  mandatoryAfter: IsoDate | null
  duty: 'none' | 'discretion' | 'mandatory'
  reasons: string[]
  months: number
  /** Exact amount per month before rounding, for display cut to cents. */
  perMonth: Cents | null
  /** null: the office decides on the amount (§ 152 Abs. 8 AO). */
  fee: Cents | null
}
export const LATE_FEE_MAX = 2_500_000

export function lateFee(input: LateFeeInput): LateFeeResult {
  const { kind, place, taxYear = 0, advised = false, farming = false, tax = 0, credited = 0, income = 0 } = input
  const yearly = kind === 'annual' || kind === 'base' || kind === 'income'
  const regular = yearly ? annualReturn(taxYear, { advised, farming }, place) : { due: nextWorkday(input.due!, place), law: kind === 'event' ? '§ 48a Abs. 1, § 50a Abs. 5, § 44 Abs. 1 EStG' : 'gesetzlicher Anmeldetermin' }
  const [deadline, deadlineLaw] = input.requested ? [nextWorkday(input.requested, place), '§ 152 Abs. 5 Satz 3 AO'] : input.extended ? [nextWorkday(input.extended, place), '§ 109 AO'] : input.ordered && advised ? [nextWorkday(input.ordered, place), '§ 149 Abs. 4 AO'] : [regular.due, regular.law]
  const mandatoryAfter = !yearly ? null : input.ordered && advised ? nextWorkday(input.ordered, place) : lateFeeMandatoryAfter(taxYear, farming, place)
  const end = input.filed ?? input.effective ?? deadline
  const months = end > deadline ? startedMonths(deadline, end) : 0
  if (!months) return { deadline, deadlineLaw, mandatoryAfter, duty: 'none', reasons: ['Die Frist ist eingehalten. Ein Verspätungszuschlag darf nicht festgesetzt werden.'], months, perMonth: 0, fee: 0 }

  const reasons: string[] = []
  const except = (when: boolean, text: string) => when && reasons.push(text)
  if (mandatoryAfter && end > mandatoryAfter) {
    except(Boolean(input.extended), 'Das Finanzamt hat die Frist verlängert (§ 152 Abs. 3 Nr. 1 AO).')
    except(kind === 'annual' && tax <= 0, 'Die Steuer ist auf null oder negativ festgesetzt (§ 152 Abs. 3 Nr. 2 AO).')
    except(kind === 'annual' && tax > 0 && tax <= credited, 'Die Steuer ist nicht höher als Vorauszahlungen und Abzugsbeträge (§ 152 Abs. 3 Nr. 3 AO).')
  }
  const mandatory = Boolean(mandatoryAfter && end > mandatoryAfter && !reasons.length)
  if (mandatory) reasons.push(input.ordered && advised ? 'Die Erklärung war vorab angefordert (§ 152 Abs. 2 Nr. 3 AO).' : `Die Erklärung kam nach der Grenze des § 152 Abs. 2 Nr. ${farming ? 2 : 1} AO.`)
  else if (!reasons.length) reasons.push(mandatoryAfter ? 'Die Grenze des § 152 Abs. 2 AO ist noch nicht erreicht.' : 'Für diese Anmeldung gibt es keinen festen Zuschlag von Amts wegen (§ 152 Abs. 1 AO).')

  // hundred-thousandths of the base and the least amount for every started month
  const [base, share, least] = kind === 'annual' ? [tax - credited, 250, 2_500] : kind === 'event' ? [tax, 250, 1_000] : kind === 'income' ? [income, 62.5, 2_500] : [0, 0, 2_500]
  const part = (count: number) => Math.max(least * count, mulDiv(Math.max(0, base), share * 10 * count, 1_000_000, 'down'))
  const fee = kind === 'periodic' ? null : Math.min(LATE_FEE_MAX, Math.floor(part(months) / 100) * 100)
  return { deadline, deadlineLaw, mandatoryAfter, duty: mandatory ? 'mandatory' : 'discretion', reasons, months, perMonth: fee === null ? null : part(1), fee }
}
