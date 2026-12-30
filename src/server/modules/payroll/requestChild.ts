import { addDays, diffDays, endOfMonth, formatDate, type IsoDate, weekday } from '../../../core/dates.ts'
import { formatEuro as euro } from '../../../core/money.ts'
import type { MonthAbsence } from '../../../core/payroll/month.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import { requestKind } from '../../../core/payroll/requestKinds.ts'
import type { Fiction } from './compute.ts'
import { amounts, before, monthOf, withConversion } from './requestAmounts.ts'
import { accidentFields, accidentGaps, accidentPays, accidentValues, noInsurer, real, toAccident } from './requestBenefits.ts'
import { unknownBefore } from './requestMonths.ts'
import { type Part, type SheetInput, yes } from './requestParts.ts'
import { kids, lastYear } from './requestPay.ts'

/** 02 and 23: days off for a sick or injured child (Verfahrensbeschreibung EEL 3.9). */
type Span = { start: IsoDate; end: IsoDate }
const overlap = (x: Span, y: Span) => Math.max(0, diffDays(x.start > y.start ? x.start : y.start, x.end < y.end ? x.end : y.end) + 1)
/** The days the employer does not pay. */
const open = (x: MonthAbsence): Span => ({ start: x.paidUntil && x.paidUntil >= x.start ? addDays(x.paidUntil, 1) : x.start, end: x.end })
const workdaysOf = (e: EmployeeRecord, x: Span): IsoDate[] => {
  const list: IsoDate[] = []
  for (let d = x.start; d <= x.end; d = addDays(d, 1)) if (e.week[weekday(d) - 1]!) list.push(d)
  return list
}
/** Days paid in the same year before for the same child, when the absences name the child. */
function paidBefore(i: SheetInput, e: EmployeeRecord, own: MonthAbsence | undefined): number | null {
  const earlier = i.absences.filter((x) => x.kind === 'childSick' && x.start < i.start && x.end >= `${i.start.slice(0, 4)}-01-01` && x !== own)
  if (!own?.sameRef || earlier.some((x) => !x.sameRef)) return null
  return earlier.filter((x) => x.sameRef === own.sameRef && x.paidUntil).reduce((n, x) => n + workdaysOf(e, { start: x.start, end: x.paidUntil! }).filter((d) => d.startsWith(i.start.slice(0, 4))).length, 0)
}

export function childSick(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.end))
  const a = i.answers
  const accident = i.kind === 'childInjury'
  const direct = accident && accidentPays(e, a)
  const kind = requestKind('childSick').questions.find((q) => q.key === 'paidLeave')!.options!
  const leave = { start: i.start, end: i.end }
  const away = i.absences.filter((x) => x.kind === 'childSick')
  const own = away.find((x) => overlap(x, leave))
  const months: string[] = []
  for (let m = monthOf(i.start); m <= monthOf(i.end); m = before(m, -1)) months.push(m)
  // A first day with work and full pay is no day off.
  const days = workdaysOf(e, leave).filter((d) => !(a.workedFirstDay && d === i.start))
  const entered = own?.paidUntil ? days.filter((d) => d <= own.paidUntil!).length : 0
  const claim = Number(a.paidLeave ?? 0)
  const paidDays = claim === 4 ? days.length : claim === 0 ? Number(a.paidDays ?? entered) : 0
  const lost = { gross: 0, net: 0, extra: accident ? Number(a.lostExtra ?? 0) : 0 }
  for (const m of claim === 4 ? [] : months) {
    const month = { start: `${m}-01`, end: endOfMonth(`${m}-01`) }
    const all = away.reduce((n, x) => n + overlap(open(x), month), 0)
    if (!all || !i.person.known.has(m)) continue
    const rule: Fiction = { lines: withConversion, ordinary: true }
    const [with1, with2] = [amounts(i, m, { ...rule, paid: (x) => x.kind === 'childSick' }), amounts(i, m, rule)]
    const part = away.reduce((n, x) => {
      const off = open(x)
      return n + overlap({ start: off.start > i.start ? off.start : i.start, end: off.end < i.end ? off.end : i.end }, month)
    }, 0)
    lost.gross += Math.round((with1.gross - with2.gross) * (part / all))
    lost.net += Math.round((with1.net - with2.net) * (part / all))
  }
  const found = lastYear(i, before(monthOf(i.start), 1)).some((s) => s.sv.once.rvAlv + s.sv.once.kv > 0)
  const once = a.once ? a.once === 'J' : found
  const yearly = a.paidDaysYear === null || a.paidDaysYear === undefined ? paidBefore(i, e, own) : Number(a.paidDaysYear)
  const end = e.end && e.end <= i.end ? e.end : null
  const unsure = claim === 4 ? null : own && open(own).start > own.end
  return {
    until: 'Mit der Abrechnung des Monats',
    fields: [
      ...(accident ? accidentFields(i, direct) : []), ['Beschäftigung endet zum', end && formatDate(end)], ['Freigestellt vom', formatDate(i.start)], ['Freigestellt bis', formatDate(i.end)], ['Am ersten Tag gearbeitet und voll bezahlt', yes(a.workedFirstDay)], ['Arbeitstage', days.length],
      ['Anspruch auf bezahlte Freistellung', a.paidLeave !== undefined && a.paidLeave !== null && `${a.paidLeave} ${kind[String(a.paidLeave)]}`], ['Bezahlte Arbeitstage im Zeitraum', claim === 0 && paidDays], ['Bezahlte Tage vorher im Kalenderjahr', yearly === null ? null : String(yearly)],
      ['Ausgefallenes Brutto', claim !== 4 && euro(lost.gross)], ['Ausgefallenes Netto', claim !== 4 && euro(lost.net)], ['Ausgefallene steuer- und beitragsfreie Zuschläge', accident && euro(lost.extra)],
      ['Einmalzahlungen in zwölf Monaten', yes(once)], ['Kinder unter 25', kids(e, i.start)],
    ],
    record: {
      DBFR: [{ 'ende-bv-zum': end, 'freist-vom': i.start, 'freist-bis': i.end, 'vae-ersttag': a.workedFirstDay ? 'J' : 'N', tage: days.length, keinefreist: claim, begrzfreist: paidDays, ...(paidDays ? { 'bezfreist-vom': days[0] ?? i.start, 'bezfreist-bis': days[paidDays - 1] ?? i.end } : {}), 'bezfreist-jahr': yearly ?? 0, freistbrutto: lost.gross, freistnetto: lost.net, freistez: once ? 'J' : 'N', 'kinder-unter-25': kids(e, i.start) ?? 0 }],
      ...(accident ? { DBUN: [{ ...accidentValues(i), ...(direct ? {} : { ikuv: null }), freistzuschl: lost.extra }] } : {}), rueckmeldung: 'N',
    },
    gaps: real([
      !accident && noInsurer(e), !own && 'Fehlzeit „Kind krank“ in diesem Zeitraum', ...months.filter((m) => !i.person.known.has(m)).map((m) => `Festgeschriebene Abrechnung ${m.slice(5)}/${m.slice(0, 4)}`), claim === 0 && !paidDays && 'Bezahlte Arbeitstage in diesem Zeitraum',
      yearly === null && 'Bezahlte Tage für dieses Kind vorher im Jahr, auch eine 0', !found && !a.once && unknownBefore(i, i.start) && 'Einmalzahlungen in den letzten zwölf Monaten: Das frühere Lohnprogramm kennt sie, hier fehlen Monate', ...(accident ? accidentGaps(i, direct, false) : []),
    ]),
    warnings: real([
      direct && a.direct !== true && toAccident, unsure && 'Die Fehlzeit ist als ganz bezahlt eingetragen. Dann gehört hier „Besteht für alle Tage“ dazu.',
      claim === 4 && own && open(own).start <= own.end && 'Die Fehlzeit steht als unbezahlt im Lohn. Bitte bei der Abwesenheit eintragen, bis wann der Betrieb zahlt.',
    ]),
  }
}
