import { addDays, addMonths, endOfMonth, formatDate, formatMonth, type IsoDate, weekday } from '../../../core/dates.ts'
import { type Cents, formatEuro as euro } from '../../../core/money.ts'
import { endedBy, noticeEnds, noticeUnits } from '../../../core/payroll/agencyKinds.ts'
import { type AgencyMonth, agencyPay, gapsOf, isLong, payPeriods, type PayPeriod, reported } from '../../../core/payroll/agencyPay.ts'
import { isMini } from '../../../core/payroll/jobs.ts'
import { monthDays, sickEnds } from '../../../core/payroll/month.ts'
import { type EmployeeRecord, weekHours } from '../../../core/payroll/record.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { type Answers, asked } from '../../../core/payroll/requestKinds.ts'
import { fullWeek } from './fullWeek.ts'
import { amounts, decimals, hundredths, plain } from './requestPay.ts'
import type { Fields, Part, SheetInput, SheetTable } from './requestParts.ts'

/** Certificates for the Bundesagentur für Arbeit: Arbeitsbescheinigung (DSAB) and Nebeneinkommen (DSNE), Verfahrensbeschreibung BEA 4.6. */
export const gapNames: Record<number, string> = { 1: 'Krankengeld oder ähnliche Leistung', 2: 'Krankengeld bei Pflege eines Kindes', 3: 'Mutterschutzfrist', 6: 'Elternzeit', 9: 'Unbezahlter Urlaub', 10: 'Sonstige unbezahlte Fehlzeit', 11: 'Aussteuerung' }
const otherNames = { 1: 'Übergangsbereich', 2: 'Kurzarbeit', 5: 'Wertguthaben', 6: 'Altersteilzeit' } as const
const hoursNames: Record<number, string> = { 1: 'Altersteilzeit', 5: 'Vollzeit auf Teilzeit', 6: 'Änderung innerhalb der Teilzeit', 7: 'Teilzeit auf Vollzeit', 10: 'Änderung innerhalb der Vollzeit' }

const text = (a: Answers, key: string) => String(a[key] ?? '')
const flag = (v: unknown) => (v === true ? 'J' : 'N')
/** Weekly hours as agreed; partial retirement halves those from before (§ 2 Abs. 1 Nr. 2 AltTZG). */
const hoursOn = (e: EmployeeRecord, day: IsoDate) => (e.partialRetirement && e.partialRetirement.start <= day ? { hours: e.partialRetirement.hours / 2, retired: true } : { hours: weekHours(e), retired: false })

interface Dated<T> { from: IsoDate; value: T }
/** What was in force from a day on, and each later change. */
function changesOf<T>(i: SheetInput, from: IsoDate, to: IsoDate, of: (e: EmployeeRecord, day: IsoDate) => T): Dated<T>[] {
  const days = [from, ...i.person.history.map((c) => c.validFrom), ...i.person.history.flatMap((c) => c.patch.partialRetirement?.start ?? [])].filter((d) => d >= from && d <= to)
  return [...new Set(days)].sort().map((d) => ({ from: d, value: of(i.person.recordOn(d), d) })).filter((x, n, all) => n === 0 || JSON.stringify(x.value) !== JSON.stringify(all[n - 1]!.value))
}
const latest = (...days: IsoDate[]) => days.sort().at(-1)!
/** First day of the last so many months. */
const back = (end: IsoDate, months: number) => addDays(addMonths(end, -months), 1)

function pays(i: SheetInput, last: string): AgencyMonth[] {
  const locked = new Map(i.person.shared.db.all<{ month: string; day: string }>("SELECT month, MIN(lockedAt) AS day FROM payRuns WHERE clientId = ? AND status = 'locked' GROUP BY month", [i.client.id]).map((r) => [r.month, r.day?.slice(0, 10) ?? '9999-12-31']))
  return [...i.person.known].filter(([m]) => m <= last).sort(([a], [b]) => a.localeCompare(b)).flatMap(([month, { slip }]) => {
    const e = i.person.record(month)
    if (!/[12]/.test(e.contributionGroup[2]!) && slip.partialRetirement === undefined) return []
    const without = slip.lines.some((l) => l.shortTime) ? i.person.slip(month, 0, { full: true }) : null
    const paid = [...monthDays(e, month, i.absences).paidDates].filter((d) => e.week[weekday(d) - 1]).sort()
    return [{ month, from: slip.days.from, to: slip.days.to, pay: agencyPay(slip, without), settled: locked.get(month) ?? '9999-12-31', paid }]
  })
}
const wholeYears = (from: IsoDate, to: IsoDate): number => {
  let n = 0
  while (addMonths(from, 12 * (n + 1)) <= addDays(to, 1)) n += 1
  return n
}

export function workCertificate(i: SheetInput): Part {
  const a = Object.fromEntries(asked('work', i.answers).map((q) => [q.key, i.answers[q.key] ?? null])) as Answers
  const [left, exhausted, released] = [i.start, a.exhausted ? String(a.exhausted) : null, a.releasedFrom ? String(a.releasedFrom) : null]
  const e = i.person.recordOn(left)
  const contractEnd = a.contractEnd ? String(a.contractEnd) : exhausted ? null : left
  // With an agreed paid release the months up to the end of the contract count.
  const end = released && a.agreedRelease === true && contractEnd ? contractEnd : exhausted ? addDays(exhausted, -1) : left
  const month = (exhausted ? left : end).slice(0, 7)
  const last = a.settled === true ? month : addMonths(`${month}-01`, -1).slice(0, 7)
  const start = latest(e.start, i.person.history[0]?.validFrom ?? e.start)

  const gaps = gapsOf(i.absences, sickEnds(e, i.absences), exhausted).filter((g) => g.start <= (contractEnd ?? '9999-12-31') && g.start >= e.start)
  const months = pays(i, last)
  const list = reported(payPeriods(months, gaps), end, a.long === true).filter((p) => p.from <= end)
  const inside = (g: (typeof gaps)[number]) => list.some((p) => g.start <= endOfMonth(p.from) && (g.end ?? '9999-12-31') >= `${p.from.slice(0, 7)}-01`)
  const missed = gaps.filter((g) => (g.end ?? '9999-12-31') >= back(end, 60) && (inside(g) || isLong(g))).map((g) => ({ ...g, start: latest(g.start, e.start), end: g.end && contractEnd && g.end > contractEnd ? contractEnd : g.end }))

  const tax = changesOf(i, latest(start, `${end.slice(0, 4)}-01-01`), end, (r) => ({ stkl: r.taxMode === 'elstam' && r.taxClass ? r.taxClass : 0, fkt: r.taxClass === 4 && r.factor ? Math.round(r.factor * 1000) : 0, kindfrb: Math.round(r.childAllowance * 10) }))
  const insured = changesOf(i, start, end, (r) => ({ group: r.contributionGroup, person: r.personGroup }))
  const later = insured.slice(1).filter((x) => x.from >= back(end, 60))
  const hours = changesOf(i, latest(start, back(end, 42)), end, (r, day) => hoursOn(r, day))
  const full = Math.max(fullWeek(i.person.shared.db, i.client, { date: end }), ...hours.map((x) => x.value.hours))
  const reasonOf = (now: { hours: number; retired: boolean }, was: { hours: number }) => (now.retired ? 1 : was.hours >= full ? (now.hours < full ? 5 : 10) : now.hours < full ? 6 : 7)

  const years = wholeYears(e.start, contractEnd ?? end)
  const [ended, limited, paid] = [text(a, 'endedBy'), text(a, 'limited') || 'N', a.benefits === 'J' || a.benefits === 'U']
  const given = /[1-5]/.test(ended)
  const day = (key: string) => (a[key] ? String(a[key]) : null)
  const sure = (key: string) => (paid ? text(a, key) || 'N' : 'N')
  const DBKE: FieldValues = {
    avend: contractEnd, bvend: left, avbfr: limited, avletztrl: last.replace('-', ''),
    ...(limited === 'N' ? {} : { avbfschr: flag(a.limitedWritten), avbfursp: day('limitedFirst'), avbfabschl: day('limitedSigned'), vlbav: a.extendedOn ? 'J' : 'N', avbfabvl: day('extendedOn'), bfhg: day('extendedTo'), avbfrl: flag(a.goingOn) }),
    ...(given ? {
      avkueam: day('givenOn'), avkuezvb: flag(a.extra), kf: Number(a.notice ?? 0), kfze: Number(a.noticeUnit ?? 0), kfbz: Number(a.noticeTo ?? 0), ka: flag(a.protected), okgl: flag(a.onlyPaid),
      ...(a.protected === true ? { kau: flag(a.forever), ...(a.forever === true ? { kauaug: flag(a.important) } : {}) } : {}), ...(a.onlyPaid === true ? { okglfg: flag(a.onlyPaidReason) } : {}),
    } : {}),
    ...(ended && ended !== '0' ? { avkuedu: Number(ended) } : {}),
    ...(released ? { avuwfwz: flag(a.agreedRelease), avuwfwzbeg: released } : {}),
    ...(ended === '1' ? { avkuesch: flag(a.written), avkueschukl: text(a, 'lawsuit'), avkuezust: Number(a.delivered ?? 0) } : {}),
    ...(/[135]/.test(ended) ? { avkuebetr: flag(a.offer), avkueal: flag(a.conduct), ...(a.conduct === true ? { avkuealam: flag(a.warned), avamdat: day('warnedOn') } : {}) } : {}),
    ...(/[145]/.test(ended) ? { saw: text(a, 'social') } : {}), ...(/[35]/.test(ended) ? { agkueam: day('wouldBeOn'), agkuezu: day('wouldBeTo') } : {}),
    avenlz: text(a, 'benefits'), avenlzg: a.unsure ? Number(a.unsure) : 0, abf: sure('severance'), bvegen: sure('paidOn'), avenuag: sure('vacationPaid'), avenvl: sure('earlyRetirement'),
    // Less than a year counts as one: the field may not be empty beside a severance pay.
    ...(sure('severance') === 'J' ? { abfhoe: Number(a.severancePay ?? 0), betzu: Math.min(99, Math.max(1, years)), ...(a.offer === true ? { abfmonat: flag(a.halfPay) } : {}), ...(/[2-5]/.test(ended) ? { abfgez: flag(a.anyway) } : {}) } : {}),
    ...(sure('paidOn') === 'J' ? { bvegenb: day('paidOnUntil') } : {}), ...(sure('vacationPaid') === 'J' ? { bvenur: day('vacationUntil') } : {}),
    ...(sure('earlyRetirement') === 'J' ? { avenvgb: day('earlyFrom'), avenvg: Number(a.earlyShare ?? 0) * 100 } : {}),
  }
  const [first] = insured
  const record: FieldValues = {
    avbeg: e.start, DBKE: [DBKE],
    DBSE: tax.map((t, n) => ({ ...t.value, stkl: String(t.value.stkl), ...(n ? { aestedatbeg: t.from } : {}) })),
    DBSA: [{ bygra: first!.value.group, persgra: Number(first!.value.person || 0), knapprv: 'N', ttsc: e.activityKey }],
    DBSB: later.map((x) => ({ persbygrbeg: x.from, bygrb: x.value.group, persgrb: x.value.person })),
    DBAZ: hours.map((x, n) => ({ azwoech: hundredths(x.value.hours), ...(n ? { azvg: hundredths(full), azaegr: reasonOf(x.value, hours[n - 1]!.value), azaebeg: x.from } : {}) })),
    DBEN: list.map((p) => ({ monatbeg: p.from, monatend: p.to, svbreglf: p.regular, svbrege: p.once, ...(p.other && p.regular + p.once > 0 ? { fibr: p.other.amount, fibgr: p.other.reason } : {}), mia: 'N' })),
    DBFZ: missed.map((g) => ({ fehlbeg: g.start, fehlart: g.kind, fehlend: g.end })),
  }
  const words = answersAsFields(a)
  const idle = missed.find((g) => g.kind !== 11 && (g.end ?? '9999-12-31') >= left && g.start <= left && ![9, 10].includes(g.kind))
  return {
    until: 'Sofort nach dem Ende der Beschäftigung und der letzten Abrechnung',
    fields: [
      ['Beginn des Arbeitsverhältnisses', formatDate(e.start)], ['Letzter Tag der Beschäftigung', formatDate(left)], ['Ende des Arbeitsverhältnisses', contractEnd ? formatDate(contractEnd) : 'besteht weiter'], ['Letzter abgerechneter Monat', formatMonth(last)],
      ['Personengruppe und Beitragsgruppe zu Beginn', `${first!.value.person}, ${first!.value.group}`], ['Tätigkeitsschlüssel zuletzt', e.activityKey], ...words, ['Jahre im Betrieb', DBKE.betzu as number | undefined],
    ],
    tables: [
      payTable(list), ...table('Fehlzeiten in fünf Jahren', ['Beginn', 'Art', 'Ende'], missed.map((g) => [formatDate(g.start), `${String(g.kind).padStart(2, '0')} ${gapNames[g.kind]}`, g.end ? formatDate(g.end) : 'offen'])),
      ...table('Arbeitszeit', ['Ab', 'Stunden in der Woche', 'Vollzeit', 'Grund der Änderung'], hours.map((x, n) => [formatDate(x.from), decimals(x.value.hours), decimals(full), n ? hoursNames[reasonOf(x.value, hours[n - 1]!.value)]! : ''])),
      ...table('Steuermerkmale', ['Ab', 'Steuerklasse', 'Faktor', 'Kinderfreibeträge'], tax.map((t) => [formatDate(t.from), String(t.value.stkl || 'keine'), t.value.fkt ? decimals(t.value.fkt / 1000) : '', decimals(t.value.kindfrb / 10)])),
      ...table('Geänderte Personengruppe oder Beitragsgruppe', ['Ab', 'Personengruppe', 'Beitragsgruppe'], later.map((x) => [formatDate(x.from), x.value.person, x.value.group])),
    ],
    record,
    gaps: [
      ...(list.length ? [] : ['Abgerechneter Monat mit Beiträgen zur Arbeitslosenversicherung']), ...(i.person.known.has(last) || !i.person.known.size || last < e.start.slice(0, 7) ? [] : [`Festgeschriebene Abrechnung ${formatMonth(last)}`]), ...(e.activityKey ? [] : ['Tätigkeitsschlüssel']),
      ...(a.benefits === 'U' && [a.severance, a.paidOn, a.vacationPaid, a.earlyRetirement].includes('J') ? ['Leistung mit „Ja“, wenn eine der Zahlungen feststeht'] : []),
    ],
    warnings: [
      idle ? `Vom ${formatDate(idle.start)} an gab es kein Entgelt. Letzter Tag der Beschäftigung ist dann der ${formatDate(addDays(idle.start, -1))}.` : '',
      list.some((p) => p.split) ? 'In Monaten mit einer Unterbrechung ist das Entgelt nach bezahlten Arbeitstagen aufgeteilt. Bitte prüfen Sie diese Monate.' : '',
      !/[12]/.test(e.contributionGroup[2]!) ? 'Die Beschäftigung war zuletzt frei von Beiträgen zur Arbeitslosenversicherung.' : '',
    ].filter(Boolean),
  }
}
const table = (title: string, columns: string[], rows: string[][]): SheetTable[] => (rows.length ? [{ title, columns, rows }] : [])
const payTable = (list: PayPeriod[]): SheetTable => ({
  title: 'Beitragspflichtiges Entgelt in der Arbeitslosenversicherung', columns: ['Zeitraum', 'Laufend', 'Einmalig', 'Ohne Sonderregel'],
  rows: list.map((p) => [`${formatDate(p.from)} bis ${formatDate(p.to)}`, euro(p.regular), euro(p.once), p.other ? `${euro(p.other.amount)}, ${otherNames[p.other.reason]}` : '']),
})
/** The answers in the words of the dialog; what is not asked does not appear. */
function answersAsFields(a: Answers): Fields {
  const skip = new Set(['contractEnd', 'settled', 'long'])
  return asked('work', a).filter((q) => !skip.has(q.key)).map((q) => {
    const v = a[q.key]
    if (v === null || v === undefined || v === '') return [q.label, null]
    const unit = { notice: '', noticeUnit: noticeUnits, noticeTo: noticeEnds, endedBy }[q.key as 'endedBy']
    if (q.type === 'choice') return [q.label, (unit as Record<string, string>)?.[String(v)] ?? q.options?.[String(v)]]
    return [q.label, q.type === 'yes' ? (v ? 'Ja' : 'Nein') : q.type === 'date' ? formatDate(String(v)) : q.type === 'money' ? euro(Number(v)) : String(v)]
  })
}

/** Weeks from Monday to Sunday, cut to the month (DBNB). */
export function weeksOf(month: string): { from: IsoDate; to: IsoDate }[] {
  const list: { from: IsoDate; to: IsoDate }[] = []
  const last = endOfMonth(`${month}-01`)
  for (let d = `${month}-01`; d <= last; ) {
    const sunday = addDays(d, 7 - weekday(d))
    list.push({ from: d, to: sunday < last ? sunday : last })
    d = addDays(sunday, 1)
  }
  return list
}
export function sideIncome(i: SheetInput): Part {
  const month = i.start.slice(0, 7)
  const e = i.person.record(month)
  const slip = i.person.known.get(month)?.slip
  const a = i.answers
  const mini = isMini(e) || e.personGroup === '110'
  const counted = slip && !mini ? agencyPay(slip) : null
  const lawful = slip?.net ?? 0
  const regular = slip ? amounts(i, month, plain).net : 0
  const once: Cents = slip && slip.lines.some((l) => l.sv === 'einmal') ? lawful - regular : 0
  // The base of the pension insurance counts, up to its ceiling.
  const gross = { regular: counted?.regular ?? 0, once: counted?.once ?? 0 }
  const net = { regular: once ? regular : lawful, once }
  const days = monthDays(e, month, i.absences)
  const free = (d: IsoDate) => i.absences.some((x) => x.start <= d && x.end >= d && x.kind !== 'training')
  const worked = weeksOf(month).map((w, n) => {
    const entered = a[`week${n + 1}`]
    return entered === null || entered === undefined || entered === '' ? days.workDates.filter((d) => d >= w.from && d <= w.to && !free(d)).reduce((s, d) => s + e.week[weekday(d) - 1]!, 0) : Number(entered)
  })
  const record: FieldValues = {
    avbeg: e.start,
    DBNE: [{
      avend: e.end, monatbeg: days.from, monatend: days.to, mifa: flag(a.helper), svbreglf: gross.regular, svbrege: gross.once, ...(once ? { svbregebeg: a.onceFrom ? String(a.onceFrom) : null, svbregeend: a.onceTo ? String(a.onceTo) : null } : {}),
      nettolfd: net.regular, nettoeinmal: net.once, azwoech: hundredths(hoursOn(e, days.to).hours), ttaufent: a.voluntary === true ? 1 : 0, bvunfort: flag(a.same), bvunfortu: flag(a.low === true && a.same !== true),
    }],
    DBSA: [{ bygra: i.person.recordOn(e.start).contributionGroup, ttsc: e.activityKey }],
    DBNB: [Object.fromEntries(Array.from({ length: 6 }, (_, n) => [`stu${n + 1}kw`, hundredths(worked[n] ?? 0)]))],
  }
  return {
    until: 'Sofort nach der Abrechnung des Monats', record,
    fields: [
      ['Beginn des Arbeitsverhältnisses', formatDate(e.start)], ['Ende des Arbeitsverhältnisses', e.end && formatDate(e.end)], ['Zeitraum', `${formatDate(days.from)} bis ${formatDate(days.to)}`],
      ['Laufendes SV-Brutto', mini ? 'nicht anzugeben, geringfügig beschäftigt' : euro(gross.regular)], ['Einmaliges SV-Brutto', gross.once ? euro(gross.once) : null], ['Laufendes Netto', euro(net.regular)], ['Einmaliges Netto', net.once ? euro(net.once) : null],
      ['Einmalzahlung für', once > 0 && a.onceFrom && a.onceTo && `${formatDate(String(a.onceFrom))} bis ${formatDate(String(a.onceTo))}`], ['Wöchentliche Arbeitszeit', `${decimals(hoursOn(e, days.to).hours)} Stunden`], ['Beitragsgruppe zu Beginn', i.person.recordOn(e.start).contributionGroup], ['Tätigkeitsschlüssel', e.activityKey],
      ['Entgelt und Stunden bleiben gleich', a.same === true ? 'Ja' : 'Nein'], ['Künftig höchstens 165 € und unter 15 Stunden', a.low === true && a.same !== true ? 'Ja' : 'Nein'], ['Ehrenamt', a.voluntary === true ? 'Ja' : 'Nein'], ['Mithelfender Familienangehöriger', a.helper === true ? 'Ja' : 'Nein'],
    ],
    tables: [{ title: 'Tatsächliche Arbeitszeit', columns: ['Woche', 'Stunden'], rows: weeksOf(month).map((w, n) => [`${formatDate(w.from)} bis ${formatDate(w.to)}`, decimals(worked[n]!)]) }],
    gaps: [...(slip ? [] : [`Festgeschriebene Abrechnung ${formatMonth(month)}`]), ...(once > 0 && !(a.onceFrom && a.onceTo) ? ['Zeitraum der Einmalzahlung'] : []), ...(e.activityKey ? [] : ['Tätigkeitsschlüssel'])],
  }
}
