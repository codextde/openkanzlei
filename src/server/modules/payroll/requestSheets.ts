import { addDays, addMonths, diffDays, endOfMonth, formatDate, type IsoDate, weekday } from '../../../core/dates.ts'
import { type Cents, formatEuro } from '../../../core/money.ts'
import { certifiedNet } from '../../../core/payroll/calculate.ts'
import { ownPay } from '../../../core/payroll/jobs.ts'
import { type MonthAbsence, monthDays, sickEnds } from '../../../core/payroll/month.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { type EmployeeRecord, weekHours } from '../../../core/payroll/record.ts'
import { asked, payTypes, requestKind, type RequestKindName } from '../../../core/payroll/requestKinds.ts'
import { isConversion, type PayLine, type Slip, sumLines } from '../../../core/payroll/slip.ts'
import { inBranch, type SvYear, svParams } from '../../../core/payroll/sv.ts'
import type { Fiction } from './compute.ts'
import { referenceMonths, referenceNet } from './maternity.ts'
import { a1Sheet } from './requestA1.ts'
import { type Fields, monthTables, monthsOf, type Part, type RequestSheet, type SheetInput, type SheetTable, yes } from './requestParts.ts'
import { payData } from './requestPayData.ts'
import { payrollSettings } from './settings.ts'

const euro = formatEuro
const hours = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })
const monthOf = (d: IsoDate) => d.slice(0, 7)
const before = (month: string, n: number) => monthOf(addMonths(`${month}-01`, -n))
const endCodes: Record<string, string> = { employer: '01 Kündigung des Arbeitgebers', employee: '02 Kündigung des Arbeitnehmers', limited: '03 befristet', agreement: '04 Aufhebungsvertrag' }

/** Regular contributable pay: no one-time pay, no tax-free additions. */
const regular = (l: PayLine) => (l.kind === 'earning' || l.kind === 'benefit') && (l.sv === 'laufend' || l.sv === 'pauschal')
function amounts(i: SheetInput, month: string, other: Fiction): { gross: Cents; net: Cents } {
  const slip = i.person.slip(month, 0, other)
  const winter = sumLines(i.person.known.get(month)?.slip.lines ?? [], (l) => l.nr === '5220')
  return { gross: slip.sv.regular, net: certifiedNet(i.person.record(month), slip) - winter }
}
/** Without one-time pay, conversion and the Übergangsbereich (3.5.5 and 3.5.6 of the Verfahrensbeschreibung). */
const plain: Fiction = { lines: regular, ordinary: true }
const withConversion = (l: PayLine) => regular(l) || isConversion(l)

/** Locked months with regular pay before a day, newest first. */
const settled = (i: SheetInput, count: number): [string, Slip][] =>
  [...i.person.known].filter(([m, k]) => m < monthOf(i.start) && k.slip.sv.regular > 0).sort(([a], [b]) => b.localeCompare(a)).slice(0, count).map(([m, k]) => [m, k.slip])
const lastYear = (i: SheetInput): Slip[] => [...i.person.known].filter(([m]) => m >= before(monthOf(i.start), 12) && m < monthOf(i.start)).map(([, k]) => k.slip)
const kids = (e: EmployeeRecord, day: IsoDate) => {
  const n = e.children.filter((c) => addMonths(c.birthDate, 300) > day).length
  return n > 1 ? Math.min(5, n) : null
}
const jobEnd = (e: EmployeeRecord): Fields => [['Beschäftigung endet zum', e.end && formatDate(e.end)], ['Grund des Endes', e.end && (endCodes[e.endReason ?? ''] ?? '05 Sonstiges')]]
const noInsurer = (e: EmployeeRecord) => (e.contributionGroup[0] === '6' || e.contributionGroup === '0000' ? 'Ein Minijob oder eine kurzfristige Beschäftigung gibt keinen Anspruch auf Krankengeld.' : e.contributionGroup[0] === '0' || e.privateHealth ? 'Privat Versicherte bekommen kein Krankengeld der gesetzlichen Kasse. Ihre Versicherung fragt selbst nach dem Netto.' : '')

function periods(i: SheetInput, months: [string, Slip][], payType: string): SheetTable {
  const pay = months.map(([m]) => amounts(i, m, plain))
  const work = months.map(([, s]) => {
    const own = (test: (l: PayLine) => boolean) => s.lines.reduce((n, l) => (l.kind === 'earning' && l.unit === 'hour' && l.percent === 100 && test(l) ? n + (l.quantity ?? 0) : n), 0)
    return { all: own(() => true), extra: own((l) => l.nr === '1100') }
  })
  const once = payType === '1' ? 1 : months.length
  const row = (label: string, cell: (n: number) => string, count = months.length) => [label, ...months.map((_, n) => (n < count ? cell(n) : ''))]
  const off = months.map(([m]) => monthDays(i.person.record(m), m, i.absences).unpaidDays)
  return {
    title: 'Abgerechnete Zeiträume', columns: ['', ...months.map((_, n) => `Zeitraum ${n + 1}`)],
    rows: [
      row('Beginn', (n) => formatDate(months[n]![1].days.from)), row('Ende', (n) => formatDate(months[n]![1].days.to)),
      ['Laufendes SV-Brutto', ...pay.slice(0, once).map((p) => euro(p.gross))], ['Netto daraus', ...pay.slice(0, once).map((p) => euro(p.net))],
      ...(payType === '1' ? [row('Bezahlte Stunden', (n) => hours(work[n]!.all), 1), row('Davon Mehrarbeit', (n) => hours(work[n]!.extra))] : []),
      ...(off.some(Boolean) ? [row('Tage ohne Entgelt', (n) => String(off[n]))] : []),
    ],
  }
}

function sickPay(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const a = i.answers
  const payType = String(a.payType ?? '')
  const absence = i.absences.find((x) => x.kind === 'sick' && x.start <= i.start && x.end >= i.start)
  const paidUntil = absence && addDays(sickEnds(e, i.absences).get(absence.id)!, -1)
  const last3 = settled(i, 3)
  const agreed = payType === '2' && last3[0] ? amounts(i, last3[0][0], { ...plain, agreed: true, paid: () => true }) : null
  const differs = agreed && last3.map(([m]) => amounts(i, m, plain).gross !== agreed.gross)
  const count = payType === '2' && !(differs?.length === 3 && differs.every(Boolean)) ? 1 : 3
  const year = lastYear(i)
  const short = [...last3.map(([, s]) => s), i.person.known.get(monthOf(i.start))?.slip].some((s) => s?.lines.some((l) => l.shortTime))
  const once = (key: 'kv' | 'rvAlv' | 'alv') => euro(year.reduce((n, s) => n + inBranch(s.sv.once, key), 0))
  return {
    until: 'Sobald die Entgeltfortzahlung endet',
    fields: [
      ['Arbeitsunfähig ab', formatDate(i.start)], ['Am ersten Tag noch gearbeitet', yes(a.workedFirstDay)], ['Entgelt fortgezahlt bis', paidUntil && formatDate(paidUntil)], ...jobEnd(e),
      ['Beitragszuschlag für Kinderlose', yes(last3[0]?.[1].sv.childless)], ['Kinder unter 25', kids(e, i.start)], ['Arbeitszeitmodell mit Wertguthaben', yes(e.partialRetirement?.model === 'block')], ['Kurzarbeit im Bemessungszeitraum', yes(short)],
      ['Entgeltart', payType && `${payType} ${payTypes[payType as keyof typeof payTypes]}`], ['Wöchentliche Arbeitszeit', payType === '1' && `${hours(weekHours(e))} Stunden`],
      ['Vereinbartes Brutto im Monat', differs?.[0] && euro(agreed!.gross)], ['Netto daraus', differs?.[0] && euro(agreed!.net)],
      ['Beitragsfrei umgewandelt in zwölf Monaten', euro(year.reduce((n, s) => n + sumLines(s.lines, (l) => isConversion(l) && l.sv === 'frei'), 0))],
      ['Einmalzahlungen in zwölf Monaten, Krankenversicherung', once('kv')], ['Einmalzahlungen in zwölf Monaten, Rentenversicherung', once('rvAlv')], ['Einmalzahlungen in zwölf Monaten, Arbeitslosenversicherung', once('alv')],
      ['Brutto im Monat während des Krankengelds', Number(a.during) > 0 && euro(Number(a.during))], ['Gezahlt bis', Number(a.during) > 0 && (a.duringUntil ? formatDate(String(a.duringUntil)) : 'laufend')],
    ],
    tables: last3.length ? [periods(i, last3.slice(0, count), payType)] : [],
    gaps: [!absence && 'Fehlzeit „Krank“ an diesem Tag', !last3.length && 'Abgerechneter Monat vor der Krankheit'].filter((x) => typeof x === 'string'),
    warnings: [noInsurer(e), short ? 'Im Bemessungszeitraum gab es Kurzarbeit. Bitte prüfen, welcher Monat zählt (Abschnitt 3.5.3 der Verfahrensbeschreibung).' : '', absence && paidUntil && absence.end <= paidUntil ? `Die Krankheit endet am ${formatDate(absence.end)}, das Entgelt läuft so lange weiter.` : ''].filter(Boolean),
  }
}

function childSick(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.end))
  const a = i.answers
  const kind = requestKind('childSick').questions.find((q) => q.key === 'paidLeave')!.options!
  const full = a.paidLeave === '4'
  const overlap = (x: MonthAbsence, from: IsoDate, to: IsoDate) => Math.max(0, diffDays(x.start > from ? x.start : from, x.end < to ? x.end : to) + 1)
  const away = i.absences.filter((x) => x.kind === 'childSick')
  const months: string[] = []
  for (let m = monthOf(i.start); m <= monthOf(i.end); m = before(m, -1)) months.push(m)
  const lost = { gross: 0, net: 0 }
  for (const m of full ? [] : months) {
    const [first, last] = [`${m}-01`, endOfMonth(`${m}-01`)]
    const all = away.reduce((n, x) => n + overlap(x, first, last), 0)
    if (!all || !i.person.known.has(m)) continue
    const rule: Fiction = { lines: withConversion, ordinary: true }
    const [with1, with2] = [amounts(i, m, { ...rule, paid: (x) => x.kind === 'childSick' }), amounts(i, m, rule)]
    const share = overlap({ id: 0, kind: 'childSick', start: i.start, end: i.end }, first, last) / all
    lost.gross += Math.round((with1.gross - with2.gross) * share)
    lost.net += Math.round((with1.net - with2.net) * share)
  }
  let workdays = 0
  for (let d = i.start; d <= i.end; d = addDays(d, 1)) if (e.week[weekday(d) - 1]!) workdays++
  return {
    until: 'Mit der Abrechnung des Monats',
    fields: [
      ...jobEnd(e).slice(0, 1), ['Freigestellt vom', formatDate(i.start)], ['Freigestellt bis', formatDate(i.end)], ['Am ersten Tag gearbeitet und voll bezahlt', yes(a.workedFirstDay)], ['Arbeitstage', workdays],
      ['Anspruch auf bezahlte Freistellung', a.paidLeave !== undefined && a.paidLeave !== null && `${a.paidLeave} ${kind[String(a.paidLeave)]}`], ['Bezahlte Arbeitstage im Zeitraum', a.paidLeave === '0' && Number(a.paidDays ?? 0)], ['Bezahlte Tage vorher im Kalenderjahr', Number(a.paidDaysYear ?? 0)],
      ['Ausgefallenes Brutto', !full && euro(lost.gross)], ['Ausgefallenes Netto', !full && euro(lost.net)],
      ['Einmalzahlungen in zwölf Monaten', yes(lastYear(i).some((s) => s.sv.once.rvAlv + s.sv.once.kv > 0))], ['Kinder unter 25', kids(e, i.start)],
    ],
    gaps: [!away.some((x) => overlap(x, i.start, i.end)) && 'Fehlzeit „Kind krank“ in diesem Zeitraum', ...months.filter((m) => !i.person.known.has(m)).map((m) => `Festgeschriebene Abrechnung ${m.slice(5)}/${m.slice(0, 4)}`)].filter((x) => typeof x === 'string'),
    warnings: [noInsurer(e), full ? 'Bei voller Bezahlung kann die Meldung entfallen, solange die Krankenkasse nicht nachfragt.' : ''].filter(Boolean),
  }
}

function maternityPay(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const payType = String(i.answers.payType ?? '')
  const last3 = referenceMonths(i.person, i.absences, i.start).map((m): [string, Slip] => [m, i.person.known.get(m)!.slip])
  const net = last3.map(([m]) => referenceNet(i.person, m, i.start).net)
  const limit = payType === '2' ? 390_00 : 403_00
  const above = net.length > 0 && net.every((n) => n > limit)
  const day = addDays(i.start, -1)
  const off = i.absences.find((x) => x.start <= day && x.end >= day && x.kind !== 'vacation' && x.kind !== 'special' && x.kind !== 'training')
  const missing = !off ? '00 keine' : off.kind === 'sick' ? (monthDays(e, monthOf(day), i.absences).states.sickPay ? '02 Entgeltersatzleistung' : '00 keine') : off.kind === 'unpaid' ? '01 unbezahlter Urlaub' : off.kind === 'unexcused' ? '03 unentschuldigt' : off.kind === 'parental' ? '04 Elternzeit' : off.kind === 'childSick' ? '02 Entgeltersatzleistung' : '99 sonstige'
  const ends = e.end && e.end <= addDays(i.start, 150)
  const jobs = i.person.record(monthOf(i.start)).otherJobs
  const table = (): SheetTable => {
    const states = last3.map(([m]) => monthDays(i.person.record(m), m, i.absences).states)
    const sum = (n: number, kinds: ('unexcused' | 'unpaid' | 'childSick' | 'sickPay' | 'parental')[], unit: 'workdays' | 'hours') => kinds.reduce((s, k) => s + (states[n]![k]?.[unit] ?? 0), 0)
    const unit = payType === '1' ? 'hours' : 'workdays'
    const name = payType === '1' ? 'Stunden' : 'Arbeitstage'
    return {
      title: 'Letzte drei Kalendermonate', columns: ['', ...last3.map((_, n) => `Monat ${n + 1}`)],
      rows: [
        ['Beginn', ...last3.map(([, s]) => formatDate(s.days.from))], ['Ende', ...last3.map(([, s]) => formatDate(s.days.to))],
        ...(payType === '1' ? [['Bezahlte Stunden', ...last3.map(([, s]) => hours(s.lines.reduce((n, l) => (l.kind === 'earning' && l.unit === 'hour' && l.percent === 100 ? n + (l.quantity ?? 0) : n), 0)))], ['Davon Mehrarbeit', ...last3.map(([, s]) => hours(s.lines.reduce((n, l) => (l.nr === '1100' ? n + (l.quantity ?? 0) : n), 0)))]] : []),
        [`Unbezahlte ${name}, unentschuldigt`, ...last3.map((_, n) => hours(sum(n, ['unexcused'], unit)))], [`Unbezahlte ${name}, entschuldigt`, ...last3.map((_, n) => hours(sum(n, ['unpaid', 'childSick', 'sickPay', 'parental'], unit)))],
        ['Netto', ...net.map(euro)],
      ],
    }
  }
  return {
    until: 'Zu Beginn der Schutzfrist',
    fields: [
      ['Beginn der Schutzfrist', formatDate(i.start)], ['Beginn der Beschäftigung', formatDate(e.start)], ['Letzter Tag mit Entgelt vor der Entbindung', formatDate(day)], ...(ends ? jobEnd(e) : []),
      ['Fehlzeit am Tag vor der Schutzfrist', missing], [`Netto in drei Monaten regelmäßig über ${limit / 100} €`, net.length > 0 && yes(above)], ['Entgeltart', payType && `${payType} ${payTypes[payType as keyof typeof payTypes]}`],
      ['Wöchentliche Arbeitszeit', (!above || jobs) && `${hours(weekHours(e))} Stunden`],
    ],
    tables: last3.length && (!above || jobs || ends) ? [table()] : [],
    gaps: last3.length ? [] : ['Abgerechneter Monat vor der Schutzfrist'],
    warnings: [e.contributionGroup[0] === '0' || e.privateHealth ? 'Ohne gesetzliche Krankenkasse zahlt das Bundesamt für Soziale Sicherung das Mutterschaftsgeld auf Antrag der Mitarbeiterin.' : '', last3.length > 0 && last3.length < 3 ? 'Es sind weniger als drei Monate abgerechnet.' : ''].filter(Boolean),
  }
}

function priorSick(i: SheetInput): Part {
  const list = i.absences.filter((x) => x.kind === 'sick' && x.end < i.start && x.end >= addMonths(i.start, -12)).sort((x, y) => x.start.localeCompare(y.start))
  return {
    until: 'Vor dem Ende der sechs Wochen',
    fields: [['Grund der Anforderung', '1 Arbeitsunfähigkeit wegen Krankheit'], ['Beginn der aktuellen Arbeitsunfähigkeit', formatDate(i.start)], ['Zu prüfende frühere Krankheiten', list.length || null]],
    tables: list.length ? [{ title: 'Frühere Krankheiten in zwölf Monaten', columns: ['', 'Beginn', 'Ende'], rows: list.map((x, n) => [String(n + 1), formatDate(x.start), formatDate(x.end)]) }] : [],
    gaps: list.length ? [] : ['Eine frühere Krankheit in den letzten zwölf Monaten'],
  }
}

function severalJobs(i: SheetInput): Part {
  const { months, gaps } = monthsOf(i)
  const own = new Map(months.map((m) => {
    const year = Number(m.slice(0, 4))
    const slips = [...i.person.known].filter(([x]) => x.startsWith(`${year}-`) && x <= m).sort(([x], [y]) => x.localeCompare(y)).map(([, k]) => k.slip)
    return [m, ownPay(slips, i.person.year(year, '0000'), svParams(year as SvYear))] as const
  }))
  const branches = [['Krankenversicherung', 0, 'kv'], ['Pflegeversicherung', 3, 'pv'], ['Rentenversicherung', 1, 'rvAlv'], ['Arbeitslosenversicherung', 2, 'alv']] as const
  const row = (part: 'regular' | 'once') => branches.map(([name, at, key]): [string, (m: string) => string] => [`${part === 'once' ? 'Einmalig' : 'Laufend'}, ${name}`, (m) => (/[1-4]/.test(i.person.record(m).contributionGroup[at]!) ? euro(inBranch(own.get(m)![part], key)) : 'keine Pflicht')])
  return {
    until: i.answers.asked ? `Abgeben bis ${formatDate(addDays(String(i.answers.asked), 42))}, möglichst mit der nächsten Abrechnung` : 'Mit der nächsten Abrechnung',
    fields: [['Angefordert am', i.answers.asked && formatDate(String(i.answers.asked))]],
    tables: monthTables(months, [['SV-Tage', (m) => String(i.person.known.get(m)!.slip.days.sv)], ...row('regular'), ...row('once')]), gaps,
  }
}

const builders: Record<RequestKindName, (i: SheetInput) => Part> = { sick: sickPay, childSick, maternity: maternityPay, prior: priorSick, multi: severalJobs, parental: payData, a1: a1Sheet }

export function requestSheet(i: SheetInput): RequestSheet {
  const e = i.person.record(monthOf(i.start))
  const s = payrollSettings(i.client)
  const kind = requestKind(i.kind)
  const own = builders[i.kind](i)
  const head: Fields = [
    ['Meldung', kind.code === 'A1' ? kind.title : `${kind.code} ${kind.title}`], ['Betriebsnummer des Arbeitgebers', s.companyNumber], ['Name des Arbeitgebers', i.client.name], ['Krankenkasse', e.insurer && `${insurerName(e.insurer)} (${e.insurer})`],
    ['Personalnummer', i.number], ['Versicherungsnummer', e.svNumber], ['Name', e.lastName], ['Vorname', e.firstName], ['Geburtsdatum', e.birthDate && formatDate(e.birthDate)],
  ]
  const open = asked(i.kind, i.answers).filter((q) => !q.optional && (i.answers[q.key] === undefined || i.answers[q.key] === null || i.answers[q.key] === '')).map((q) => q.label)
  return {
    until: own.until ?? '', tables: own.tables ?? [], warnings: own.warnings ?? [],
    fields: [...head, ...own.fields].filter((f): f is [string, string | number] => f[1] !== null && f[1] !== undefined && f[1] !== false && f[1] !== '').map(([k, v]) => [k, String(v)]),
    gaps: [...(s.companyNumber ? [] : ['Betriebsnummer des Arbeitgebers']), ...open, ...(own.gaps ?? [])],
  }
}
