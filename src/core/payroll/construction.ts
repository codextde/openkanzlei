import { addMonths, type IsoDate } from '../dates.ts'
import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import { type Construction, type ConstructionSettings, type Fund, fundData, fundRates, type Part, parts, type Region, type Staff, winterMoney } from './constructionRates.ts'
import { bonusPercent, type HolidayAccount, holidayLaw, type HolidayMonth, holidayPay, refundPercent, settledPay, splitHolidayPay } from './constructionHoliday.ts'
import { halfCovered, painterPay, type PainterNow } from './constructionPainter.ts'
import type { LineInput } from './lines.ts'
import type { MonthDays } from './month.ts'
import { yearParams } from './params.ts'
import { weekHours } from './kinds.ts'
import type { EmployeeRecord } from './record.ts'
import { isConversion, line, type PayLine } from './slip.ts'
import { standardWageType } from './wagetypes.ts'

/** Construction pay of one person in one month: what the fund and the levy need. */
export interface ConstructionInput {
  settings: ConstructionSettings
  /** Agreed unpaid leave of more than 14 days counts as time away (§ 8 Nr. 2.3 BRTV). */
  longUnpaid: boolean
  /** Holiday account up to the month before; null when the fund pays no holiday through this program. */
  holiday: HolidayAccount | null
  /** First day of partial retirement, once it is agreed. */
  retires: IsoDate | null
}
/** What a month reports to the fund, stored with the slip. */
export interface FundMonth extends HolidayMonth {
  fund: Fund
  region: Region
  staff: Exclude<Staff, 'none'> | 'trainee'
  wageGroup: string | null
  number: string | null
  /** Paid hours behind the gross pay, without holiday and short-time work. */
  hours: number
  /** The employment covers the whole month. */
  whole: boolean
  levyBase: Cents
}

type Person = Pick<EmployeeRecord, 'kind' | 'birthDate' | 'disability' | 'payKind' | 'salary' | 'week'> & { construction?: Construction | null }
export type Role = FundMonth['staff'] | null
/** Part a person takes in the fund; null: none, 'open': nobody has said yet. */
export function roleOf(e: Person): Role | 'open' {
  if (e.kind === 'trainee') return 'trainee'
  if (e.kind === 'owner' || e.kind === 'intern' || e.kind === 'official') return null
  if (!e.construction) return 'open'
  return e.construction.staff === 'none' ? null : e.construction.staff
}
/** Severely disabled in the sense of the law: degree of 50 and more, not only treated as equal. */
export const isSevere = (e: Pick<EmployeeRecord, 'disability'>, month: string) => Boolean(e.disability && e.disability.degree >= 50 && (!e.disability.until || e.disability.until >= `${month}-01`))
/** Under 18 on 1 January: holiday pay is the usual pay (§ 8 Nr. 11 BRTV). */
export const isYouth = (e: Pick<EmployeeRecord, 'birthDate'>, year: number) => Boolean(e.birthDate && e.birthDate > `${year - 18}-01-01`)

/** Beschäftigungstage: 30 for a full month, otherwise calendar days; fewer than five days a week count in proportion (§ 8 Nr. 2 BRTV). */
export function employmentDays(e: Pick<EmployeeRecord, 'week'>, d: MonthDays, longUnpaid: boolean): number {
  const away = (state: 'unexcused' | 'unpaid' | 'parental') => d.states[state]?.calendar ?? 0
  const parental = away('parental') === d.calendar ? d.calendar : 0
  if (parental) return 0
  const days = (d.whole ? 30 : d.calendar) - away('unexcused') - (longUnpaid ? away('unpaid') : 0)
  return round((Math.max(0, days) * Math.min(5, e.week.filter((h) => h > 0).length)) / 5)
}

/** Gross pay that counts for the fund or the levy: taxable pay and flat taxed minijobs, without what § 40 EStG taxes flat. */
export function fundGross(lines: PayLine[], without: string[], withConverted = false): Cents {
  return lines.reduce((n, l) => {
    if (without.includes(l.nr)) return n
    if (l.kind === 'earning' || l.kind === 'benefit') return l.tax === 'laufend' || l.tax === 'sonstig' || /^10[56]\d$/.test(l.nr) ? n + l.amount : n
    if (l.kind === 'employer') return l.tax === 'laufend' ? n + l.amount : n
    return !withConverted && isConversion(l) && l.tax === 'frei' ? n - l.amount : n
  }, 0)
}

/** Holiday pay in place of the usual pay for the days of leave. */
export function holidayLines(i: LineInput, warnings: string[]): { lines: PayLine[]; hours: number; pay: ReturnType<typeof holidayPay> | null } {
  const account = i.construction?.holiday
  const away = i.days.states.vacation
  if (!account || !away?.workdays) return { lines: [], hours: 0, pay: null }
  const fund = i.construction!.settings.fund as Fund
  const push = (base: Cents, extra: Cents, how: string[]) => [
    line(standardWageType('1500'), base, how, { quantity: away.workdays, unit: 'day' }),
    line(standardWageType('1501'), extra, [`${bonusPercent(fund)} % des Urlaubsentgelts (${fund === 'bau' ? '§ 8 Nr. 4.1 BRTV' : holidayLaw(fund)})`]),
  ]
  if (fund === 'maler') {
    const now = painterNow(i.employee, i.month)
    const p = painterPay(account, away.workdays, round(away.hours * hourly(i.employee)))
    if (p.missing) warnings.push(`Das Konto bei der Malerkasse reicht für ${p.days} von ${away.workdays} Urlaubstagen. Für die übrigen wird nichts gezahlt. Bitte die Vorträge prüfen oder die Tage als unbezahlt erfassen.`)
    else if (!halfCovered(account, now)) warnings.push('Der erste Urlaub im Jahr setzt voraus, dass das Konto bei der Malerkasse den halben Jahresurlaub deckt.')
    return { lines: p.pay ? push(p.pay, percentOf(p.pay, bonusPercent(fund)), p.how) : [], hours: away.hours, pay: p }
  }
  if (fund === 'bau' && isYouth(i.employee, account.year)) {
    const rate = hourly(i.employee)
    const base = round(away.hours * rate)
    return { lines: push(base, percentOf(base, 25), [`Unter 18 Jahren gilt der Durchschnitt der letzten 13 Wochen: ${away.hours.toLocaleString('de-DE')} Stunden × ${formatEuro(rate)}`]), hours: away.hours, pay: { days: away.workdays, pay: base + percentOf(base, 25), fromLast: 0, payFromLast: 0, missing: 0, how: [] } }
  }
  const pay = holidayPay(account, away.workdays)
  if (pay.missing) warnings.push(`Das Urlaubskonto reicht für ${pay.days} von ${away.workdays} Urlaubstagen. Für die übrigen wird nichts gezahlt. Bitte die Vorträge prüfen oder die Tage als unbezahlt erfassen.`)
  const { base, extra } = splitHolidayPay(pay.pay, fund)
  return { lines: pay.pay ? push(base, extra, [...pay.how, fund === 'bau' ? 'Davon vier Fünftel Urlaubsentgelt, ein Fünftel zusätzliches Urlaubsgeld' : `Davon ${formatEuro(base)} Urlaubsentgelt und ${bonusPercent(fund)} % davon als zusätzliches Urlaubsgeld`]) : [], hours: away.hours, pay }
}
const hourly = (e: Person): Cents => (e.payKind === 'hourly' ? e.salary : weekHours(e) ? round(e.salary / (weekHours(e) * 4.35)) : 0)
/** Painters: percentage, days and usual pay of a day at this time. */
export function painterNow(e: Person, month: string): PainterNow {
  const days = e.week.filter((h) => h > 0).length
  return { severe: isSevere(e, month), entitled: e.construction?.holidayDays ?? 25, day: days ? round((hourly(e) * weekHours(e)) / days) : 0 }
}

/** Leave that could not be taken before partial retirement: the employer pays it out, the fund refunds it (§ 8 Nr. 12.1 BRTV, § 12 Abs. 1 VTV). The leave taken in the same month comes first. */
export function settledLines(i: LineInput, taken: ReturnType<typeof holidayLines>['pay'], warnings: string[]): { lines: PayLine[]; settled?: FundMonth['settled'] } {
  const days = i.entries.filter((m) => m.nr === '1502').reduce((n, m) => n + (m.quantity ?? 0), 0)
  if (!days) return { lines: [] }
  const c = i.construction
  if (c?.settings.fund !== 'bau' || !c.holiday || !c.retires || ![0, -1].some((n) => addMonths(c.retires!, n).startsWith(i.month))) {
    warnings.push('Urlaub zahlt der Betrieb nur zum Beginn einer Altersteilzeit aus: im letzten Monat davor oder in ihrem ersten Monat, für gewerbliche Arbeitnehmer mit Urlaubskonto bei SOKA-BAU (§ 8 Nr. 12.1 BRTV). Die Abgeltung ist nicht gerechnet.')
    return { lines: [] }
  }
  const before = taken ?? { days: 0, pay: 0, fromLast: 0, payFromLast: 0, missing: 0 }
  const all = holidayPay(c.holiday, before.days + before.missing + days)
  const p = { ...all, days: all.days - before.days, pay: all.pay - before.pay, fromLast: all.fromLast - before.fromLast, payFromLast: all.payFromLast - before.payFromLast }
  if (p.days < days) warnings.push(`Das Urlaubskonto reicht für ${p.days} von ${days} Urlaubstagen, die abgegolten werden sollen. Für die übrigen wird nichts gezahlt.`)
  const paid = settledPay(c.holiday, p)
  if (!paid) return { lines: [] }
  const how = [`Urlaubsvergütung für ${p.days} Tage: ${formatEuro(p.pay)}`, `Bei einer Abgeltung zählen 12,5 statt 14,25 % vom Bruttolohn, schwerbehindert 14,6 statt 16,63 % (§ 8 Nr. 6.2 BRTV): ${formatEuro(paid)}`]
  return { lines: [line(standardWageType('1502'), paid, how, { quantity: p.days, unit: 'day' })], settled: { days: p.days, pay: p.pay, fromLast: p.fromLast, payFromLast: p.payFromLast, paid } }
}

const winterTypes: Record<string, { rate: Cents; name: string; months: string[] }> = {
  1530: { rate: winterMoney.mehraufwand, name: 'Mehraufwands-Wintergeld', months: Object.keys(winterMoney.stunden) },
  1531: { rate: winterMoney.zuschuss, name: 'Zuschuss-Wintergeld', months: ['12', '01', '02', '03'] },
}
/** Mehraufwands- and Zuschuss-Wintergeld (§ 102 SGB III): hours are entered, the money is free of tax and contributions. */
export function winterLines(i: LineInput, warnings: string[]): PayLine[] {
  const month = i.month.slice(5)
  const skip = (text: string): PayLine[] => {
    warnings.push(text)
    return []
  }
  return Object.entries(winterTypes).flatMap(([nr, w]) => {
    const hours = i.entries.filter((m) => m.nr === nr).reduce((n, m) => n + (m.quantity ?? 0), 0)
    if (hours <= 0) return []
    if (!w.months.includes(month)) return skip(nr === '1530' ? 'Mehraufwands-Wintergeld gibt es nur vom 15. Dezember bis Ende Februar.' : 'Zuschuss-Wintergeld gibt es nur von Dezember bis März.')
    if (i.employee.construction?.staff !== 'worker') return skip(`${w.name} gibt es nur für gewerbliche Arbeitnehmer im Baugewerbe.`)
    const limit = nr === '1530' ? winterMoney.stunden[month]! : Infinity
    if (hours > limit) warnings.push(`Mehraufwands-Wintergeld: Höchstens ${limit} Stunden zählen im Monat, erfasst sind ${hours.toLocaleString('de-DE')}.`)
    const counted = Math.min(hours, limit)
    const amount = round(counted * w.rate)
    return [line(standardWageType(nr), amount, [`${counted.toLocaleString('de-DE')} Stunden × ${formatEuro(w.rate)}, steuer- und beitragsfrei, die Agentur für Arbeit erstattet es`], { quantity: counted, rate: w.rate, unit: 'hour' })]
  })
}

/** Contributions, levy and the refund of holiday pay; needs all other lines of the month. */
export function fundLines(i: LineInput, lines: PayLine[], short: { nr: string; hours: number } | null, holiday: ReturnType<typeof holidayLines>, settled: FundMonth['settled'], warnings: string[]): { lines: PayLine[]; month: FundMonth | null } {
  const c = i.construction
  const e = i.employee
  const none = { lines: [], month: null }
  if (!c || c.settings.fund === 'none' || !i.days.calendar) return none
  const role = roleOf(e)
  if (role === 'open') warnings.push('Für die Sozialkasse fehlt die Angabe, ob die Person gewerblich oder angestellt ist. Beiträge sind nicht gerechnet.')
  if (!role || role === 'open') return none
  const { settings: s } = c
  const fund = fundData(c.settings.fund)
  const rates = fundRates(s, i.month)!
  if (role === 'worker' && fund.brief && !rates.worker.length) warnings.push(`Für die ${fund.name} fehlt der Beitragssatz. Die Kasse nennt ihn nur in ihrem Schreiben: Bitte als eigenen Satz in den Lohn-Einstellungen eintragen.`)
  if (role === 'worker' && s.fund === 'maler' && !e.construction?.holidayDays) warnings.push('Die Urlaubstage laut Malerkasse fehlen beim Mitarbeiter. Gerechnet ist mit 25 Tagen und 9,5 %.')
  const result: PayLine[] = []
  const employer = (nr: Part, amount: Cents, how: string[]) => void (amount && result.push(line(standardWageType(nr), amount, how)))
  const percent = (nr: Part, base: Cents, rate: number, own = false) => employer(nr, percentOf(base, rate), [`${parts[nr]}: ${number(rate)} % von ${formatEuro(base)}${own ? ', eigener Satz aus den Einstellungen' : ''}`])

  let base = fundGross(lines, fund.ohne, fund.umgewandelt)
  let levyBase = 0
  // The Malerkasse takes the pension part only up to the ceiling of the pension insurance.
  const pensionLimit = s.fund === 'maler' ? yearParams(Number(i.month.slice(0, 4))).grenzen.rvAlvMonat : Infinity
  if (role === 'worker') {
    levyBase = fundGross(lines, fund.umlageOhne)
    if (rates.levy.employer || rates.levy.employee) {
      let kept = percentOf(levyBase, rates.levy.employee)
      if (s.levyByEmployer && kept) {
        // The part the employer bears is pay itself and counts for the levy too.
        kept = round((levyBase * rates.levy.employee) / (100 - rates.levy.employee))
        result.push(line(standardWageType('1545'), kept, ['Der Arbeitgeber übernimmt den Anteil des Mitarbeiters: steuer- und beitragspflichtiger Lohn']))
        levyBase += kept
        base += kept
      }
      percent('5210', levyBase, rates.levy.employer)
      if (kept) result.push(line(standardWageType('5220'), kept, [`${number(rates.levy.employee)} % von ${formatEuro(levyBase)} (§ 3 WinterbeschV), mindert Steuer und Sozialversicherung nicht`]))
    }
    for (const r of rates.worker) percent(r.nr, r.nr === '5202' ? Math.min(base, pensionLimit) : base, r.percent, r.own)
  }
  if (role === 'clerk' && e.kind !== 'minijob' && e.kind !== 'shortterm') {
    const resting = (i.days.states.unpaid?.workdays ?? 0) + (i.days.states.parental?.workdays ?? 0)
    const worked = Object.values(i.days.states).reduce((n, d) => n + d.workdays, 0) - resting
    const whole = i.days.whole && !resting
    for (const r of rates.clerk) employer(r.nr, whole ? r.amount : Math.min(r.amount, round((r.amount * worked) / 20)), [whole ? `Fester Beitrag im Monat für Angestellte: ${parts[r.nr]}` : `${parts[r.nr]}: ${worked} Arbeitstage × ein Zwanzigstel von ${formatEuro(r.amount)}`])
    for (const r of rates.clerkPercent) percent(r.nr, Math.min(base, pensionLimit), r.percent)
  }
  const given = holiday.pay && role === 'worker' ? holiday.pay : null
  const surcharge = refundPercent(s.fund as Fund, i.month)
  const paid = holiday.lines.reduce((n, l) => n + l.amount, 0)
  if (given && paid) result.push(line(standardWageType('5240'), -(paid + percentOf(paid, surcharge)), [`Die Kasse erstattet die gezahlte Urlaubsvergütung${surcharge ? ` und ${surcharge} % für Sozialaufwand` : ''}${s.fund === 'bau' ? ' und verrechnet sie mit den Beiträgen' : ''}`]))
  if (settled) result.push(line(standardWageType('5240'), -settled.paid, ['Die Kasse erstattet die Urlaubsabgeltung vor der Altersteilzeit und verrechnet sie mit den Beiträgen (§ 12 Abs. 1 VTV)']))

  const lost = (nr: string) => (short?.nr === nr ? short.hours : 0)
  return {
    lines: result,
    month: {
      fund: s.fund as Fund, region: s.region, staff: role, wageGroup: e.construction?.wageGroup ?? null, number: e.construction?.number ?? null, severe: isSevere(e, i.month),
      gross: base, levyBase, hours: paidHours(i, lines, holiday.hours, short?.hours ?? 0), rate: hourly(e), days: employmentDays(e, i.days, c.longUnpaid), whole: i.days.whole,
      vacation: given ? { days: given.days, pay: given.pay, fromLast: given.fromLast, payFromLast: given.payFromLast } : { days: i.days.vacation, pay: 0, fromLast: 0, payFromLast: 0 },
      ...(settled ? { settled } : {}),
      lost: { sick: i.days.states.sickPay?.hours ?? 0, short: lost('6000'), season: lost('6001') },
      ...(s.fund === 'maler' && role === 'worker' ? { entitled: e.construction?.holidayDays ?? 25, away: { sick: i.days.states.sickPay?.weekdays ?? 0, maternity: i.days.states.maternity?.weekdays ?? 0 } } : {}),
    },
  }
}
const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 3 })
/** Paid hours with overtime, sickness and public holidays, without leave and short-time work (§ 6 Abs. 1 VTV). */
function paidHours(i: LineInput, lines: PayLine[], vacation: number, short: number): number {
  const entered = lines.filter((l) => l.kind === 'earning' && l.unit === 'hour' && l.percent === 100 && !['1082', '1340'].includes(l.nr)).reduce((n, l) => n + (l.quantity ?? 0), 0)
  const planned = i.employee.payKind === 'salary' ? Math.max(0, i.days.paidHours - vacation - short) : 0
  return round(entered + planned, 2)
}
