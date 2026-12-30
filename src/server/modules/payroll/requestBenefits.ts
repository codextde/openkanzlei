import { addDays, addMonths, diffDays, endOfMonth, formatDate, type IsoDate, weekday } from '../../../core/dates.ts'
import { type Cents, formatEuro as euro } from '../../../core/money.ts'
import { type MonthAbsence, sickEnds } from '../../../core/payroll/month.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { requestKind } from '../../../core/payroll/requestKinds.ts'
import { sumLines } from '../../../core/payroll/slip.ts'
import type { Fiction } from './compute.ts'
import { amounts, before, jobEnd, kids, lastYear, monthOf, type PayBase, payBase, withConversion } from './requestPay.ts'
import { svFileSettings } from './settings.ts'
import { type Fields, type Part, type SheetInput, type SheetTable, yes } from './requestParts.ts'

/** Sick pay, accident benefit and Übergangsgeld: certificates 01, 02, 04, 11, 12, 21, 22, 23 and 31 of the EEL procedure. */
const text = (v: unknown): string | null => (v ? String(v) : null)
const real = (list: (string | false | null | undefined)[]) => list.filter((x): x is string => Boolean(x))
const mini = (e: EmployeeRecord) => e.contributionGroup[0] === '6' || e.contributionGroup === '0000'
export const noInsurer = (e: EmployeeRecord) => (mini(e) ? 'Ein Minijob oder eine kurzfristige Beschäftigung gibt keinen Anspruch auf Krankengeld.' : e.contributionGroup[0] === '0' || e.privateHealth ? 'Privat Versicherte bekommen kein Krankengeld der gesetzlichen Kasse. Ihre Versicherung fragt selbst nach dem Netto.' : '')

/** Sick note that covers a day, and the last day with pay. */
function sickness(i: SheetInput, e: EmployeeRecord) {
  const absence = i.absences.find((x) => x.kind === 'sick' && x.start <= i.start && x.end >= i.start)
  return { absence, paidUntil: absence ? addDays(sickEnds(e, i.absences).get(absence.id)!, -1) : null }
}
interface Words { start: string; during: string }
/** What the DBAL says: first day, how long the pay went on, end of the job, children, short-time work. */
function general(i: SheetInput, e: EmployeeRecord, base: PayBase, paidUntil: IsoDate | null, words: Words) {
  const a = i.answers
  const soon = e.end && e.end <= addMonths(i.start, 36) ? e : { ...e, end: null }
  const end = jobEnd(soon, text(a.endGiven))
  const more = Number(a.during ?? 0)
  const block = e.partialRetirement?.model === 'block'
  return {
    fields: [
      [words.start, formatDate(i.start)], ['Am ersten Tag noch gearbeitet', yes(a.workedFirstDay)], ['Entgelt fortgezahlt bis', paidUntil && formatDate(paidUntil)], ...end.fields,
      ['Beitragszuschlag für Kinderlose', yes(base.last?.sv.childless)], ['Kinder unter 25', kids(e, i.start)], ['Arbeitszeitmodell mit Wertguthaben', yes(block)], ...base.fields,
      [`Brutto im Monat während des ${words.during}`, more > 0 && euro(more)], ['Gezahlt bis', more > 0 && (a.duringUntil ? formatDate(String(a.duringUntil)) : 'laufend')],
    ] as Fields,
    blocks: {
      ...base.blocks,
      DBAL: [{ 'datum-ab': i.start, 'ae-ersttag': a.workedFirstDay ? 'J' : 'N', 'datum-egzbis': paidUntil, ...end.values, pflzuschlag: base.last?.sv.childless ? 'J' : 'N', 'kinder-unter-25': kids(e, i.start) ?? 0, arbzeitmod: block ? 'J' : 'N', ...base.general }],
      DBAE: [{ ...(base.blocks.DBAE as FieldValues[])[0], ...(more > 0 ? { 'waehreel-brutto': more, 'datum-ae-bis': a.duringUntil ? String(a.duringUntil) : '99999999' } : {}) }],
      rueckmeldung: more > 0 ? 'J' : 'N',
    } as FieldValues,
    gaps: real([...base.gaps, end.gap]),
  }
}

export function sickPay(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const { absence, paidUntil } = sickness(i, e)
  const g = general(i, e, payBase(i, i.start, String(i.answers.payType ?? '')), paidUntil, { start: 'Arbeitsunfähig ab', during: 'Krankengelds' })
  return {
    until: 'Sobald die Entgeltfortzahlung endet', fields: g.fields, tables: payTables(i), record: g.blocks,
    gaps: real([!absence && 'Fehlzeit „Krank“ an diesem Tag', ...g.gaps]),
    warnings: real([noInsurer(e), absence && paidUntil && absence.end <= paidUntil && `Die Krankheit endet am ${formatDate(absence.end)}, das Entgelt läuft so lange weiter.`]),
  }
}
const payTables = (i: SheetInput, day = i.start, office: 'health' | 'pension' = 'health') => payBase(i, day, String(i.answers.payType ?? ''), office).tables

/** 04: a companion of a disabled person in hospital (§ 44b SGB V). */
export function companion(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const paidUntil = text(i.answers.paidUntil) ?? addDays(i.start, -1)
  const g = general(i, e, payBase(i, i.start, String(i.answers.payType ?? '')), paidUntil, { start: 'Mitaufnahme ab', during: 'Krankengelds' })
  return { until: 'Nach dem Ende der bezahlten Freistellung', fields: g.fields, tables: payTables(i), record: g.blocks, gaps: g.gaps, warnings: real([e.contributionGroup[0] === '0' && !mini(e) && noInsurer(e)]) }
}

/** The accident insurer pays through the health insurer, unless it asked for the certificate itself (3.1.4). */
const institutionOf = (i: SheetInput) => text(i.answers.institution) ?? text(svFileSettings(i.client).accident.institution)
const accidentFields = (i: SheetInput): Fields => {
  const a = i.answers
  return [['Empfänger', a.direct ? 'Unfallversicherung' : 'Krankenkasse'], ['Tag des Versicherungsfalls', a.accident && formatDate(String(a.accident))], ['Unfallaktenzeichen', text(a.fileNumber)], ['Institutionskennzeichen der Unfallversicherung', institutionOf(i)]]
}
const accidentValues = (i: SheetInput): FieldValues => ({ unfallaz: text(i.answers.fileNumber), 'v-tag': text(i.answers.accident), ikuv: institutionOf(i) })
const accidentGaps = (i: SheetInput, always: boolean): string[] => real([
  i.answers.direct === true && !i.answers.fileNumber && 'Unfallaktenzeichen',
  (always || i.answers.direct === true) && !/^\d{9}$/.test(institutionOf(i) ?? '') && 'Institutionskennzeichen der Unfallversicherung mit neun Ziffern',
])
const directOnly = (i: SheetInput, e: EmployeeRecord): string => (i.answers.direct !== true && (mini(e) || e.contributionGroup[0] === '0' || Boolean(e.privateHealth)) ? 'Für privat Versicherte und Minijobber zahlt die Unfallversicherung selbst. Sie schickt dafür ein Schreiben mit allen Angaben.' : '')
/** One-time pay of twelve months in full: the ceilings do not count in the accident insurance (3.10.8). */
const allOnce = (i: SheetInput, day: IsoDate): Cents => lastYear(i, day).reduce((n, s) => n + sumLines(s.lines, (l) => (l.kind === 'earning' || l.kind === 'benefit') && l.sv === 'einmal'), 0)

/** 21: Verletztengeld. */
export function injury(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const { absence, paidUntil } = sickness(i, e)
  const base = payBase(i, i.start, String(i.answers.payType ?? ''))
  const g = general(i, e, base, paidUntil, { start: 'Arbeitsunfähig ab', during: 'Verletztengelds' })
  const once = allOnce(i, i.start)
  return {
    until: 'Sobald die Entgeltfortzahlung endet',
    fields: [...accidentFields(i), ...g.fields, ...base.surcharges.map((n, at): [string, string] => [`Steuer- und beitragsfreie Zuschläge, Zeitraum ${at + 1}`, euro(n)]), ['Einmalzahlungen in zwölf Monaten, Unfallversicherung', euro(once)]],
    tables: base.tables, record: { ...g.blocks, DBUN: [{ ...accidentValues(i), ...Object.fromEntries(base.surcharges.map((n, at) => [`zuschl-${at + 1}`, n])), ezuv: once }] },
    gaps: real([!absence && 'Fehlzeit „Krank“ an diesem Tag', ...accidentGaps(i, true), ...g.gaps]),
    warnings: real([directOnly(i, e)]),
  }
}

/** Earlier illnesses of the last twelve months, newest first. */
export const earlierIllnesses = (i: SheetInput, day: IsoDate) => i.absences.filter((x) => x.kind === 'sick' && x.end < day && x.end >= addMonths(day, -12)).sort((x, y) => x.start.localeCompare(y.start))
export const illnessTable = (list: MonthAbsence[]): SheetTable[] => (list.length ? [{ title: 'Frühere Krankheiten in zwölf Monaten', columns: ['', 'Beginn', 'Ende'], rows: list.map((x, n) => [String(n + 1), formatDate(x.start), formatDate(x.end)]) }] : [])

/** 11, 12, 22 and 31: Übergangsgeld during rehabilitation or measures for a new job. */
export function rehabilitation(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const a = i.answers
  const code = requestKind(i.kind).code
  const pension = code === '11' || code === '12'
  const { absence, paidUntil: sickUntil } = sickness(i, e)
  // Sick before without a break: the months before the illness count, and the illness is named.
  const chain = i.absences.find((x) => x.kind === 'sick' && x.start < i.start && x.end >= addDays(i.start, -1))
  const day = chain?.start ?? i.start
  const paidUntil = text(a.paidUntil) ?? (code === '11' && sickUntil ? sickUntil : chain ? addDays(sickEnds(e, i.absences).get(chain.id)!, -1) : addDays(i.start, -1))
  const last = chain && paidUntil >= i.start && code !== '11' ? addDays(i.start, -1) : paidUntil
  const base = payBase(i, day, String(a.payType ?? ''), code === '22' ? 'health' : 'pension')
  const g = general(i, e, base, last, { start: 'Maßnahme ab', during: 'Übergangsgelds' })
  const counted = pension && a.counted === true ? earlierIllnesses(i, day) : []
  const illnesses = [...counted, ...(chain && pension ? [{ ...chain, end: addDays(i.start, -1) }] : [])]
  const [gross, net, savings] = [Number(a.kindGross ?? 0), Number(a.kindNet ?? 0), Number(a.savings ?? 0)]
  const training = e.personGroup === '102' || e.personGroup === '141'
  const midijob = Boolean(base.last?.sv.midijob)
  const once = allOnce(i, day)
  const job = text(a.job) ?? (e.activityKey ? e.activityKey.slice(0, 5) : null)
  return {
    until: 'Vor Beginn der Maßnahme, spätestens mit der nächsten Abrechnung',
    fields: [
      ...(code === '22' ? accidentFields({ ...i, answers: { ...a, direct: true } }) : [['Empfänger', pension ? 'Deutsche Rentenversicherung' : 'Bundesagentur für Arbeit']] as Fields), ...g.fields,
      ['Beschäftigt seit', code !== '22' && formatDate(e.start)], ['Beschäftigt bis', code !== '22' && e.end && formatDate(e.end)], ['Beschäftigt als', code !== '22' && job], ['Ausbildungsverhältnis', yes(training)],
      ['Kürzere Entgeltfortzahlung wegen Vorerkrankungen', pension && yes(counted.length)], ['Weitergezahlte vermögenswirksame Leistungen im Monat', savings > 0 && euro(savings)],
      ['Weitergezahlte Sachbezüge und Teilentgelte, brutto', gross > 0 && euro(gross)], ['Weitergezahlte Sachbezüge und Teilentgelte, netto', gross > 0 && euro(net)], ['Übergangsbereich', pension && yes(midijob)],
      ...(code === '22' ? base.surcharges.map((n, at): [string, string] => [`Steuer- und beitragsfreie Zuschläge, Zeitraum ${at + 1}`, euro(n)]) : []), ['Einmalzahlungen in zwölf Monaten, Unfallversicherung', code === '22' && euro(once)],
    ],
    tables: [...base.tables, ...illnessTable(illnesses)],
    record: {
      ...g.blocks,
      ...(code === '22' ? { DBUN: [{ ...accidentValues(i), ...Object.fromEntries(base.surcharges.map((n, at) => [`zuschl-${at + 1}`, n])), ezuv: once }] } : {}),
      ...(illnesses.length ? { DBVO: [{ grundav: 3, 'au-ab-ag': i.start, list: illnesses.map((x) => ({ 'beginn-au': x.start, 'ende-au': x.end, 'kz-au': 1 })) }] } : {}),
      DBLT: [{ ...(code === '22' ? {} : { 'bv-seit': e.start, 'bv-bis': e.end, 'bv-als': job }), ausbverh: training ? 'J' : 'N', ...(pension ? { vorer: counted.length ? 'J' : 'N', 'ae-uebergangsbereich': midijob ? 'J' : 'N' } : {}), vwl: savings, 'brutto-sb': gross, 'netto-sb': gross ? net : 0 }],
    },
    gaps: real([
      code === '11' && !absence && 'Fehlzeit „Krank“ an diesem Tag, auch für eine Kur', a.counted === true && !counted.length && pension && 'Eine frühere Krankheit in den letzten zwölf Monaten',
      pension && !e.svNumber && 'Versicherungsnummer', code === '12' && !job && 'Beschäftigt als', net > gross && 'Netto, das nicht über dem Brutto liegt', ...(code === '22' ? accidentGaps({ ...i, answers: { ...a, direct: true } }, true) : []), ...g.gaps,
    ]),
    warnings: real([a.counted === true && 'Bitte nur Krankheiten nennen, die die Krankenkasse als anrechenbar gemeldet hat (Grund 61). Andere vorher bei den Fehlzeiten prüfen.']),
  }
}

/** 02 and 23: days off for a sick or injured child. */
export function childSick(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.end))
  const a = i.answers
  const accident = i.kind === 'childInjury'
  const kind = requestKind('childSick').questions.find((q) => q.key === 'paidLeave')!.options!
  const full = a.paidLeave === '4'
  const overlap = (x: MonthAbsence, from: IsoDate, to: IsoDate) => Math.max(0, diffDays(x.start > from ? x.start : from, x.end < to ? x.end : to) + 1)
  const away = i.absences.filter((x) => x.kind === 'childSick')
  const months: string[] = []
  for (let m = monthOf(i.start); m <= monthOf(i.end); m = before(m, -1)) months.push(m)
  const lost = { gross: 0, net: 0, extra: 0 }
  for (const m of full ? [] : months) {
    const [first, last] = [`${m}-01`, endOfMonth(`${m}-01`)]
    const all = away.reduce((n, x) => n + overlap(x, first, last), 0)
    const known = i.person.known.get(m)
    if (!all || !known) continue
    const rule: Fiction = { lines: withConversion, ordinary: true }
    const [with1, with2] = [amounts(i, m, { ...rule, paid: (x) => x.kind === 'childSick' }), amounts(i, m, rule)]
    const part = overlap({ id: 0, kind: 'childSick', start: i.start, end: i.end }, first, last)
    lost.gross += Math.round((with1.gross - with2.gross) * (part / all))
    lost.net += Math.round((with1.net - with2.net) * (part / all))
  }
  if (accident) lost.extra = Number(a.lostExtra ?? 0)
  let workdays = 0
  for (let d = i.start; d <= i.end; d = addDays(d, 1)) if (e.week[weekday(d) - 1]!) workdays++
  const once = lastYear(i).some((s) => s.sv.once.rvAlv + s.sv.once.kv > 0)
  const claim = Number(a.paidLeave ?? 0)
  const paidDays = claim === 4 ? workdays : claim === 0 ? Number(a.paidDays ?? 0) : 0
  const paidTo = (() => {
    let left = paidDays
    for (let d = i.start; d <= i.end; d = addDays(d, 1)) if (e.week[weekday(d) - 1]! && --left <= 0) return d
    return i.end
  })()
  const end = e.end && e.end <= addMonths(i.start, 36) ? e.end : null
  return {
    until: 'Mit der Abrechnung des Monats',
    fields: [
      ...(accident ? accidentFields(i) : []), ['Beschäftigung endet zum', end && formatDate(end)], ['Freigestellt vom', formatDate(i.start)], ['Freigestellt bis', formatDate(i.end)], ['Am ersten Tag gearbeitet und voll bezahlt', yes(a.workedFirstDay)], ['Arbeitstage', workdays],
      ['Anspruch auf bezahlte Freistellung', a.paidLeave !== undefined && a.paidLeave !== null && `${a.paidLeave} ${kind[String(a.paidLeave)]}`], ['Bezahlte Arbeitstage im Zeitraum', a.paidLeave === '0' && Number(a.paidDays ?? 0)], ['Bezahlte Tage vorher im Kalenderjahr', Number(a.paidDaysYear ?? 0)],
      ['Ausgefallenes Brutto', !full && euro(lost.gross)], ['Ausgefallenes Netto', !full && euro(lost.net)], ['Ausgefallene steuer- und beitragsfreie Zuschläge', accident && euro(lost.extra)],
      ['Einmalzahlungen in zwölf Monaten', yes(once)], ['Kinder unter 25', kids(e, i.start)],
    ],
    record: {
      DBFR: [{ 'ende-bv-zum': end, 'freist-vom': i.start, 'freist-bis': i.end, 'vae-ersttag': a.workedFirstDay ? 'J' : 'N', tage: workdays, keinefreist: claim, begrzfreist: paidDays, ...(paidDays ? { 'bezfreist-vom': i.start, 'bezfreist-bis': paidTo } : {}), 'bezfreist-jahr': Number(a.paidDaysYear ?? 0), freistbrutto: lost.gross, freistnetto: lost.net, freistez: once ? 'J' : 'N', 'kinder-unter-25': kids(e, i.start) ?? 0 }],
      ...(accident ? { DBUN: [{ ...accidentValues(i), ...(i.answers.direct === true ? {} : { ikuv: null }), freistzuschl: lost.extra }] } : {}), rueckmeldung: 'N',
    },
    gaps: real([!away.some((x) => overlap(x, i.start, i.end)) && 'Fehlzeit „Kind krank“ in diesem Zeitraum', ...months.filter((m) => !i.person.known.has(m)).map((m) => `Festgeschriebene Abrechnung ${m.slice(5)}/${m.slice(0, 4)}`), claim === 0 && !Number(a.paidDays ?? 0) && 'Bezahlte Arbeitstage in diesem Zeitraum', ...(accident ? accidentGaps(i, false) : [])]),
    warnings: real([accident ? directOnly(i, e) : noInsurer(e), full && 'Bei voller Bezahlung kann die Meldung entfallen, solange die Krankenkasse nicht nachfragt.']),
  }
}
