import { addDays, addMonths, diffDays, endOfMonth, formatDate, formatMonth, type IsoDate, localDay, weekday } from '../../../core/dates.ts'
import { formatEuro as euro } from '../../../core/money.ts'
import { endedBy, hoursReasons, noticeEnds, noticeUnits } from '../../../core/payroll/agencyKinds.ts'
import { type AgencyMonth, type Gap, gapsOf, monthsBack, type PayPeriod } from '../../../core/payroll/agencyPay.ts'
import { monthDays, sickEnds } from '../../../core/payroll/month.ts'
import { type EmployeeRecord, weekHours } from '../../../core/payroll/record.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { type Answers, asked, type RequestKindName } from '../../../core/payroll/requestKinds.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import { countryMark } from '../../../core/payroll/svBuild.ts'
import { fullWeek } from './fullWeek.ts'
import { decimals, hundredths } from './requestAmounts.ts'
import { answerText, type Fields, type SheetInput, type SheetTable } from './requestParts.ts'
import { payrollSettings } from './settings.ts'

/** What the certificates for the Bundesagentur have in common (Verfahrensbeschreibung BEA of 01.09.2026). */
export const gapNames: Record<number, string> = {
  1: 'Krankengeld oder ähnliche Leistung', 2: 'Krankengeld bei Pflege eines Kindes', 3: 'Mutterschutzfrist', 5: 'Unbezahlte Pflegezeit', 6: 'Elternzeit', 8: 'Wehrdienst', 9: 'Unbezahlter Urlaub', 10: 'Sonstige unbezahlte Fehlzeit', 11: 'Aussteuerung', 13: 'Pflegeunterstützungsgeld', 15: 'Entschädigung wegen Quarantäne',
}
export const text = (a: Answers, key: string) => String(a[key] ?? '')
export const flag = (v: unknown) => (v === true ? 'J' : 'N')
export const latest = (...days: IsoDate[]) => days.sort().at(-1)!
export const table = (title: string, columns: string[], rows: string[][]): SheetTable[] => (rows.length ? [{ title, columns, rows }] : [])

interface Hours { hours: number; retired: boolean; leave: boolean }
/** Weekly hours as agreed; partial retirement halves those from before (§ 2 Abs. 1 Nr. 2 AltTZG). */
export const hoursOn = (e: EmployeeRecord, day: IsoDate): Hours =>
  e.partialRetirement && e.partialRetirement.start <= day ? { hours: e.partialRetirement.hours / 2, retired: true, leave: false } : { hours: weekHours(e), retired: false, leave: false }
/** The leave from a Wertguthaben has none. */
const withLeave = (e: EmployeeRecord, day: IsoDate): Hours => {
  const c = e.timeCredit
  return c?.leave && c.leave <= day && (!c.end || c.end >= day) ? { hours: 0, retired: false, leave: true } : hoursOn(e, day)
}

interface Dated<T> { from: IsoDate; value: T }
/** What was in force from a day on, and each later change. */
export function changesOf<T>(i: SheetInput, from: IsoDate, to: IsoDate, of: (e: EmployeeRecord, day: IsoDate) => T): Dated<T>[] {
  const days = [from, ...i.person.history.flatMap((c) => [c.validFrom, c.patch.partialRetirement?.start ?? [], c.patch.timeCredit?.leave ?? [], c.patch.timeCredit?.end ? addDays(c.patch.timeCredit.end, 1) : []].flat())].filter((d) => d >= from && d <= to)
  return [...new Set(days)].sort().map((d) => ({ from: d, value: of(i.person.recordOn(d), d) })).filter((x, n, all) => n === 0 || JSON.stringify(x.value) !== JSON.stringify(all[n - 1]!.value))
}

export interface WorkHours { from: IsoDate; hours: number; reason: number }
/** Counted for longer than the other reasons: partial retirement, Wertguthaben, less work (Verfahrensbeschreibung BEA, AZAEGR). */
const lasting = [1, 2, 5, 6]
/** The hours of the last months, each change with its reason: `longest` months for some reasons, 24 for the others. The entries of the certificate name reasons and changes the employee's data do not show. */
export function workHours(i: SheetInput, start: IsoDate, end: IsoDate, longest: number, leave: boolean): { list: WorkHours[]; cared: { from: IsoDate; to: IsoDate }[]; full: number; gaps: string[] } {
  const first = latest(i.person.recordOn(end).start, monthsBack(end, longest))
  const typed = ((i.answers.hours as Answers[] | null) ?? []).filter((t) => String(t.from ?? '') > first && String(t.from) <= end).map((t) => ({ from: String(t.from), was: t.was === null || t.was === undefined || t.was === '' ? null : Number(t.was), reason: Number(t.reason ?? 0) })).sort((a, b) => a.from.localeCompare(b.from))
  const known = changesOf(i, latest(start, first), end, leave ? withLeave : hoursOn)
  const all: Dated<Hours>[] = typed.reduce((list, t) => {
    if (t.was === null || list.some((x, n) => n > 0 && x.from === t.from)) return list
    const before = list.filter((x) => x.from < t.from)
    const now = (list.findLast((x) => x.from <= t.from) ?? list[0]!).value
    const was = { hours: t.was, retired: false, leave: false }
    return [...(before.length ? [...before.slice(0, -1), { from: before.at(-1)!.from, value: was }] : [{ from: first, value: was }]), { from: t.from, value: now }, ...list.filter((x) => x.from > t.from)]
  }, known)
  const full = Math.max(fullWeek(i.person.shared.db, i.client, { date: end }), ...all.map((x) => x.value.hours))
  const derived = (now: Hours, was: Hours) => (now.retired ? 1 : now.leave || was.leave ? 2 : was.hours >= full ? (now.hours < full ? 5 : 10) : now.hours < full ? 6 : 7)
  const list = all.map((x, n): WorkHours => ({ from: x.from, hours: x.value.hours, reason: n ? typed.find((t) => t.from === x.from)?.reason || derived(x.value, all[n - 1]!.value) : 0 }))
  const kept = list.findIndex((x, n) => n > 0 && (lasting.includes(x.reason) || x.from >= monthsBack(end, 24)))
  return {
    // Changes that are too old fall away, the hours they led to stand at the beginning.
    list: (kept < 0 ? list.slice(-1) : list.slice(kept - 1)).map((x, n) => (n ? x : { ...x, reason: 0 })), full,
    cared: list.flatMap((x, n) => (x.reason === 4 || x.reason === 9 ? [{ from: x.from, to: list[n + 1] ? addDays(list[n + 1]!.from, -1) : end }] : [])),
    gaps: typed.filter((t) => !list.some((x, n) => n > 0 && x.from === t.from)).map((t) => `Stunden bis zum ${formatDate(addDays(t.from, -1))}: Beim Mitarbeiter steht für den ${formatDate(t.from)} keine Änderung`),
  }
}
export const hoursTable = (list: WorkHours[], full: number): SheetTable[] => table('Arbeitszeit', ['Ab', 'Stunden in der Woche', 'Vollzeit', 'Grund der Änderung'], list.map((x) => [formatDate(x.from), decimals(x.hours), decimals(full), hoursReasons[String(x.reason) as '1'] ?? '']))

/** The last place of work, when it is not where the firm is (DBAB). */
export function workplace(i: SheetInput, e: EmployeeRecord): { at: { country: string; zip: string; city: string } | null; blocks: FieldValues; field: Fields[number]; gaps: string[] } {
  const site = payrollSettings(i.client).sites.find((s) => s.number === e.site)
  const at = i.answers.placeCity ? { country: text(i.answers, 'placeCountry') || 'DE', zip: text(i.answers, 'placeZip'), city: text(i.answers, 'placeCity') } : site?.city ? { country: 'DE', zip: site.zip, city: site.city } : null
  if (!at || (at.country === 'DE' && at.zip === i.client.zip)) return { at: null, blocks: {}, field: ['Arbeitsort zuletzt', null], gaps: [] }
  return {
    at, blocks: { DBAB: [{ bortldkz: at.country === 'DE' ? '' : countryMark(at.country), bplz: at.zip, bort: at.city }] }, field: ['Arbeitsort zuletzt', [at.zip, at.city].filter(Boolean).join(' ')],
    gaps: at.country === 'DE' && !/^\d{5}$/.test(at.zip) ? ['Arbeitsort zuletzt, Postleitzahl mit fünf Ziffern'] : [],
  }
}

/** Tax class and allowances of the year the job ended in; insurance at the beginning, and its changes in five years. */
export function status(i: SheetInput, start: IsoDate, end: IsoDate, activity: string | null) {
  const tax = changesOf(i, latest(start, `${end.slice(0, 4)}-01-01`), end, (r) => ({ stkl: r.taxMode === 'elstam' && r.taxClass ? r.taxClass : 0, fkt: r.taxClass === 4 && r.factor ? Math.round(r.factor * 1000) : 0, kindfrb: Math.round(r.childAllowance * 10) }))
  const [first, ...rest] = changesOf(i, start, end, (r) => ({ group: r.contributionGroup, person: r.personGroup }))
  const later = rest.filter((x) => x.from >= monthsBack(end, 60))
  return {
    blocks: {
      DBSE: tax.map((t, n) => ({ ...t.value, stkl: String(t.value.stkl), ...(n ? { aestedatbeg: t.from } : {}) })), DBSA: [{ bygra: first!.value.group, persgra: Number(first!.value.person || 0), ttsc: activity }],
      DBSB: later.map((x) => ({ persbygrbeg: x.from, bygrb: x.value.group, persgrb: x.value.person })),
    } satisfies FieldValues,
    fields: [['Personengruppe und Beitragsgruppe zu Beginn', `${first!.value.person}, ${first!.value.group}`], ['Tätigkeitsschlüssel zuletzt', activity]] as Fields,
    tables: [
      ...table('Steuermerkmale', ['Ab', 'Steuerklasse', 'Faktor', 'Kinderfreibeträge'], tax.map((t) => [formatDate(t.from), String(t.value.stkl || 'keine'), t.value.fkt ? decimals(t.value.fkt / 1000) : '', decimals(t.value.kindfrb / 10)])),
      ...table('Geänderte Personengruppe oder Beitragsgruppe', ['Ab', 'Personengruppe', 'Beitragsgruppe'], later.map((x) => [formatDate(x.from), x.value.person, x.value.group])),
    ],
  }
}

/** Absences up to the end of the contract. */
export const absencesOf = (i: SheetInput, e: EmployeeRecord, exhausted: IsoDate | null, contractEnd: IsoDate | null): Gap[] =>
  gapsOf(i.absences, sickEnds(e, i.absences), exhausted).filter((g) => g.start <= (contractEnd ?? '9999-12-31') && (g.end ?? '9999-12-31') >= e.start)
    .map((g) => ({ ...g, start: latest(g.start, e.start), end: g.end && contractEnd && g.end > contractEnd ? contractEnd : g.end }))
/** Sick pay has run out by the absences, and nobody has said so here. */
export function forgottenEnd(i: SheetInput, left: IsoDate): string[] {
  const ended = i.absences.find((a) => a.kind === 'sickEnded' && a.end > left)
  return ended && !i.answers.exhausted ? [`Krankengeld ausgeschöpft seit: laut Abwesenheiten seit ${formatDate(ended.start)}`] : []
}
export const gapTable = (gaps: Gap[], title: string): SheetTable[] => table(title, ['Beginn', 'Art', 'Ende'], gaps.map((g) => [formatDate(g.start), `${String(g.kind).padStart(2, '0')} ${gapNames[g.kind]}`, g.end ? formatDate(g.end) : 'offen']))
export const gapBlocks = (gaps: Gap[]): FieldValues => ({ DBFZ: gaps.map((g) => ({ fehlbeg: g.start, fehlart: g.kind, fehlend: g.end })) })

/** Closed months up to `last` with the days that were paid. */
export function closedMonths(i: SheetInput, last: string, payOf: (slip: Slip, month: string) => AgencyMonth['pay'] | null): AgencyMonth[] {
  const locked = new Map(i.person.shared.db.all<{ month: string; day: string }>("SELECT month, MIN(lockedAt) AS day FROM payRuns WHERE clientId = ? AND status = 'locked' GROUP BY month", [i.client.id]).map((r) => [r.month, localDay(r.day) ?? '9999-12-31']))
  return [...i.person.known].filter(([m]) => m <= last).sort(([a], [b]) => a.localeCompare(b)).flatMap(([month, { slip }]) => {
    const e = i.person.record(month)
    const pay = payOf(slip, month)
    if (!pay) return []
    const paid = [...monthDays(e, month, i.absences).paidDates].filter((d) => e.week[weekday(d) - 1]).sort()
    return [{ month, from: slip.days.from, to: slip.days.to, pay, settled: locked.get(month) ?? '9999-12-31', paid }]
  })
}
/** Pay from the program used before, as typed in, for the time before the first month here. */
export function earlierPay(i: SheetInput): PayPeriod[] {
  const first = [...i.person.known.keys()].sort()[0]
  return ((i.answers.earlierPay as Answers[] | null) ?? []).filter((p) => p.from && p.to && (!first || String(p.from) < `${first}-01`))
    .map((p) => ({ from: String(p.from), to: String(p.to), regular: Number(p.gross ?? 0), once: Number(p.once ?? 0), other: null, split: false })).sort((a, b) => a.from.localeCompare(b.from))
}
/** Months since `from` that neither a pay slip here nor an entry covers. */
export function unknownMonths(i: SheetInput, from: IsoDate, typed: PayPeriod[]): string[] {
  const first = [...i.person.known.keys()].sort()[0]
  const open: string[] = []
  for (let m = latest(from, i.person.recordOn(i.end).start).slice(0, 7); first && m < first; m = addMonths(`${m}-01`, 1).slice(0, 7)) if (!typed.some((p) => p.from <= endOfMonth(`${m}-01`) && p.to >= `${m}-01`)) open.push(m)
  return open.length ? [`Entgelt aus dem früheren Lohnprogramm, ${formatMonth(open[0]!)}${open.length > 1 ? ` bis ${formatMonth(open.at(-1)!)}` : ''}`] : []
}

/** Weekly hours and working days on average over days, as agreed. */
export function averageWeek(i: SheetInput, from: IsoDate, to: IsoDate): { hours: number; days: number } {
  const spells = changesOf(i, from, to, (e, d) => ({ hours: hoursOn(e, d).hours, days: e.week.filter((h) => h > 0).length }))
  const sum = spells.reduce((s, x, n) => {
    const days = diffDays(x.from, spells[n + 1]?.from ?? addDays(to, 1))
    return { hours: s.hours + x.value.hours * days, days: s.days + x.value.days * days }
  }, { hours: 0, days: 0 })
  const all = diffDays(from, to) + 1
  return { hours: hundredths(sum.hours / all), days: Math.round((sum.days / all) * 100) }
}

/** The answers in the words of the dialog; what is not asked does not appear. */
export function answersAsFields(kind: RequestKindName, a: Answers, skip: string[]): Fields {
  return asked(kind, a).filter((q) => q.type !== 'list' && !skip.includes(q.key)).map((q) => {
    const units = { noticeUnit: noticeUnits, noticeTo: noticeEnds, endedBy }[q.key as 'endedBy'] as Record<string, string> | undefined
    return [q.label, units?.[String(a[q.key])] ?? answerText(q, a[q.key])]
  })
}
export const payTable = (title: string, columns: [string, string], list: PayPeriod[], other: (p: PayPeriod) => string[] = () => []): SheetTable => ({
  title, columns: ['Zeitraum', ...columns, ...(list.some((p) => other(p).length) ? ['Ohne Sonderregel'] : [])], rows: list.map((p) => [`${formatDate(p.from)} bis ${formatDate(p.to)}`, euro(p.regular), euro(p.once), ...other(p)]),
})
