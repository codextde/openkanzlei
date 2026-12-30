import { addDays, addMonths, formatDate, type IsoDate } from '../../../core/dates.ts'
import { type Cents, formatEuro as euro } from '../../../core/money.ts'
import { absenceRules, type AbsenceKind, unpaidAbsences } from '../../../core/payroll/kinds.ts'
import { monthDays } from '../../../core/payroll/month.ts'
import { weekHours } from '../../../core/payroll/record.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { payTypes } from '../../../core/payroll/requestKinds.ts'
import { protectionStart, referenceMonths, referenceNet } from './maternity.ts'
import { decimals, hundredths, monthOf } from './requestAmounts.ts'
import { noInsurer, real } from './requestBenefits.ts'
import { hoursOf, parentalLeaves, typedPeriods, unknownBefore } from './requestMonths.ts'
import { type Part, type SheetInput, type SheetTable, yes } from './requestParts.ts'
import { jobEnd, payBase } from './requestPay.ts'

/** 03: certificate for the Mutterschaftsgeld (Verfahrensbeschreibung EEL 3.11). */
interface Month { from: IsoDate; to: IsoDate; hours: number; extra: number; missed: number; excused: number; net: Cents }
const FILLER = '99999999'
const absentMark: Partial<Record<AbsenceKind, string>> = { unpaid: '01 unbezahlter Urlaub', unexcused: '03 unentschuldigt', parental: '04 Elternzeit' }

/** The last three settled months. Those of an earlier parental leave give way to the ones before it when these brought more (§ 21 Abs. 2 Nr. 3 MuSchG). */
function monthsBefore(i: SheetInput): { month: string; net: Cents }[] {
  const of = (list: string[], level: IsoDate) => list.map((month) => ({ month, net: referenceNet(i.person, month, level).net }))
  const leave = parentalLeaves(i).findLast((l) => l.start < i.start)
  const last = referenceMonths(i.person, i.absences, i.start)
  const inside = leave ? last.filter((m) => m >= monthOf(leave.start) && `${m}-01` <= leave.end) : []
  if (!leave || !inside.length) return of(last, i.start)
  // The protection before the leave began it all; its month counts as well.
  const birth = protectionStart(i.absences, addDays(leave.start, -1))
  const earlier = referenceMonths(i.person, i.absences, birth.endsWith('-01') ? birth : addMonths(`${monthOf(birth)}-01`, 1))
  const before = of(earlier.slice(0, inside.length), addDays(birth, -1))
  const own = of(last, i.start)
  const during = own.filter((m) => inside.includes(m.month))
  const sum = (list: { net: Cents }[]) => list.reduce((n, m) => n + m.net, 0) / Math.max(1, list.length)
  return before.length && sum(before) > sum(during) ? [...own.filter((m) => !inside.includes(m.month)), ...before] : own
}

export function maternityPay(i: SheetInput): Part {
  const a = i.answers
  const e = i.person.record(monthOf(i.start))
  const payType = String(a.payType ?? '')
  const hourly = payType === '1'
  const settled: Month[] = monthsBefore(i).map(({ month, net }) => {
    const slip = i.person.known.get(month)!.slip
    const { states } = monthDays(i.person.record(month), month, i.absences)
    const away = (kinds: string[]) => Object.entries(states).reduce((n, [k, s]) => n + (kinds.includes(k) ? s[hourly ? 'hours' : 'workdays'] : 0), 0)
    const lost = hourly ? slip.lines.filter((l) => l.shortTime).reduce((n, l) => n + (l.quantity ?? 0), 0) : 0
    return { from: slip.days.from, to: slip.days.to, hours: hoursOf(slip), extra: hoursOf(slip, (nr) => nr === '1100'), missed: away(['unexcused']), excused: away(['sickPay', ...unpaidAbsences.filter((k) => k !== 'unexcused')]) + lost, net }
  })
  const months = [...settled, ...typedPeriods(a).filter((p) => p.to < (settled.at(-1)?.from ?? i.start)).map((p) => ({ from: p.from, to: p.to, hours: p.hours, extra: p.extra, missed: 0, excused: p.off, net: p.net }))].slice(0, 3)
  const limit = payType === '2' ? 390_00 : 403_00
  const above = months.length > 0 && months.every((m) => m.net > limit)
  const day = addDays(i.start, -1)
  const own = i.absences.find((x) => x.kind === 'maternity' && x.start > i.start && x.start <= addDays(i.start, 60))
  // Who works on, or gets the whole month paid, has a later last day with pay.
  const lastDay = a.lastDay ? String(a.lastDay) : own ? addDays(own.start, -1) : day
  const off = i.absences.find((x) => x.start <= day && x.end >= day && absenceRules[x.kind] !== 'paid') ?? i.absences.find((x) => x.kind === 'sick' && x.start <= day && x.end >= day)
  const unpaidSick = off?.kind === 'sick' && !monthDays(e, monthOf(day), i.absences).paidDates.has(day)
  const missing = !off || (off.kind === 'sick' && !unpaidSick) ? '00 keine' : unpaidSick || absenceRules[off.kind] === 'benefit' && off.kind !== 'parental' && off.kind !== 'military' ? '02 Entgeltersatzleistung' : (absentMark[off.kind] ?? '99 sonstige')
  const ending = e.end && e.end <= addDays(i.start, 150) ? jobEnd(e, a.endGiven ? String(a.endGiven) : null, a.permitted === true) : null
  const jobs = e.contributionGroup[0] !== '0' && (e.otherJobs || e.jobs.some((j) => j.start <= i.start && (!j.end || j.end >= i.start)))
  const detailed = months.length > 0 && (!above || jobs || ending?.values.grundbeend === 6)
  const more = Number(a.duringNet ?? 0)
  const base = ending ? payBase(i, i.start, payType) : null
  const row = (label: string, cell: (m: Month) => string) => [label, ...months.map(cell)]
  const name = hourly ? 'Stunden' : 'Arbeitstage'
  const table: SheetTable = {
    title: 'Letzte drei Kalendermonate', columns: ['', ...months.map((_, n) => `Monat ${n + 1}`)],
    rows: [
      row('Beginn', (m) => formatDate(m.from)), row('Ende', (m) => formatDate(m.to)),
      ...(hourly ? [row('Bezahlte Stunden', (m) => decimals(m.hours)), row('Davon Mehrarbeit', (m) => decimals(m.extra))] : []),
      row(`Unbezahlte ${name}, unentschuldigt`, (m) => decimals(m.missed)), row(`Unbezahlte ${name}, entschuldigt`, (m) => decimals(m.excused)),
      row('Netto', (m) => euro(m.net)),
    ],
  }
  const unit = hourly ? 'std' : 'tage'
  const count = (n: number) => (hourly ? hundredths(n) : Math.ceil(n))
  const record: FieldValues = {
    'schutzfr-beginn': i.start, 'bv-beginn': e.start, letzttag: lastDay, ...(ending ? { 'ende-bv-am': ending.values['ende-bv-am'], 'ende-bv-zum': ending.values['ende-bv-zum'], 'bv-gekuend': ending.values.grundbeend } : {}),
    ...(more > 0 ? { 'waehreel-netto': more, 'datum-ae-bis': a.duringUntil ? String(a.duringUntil) : FILLER } : {}),
    fehlzeit: Number(missing.slice(0, 2)), 'ae-ueber': above ? 'J' : 'N', entgart: payType, ...(hourly && detailed ? { 'az-woech': hundredths(weekHours(e)) } : {}),
    // Months that do not exist carry a filler instead of the days.
    ...(detailed ? Object.fromEntries([1, 2, 3].flatMap((n): [string, string | number][] => {
      const m = months[n - 1]
      if (!m) return [[`beginn-${n}`, FILLER], [`ende-${n}`, FILLER]]
      return [[`beginn-${n}`, m.from], [`ende-${n}`, m.to], ...(hourly ? [[`bezaz-${n}`, hundredths(m.hours)], [`mastd-${n}`, hundredths(m.extra)]] as [string, number][] : []), [`az-unent-${unit}-${n}`, count(m.missed)], [`az-entsch-${unit}-${n}`, count(m.excused)], [`netto-${n}`, m.net]]
    })) : {}),
  }
  const unknown = months.length < 3 && a.earlier !== true ? unknownBefore(i, i.start) : null
  return {
    until: 'Zu Beginn der Schutzfrist',
    fields: [
      ['Beginn der Schutzfrist', formatDate(i.start)], ['Beginn der Beschäftigung', formatDate(e.start)], ['Letzter Tag mit Entgelt vor der Entbindung', formatDate(lastDay)], ...(ending?.fields ?? []),
      ['Beitragspflichtiges Netto im Monat während des Mutterschaftsgelds', more > 0 && euro(more)], ['Gezahlt bis', more > 0 && (a.duringUntil ? formatDate(String(a.duringUntil)) : 'laufend')],
      ['Fehlzeit am Tag vor der Schutzfrist', missing], [`Netto in drei Monaten regelmäßig über ${limit / 100} €`, months.length > 0 && yes(above)], ['Entgeltart', payType && `${payType} ${payTypes[payType as keyof typeof payTypes]}`],
      ['Wöchentliche Arbeitszeit', detailed && hourly && `${decimals(weekHours(e))} Stunden`], ...(base ? base.fields.filter(([k]) => k !== 'Entgeltart' && k !== 'Wöchentliche Arbeitszeit') : []),
    ],
    tables: [...(detailed ? [table] : []), ...(base?.tables ?? [])], record: { DBMU: [record], ...(base ? base.blocks : {}), rueckmeldung: more > 0 ? 'J' : 'N' },
    gaps: real([
      noInsurer(e, false), !months.length && 'Abgerechneter Monat vor der Schutzfrist', ending?.gap, unknown && `Zeiträume aus dem früheren Lohnprogramm: Hier beginnt die Abrechnung erst mit ${unknown.slice(5)}/${unknown.slice(0, 4)}`,
      // The block for a job that ends now needs its own figures.
      ...(base ? base.gaps : []),
    ]),
    warnings: real([
      e.contributionGroup[0] === '0' || e.privateHealth ? 'Ohne gesetzliche Krankenkasse zahlt das Bundesamt für Soziale Sicherung das Mutterschaftsgeld auf Antrag der Mitarbeiterin.' : null,
      ['106', '109', '110'].includes(e.personGroup) && !e.privateHealth && 'Nur wenn die Mitarbeiterin selbst Mitglied einer gesetzlichen Krankenkasse ist, also nicht über die Familie versichert.',
      months.length > 0 && months.length < 3 && !unknown && 'Es sind weniger als drei Monate abgerechnet.', ...(base?.warnings ?? []),
    ]),
  }
}
