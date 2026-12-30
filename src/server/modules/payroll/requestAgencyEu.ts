import { endOfMonth, formatDate, type IsoDate } from '../../../core/dates.ts'
import { formatEuro as euro } from '../../../core/money.ts'
import { type AgencyPay, isLong, payPeriods } from '../../../core/payroll/agencyPay.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { type Answers, asked } from '../../../core/payroll/requestKinds.ts'
import { inGross, type Slip, sumLines } from '../../../core/payroll/slip.ts'
import { absencesOf, answersAsFields, averageWeek, closedMonths, earlierPay, flag, forgottenEnd, gapBlocks, gapTable, hoursTable, latest, payTable, status, text, unknownMonths, workHours, workplace } from './agencyParts.ts'
import { wholeYears } from './requestAgency.ts'
import { decimals, hundredths } from './requestAmounts.ts'
import type { Part, SheetInput } from './requestParts.ts'

/** Arbeitsbescheinigung for the law between states (DSEU, § 312a SGB III): gross pay for the months in the letter, whatever tax and contributions made of it. */

/** Vacation paid out and severance pay stand with the end of the job. */
const atEnd = new Set(['2060', '2100'])
const vacationPaid = (slip: Slip) => sumLines(slip.lines, (l) => l.nr === '2060')
const grossPay = (slip: Slip): AgencyPay => {
  const part = (once: boolean) => sumLines(slip.lines, (l) => inGross(l) && !atEnd.has(l.nr) && (l.tax === 'sonstig' || l.sv === 'einmal') === once)
  return { regular: part(false), once: part(true), other: null }
}

export function workAbroad(i: SheetInput): Part {
  const a = Object.fromEntries(asked('workAbroad', i.answers).map((q) => [q.key, i.answers[q.key] ?? null])) as Answers
  const day = (key: string): IsoDate | null => (a[key] ? String(a[key]) : null)
  const [left, exhausted, released] = [day('left') ?? i.end, day('exhausted'), day('releasedFrom')]
  const e = i.person.recordOn(left)
  const contractEnd = day('contractEnd') ?? (exhausted ? null : left)
  const end = contractEnd && contractEnd < i.end ? contractEnd : i.end
  const from = latest(i.start, e.start)
  const start = latest(e.start, i.person.history[0]?.validFrom ?? e.start)

  const gaps = absencesOf(i, e, exhausted, contractEnd).filter((g) => g.start <= end && (g.end ?? '9999-12-31') >= from)
  const typed = earlierPay(i).filter((p) => p.to >= from && p.from <= end)
  // Every day without pay parts the month, also in the first weeks of unpaid leave.
  const own = payPeriods(closedMonths(i, end.slice(0, 7), grossPay), gaps, gaps.map((g) => ({ from: g.start, to: g.end ?? '9999-12-31', late: true })))
  const list = [...typed, ...own.filter((p) => p.to >= from && p.from <= end)].filter((p) => p.regular > 0 || p.once > 0)
  const missed = gaps.filter((g) => isLong(g) || list.some((p) => g.start <= endOfMonth(p.from) && (g.end ?? '9999-12-31') >= `${p.from.slice(0, 7)}-01`))
  const known = status(i, start, contractEnd ?? left, e.activityKey)
  const work = workHours(i, start, contractEnd ?? left, 60, false)
  const place = workplace(i, e)
  const average = averageWeek(i, latest(list[0]?.from ?? from, start), end)

  const ended = text(a, 'endedBy')
  const limited = text(a, 'limited') || 'N'
  const sure = (key: string) => (a.benefits === 'J' || a.benefits === 'U' ? text(a, key) || 'N' : 'N')
  const vacation = Number(a.vacationPay ?? 0) || [...i.person.known].filter(([m]) => m >= left.slice(0, 7)).reduce((n, [, { slip }]) => n + vacationPaid(slip), 0)
  const DBKU: FieldValues = {
    avend: contractEnd, bvend: left, avbfr: limited, ...(limited === 'N' ? {} : { avbfursp: day('limitedFirst') }), ...(released ? { avuwfwz: flag(a.agreedRelease), avuwfwzbeg: released } : {}),
    ...(/[1-5]/.test(ended) ? { avkueam: day('givenOn'), kf: Number(a.notice ?? 0), kfze: Number(a.noticeUnit ?? 0), kfbz: Number(a.noticeTo ?? 0) } : {}), ...(ended && ended !== '0' ? { avkuedu: Number(ended) } : {}),
    ...(/[135]/.test(ended) ? { avkuebetr: flag(a.offer), avkueal: flag(a.conduct) } : {}), ...(ended === '1' ? { avkueschukl: text(a, 'lawsuit') } : {}),
    avenlz: text(a, 'benefits'), avenlzg: a.unsure ? Number(a.unsure) : 0, abf: sure('severance'), bvegen: sure('paidOn'), avenuag: sure('vacationPaid'), avverz: Number(a.waived ?? 0),
    ...(sure('severance') === 'J' ? { abfhoe: Number(a.severancePay ?? 0), betzu: Math.min(99, Math.max(1, wholeYears(e.start, contractEnd ?? left))) } : {}), ...(sure('paidOn') === 'J' ? { bvegenb: day('paidOnUntil') } : {}),
    ...(sure('vacationPaid') === 'J' ? { urltageav: Math.ceil(Number(a.vacationDays ?? 0)), avenur: day('vacationUntil'), uaghoe: vacation } : {}),
  }
  const record: FieldValues = {
    avbeg: e.start, DBKU: [DBKU], ...place.blocks, ...known.blocks, ...gapBlocks(missed),
    DBEZ: work.list.map((x, n) => ({ azwoech: hundredths(x.hours), ...(n ? { azaegr: x.reason, azaebeg: x.from } : { azduwoech: average.hours, atduwoe: average.days }) })),
    DBEE: list.map((p) => ({ monatbegeu: p.from, monatendeu: p.to, gsbreglfeu: p.regular, gsbregsoeu: p.once })),
  }
  return {
    until: 'Sobald die Agentur für Arbeit sie verlangt und der letzte verlangte Monat abgerechnet ist',
    fields: [
      ['Verlangter Zeitraum', `${formatDate(i.start)} bis ${formatDate(i.end)}`], ['Beginn des Arbeitsverhältnisses', formatDate(e.start)], ['Ende des Arbeitsverhältnisses', contractEnd ? formatDate(contractEnd) : 'besteht weiter'], ...known.fields, place.field,
      ['Wochenstunden im Durchschnitt', decimals(average.hours / 100)], ['Arbeitstage in der Woche im Durchschnitt', decimals(average.days / 100)],
      ...answersAsFields('workAbroad', a, ['contractEnd', 'placeCountry', 'placeZip', 'placeCity', 'vacationPay']), ['Urlaubsabgeltung', DBKU.uaghoe ? euro(vacation) : null], ['Jahre im Betrieb', DBKU.betzu as number | undefined],
    ],
    tables: [payTable('Gesamtbrutto, unabhängig von Steuer und Beiträgen', ['Laufend', 'Sonstige Bezüge'], list), ...gapTable(missed, 'Fehlzeiten'), ...hoursTable(work.list, work.full), ...known.tables],
    record,
    gaps: [
      ...(list.length ? [] : ['Abgerechneter Monat im verlangten Zeitraum']), ...(i.person.known.has(end.slice(0, 7)) || !i.person.known.size ? [] : ['Festgeschriebene Abrechnung des letzten verlangten Monats']), ...(e.activityKey ? [] : ['Tätigkeitsschlüssel']),
      ...(sure('vacationPaid') === 'J' && !vacation ? ['Urlaubsabgeltung, brutto'] : []), ...(a.benefits === 'U' && [a.severance, a.paidOn, a.vacationPaid].includes('J') ? ['Leistung mit „Ja“, wenn eine der Zahlungen feststeht'] : []),
      ...unknownMonths(i, from, typed), ...work.gaps, ...place.gaps, ...forgottenEnd(i, left),
    ],
    warnings: list.some((p) => p.split) ? ['In Monaten mit einer Unterbrechung ist das Entgelt nach bezahlten Arbeitstagen aufgeteilt. Bitte prüfen Sie diese Monate.'] : [],
  }
}
