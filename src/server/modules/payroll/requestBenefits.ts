import { addDays, addMonths, diffDays, formatDate, type IsoDate, today } from '../../../core/dates.ts'
import { type Cents, formatEuro as euro } from '../../../core/money.ts'
import { illnessStart, paidThrough } from '../../../core/payroll/gaps.ts'
import { isInstitution } from '../../../core/payroll/institutions.ts'
import { type MonthAbsence, sickEnds } from '../../../core/payroll/month.ts'
import type { EmployeeRecord } from '../../../core/payroll/record.ts'
import type { FieldValues } from '../../../core/payroll/recordFormat.ts'
import { type Answers, requestKind } from '../../../core/payroll/requestKinds.ts'
import { type PayLine, type Slip, sumLines } from '../../../core/payroll/slip.ts'
import type { Db } from '../../db.ts'
import { amounts, monthOf } from './requestAmounts.ts'
import { jobEnd, kids, lastYear, type PayBase, payBase } from './requestPay.ts'
import { svFileSettings } from './settings.ts'
import { type Fields, type Part, type SheetInput, type SheetTable, yes } from './requestParts.ts'

/** Sick pay, accident benefit and Übergangsgeld: certificates 01, 04, 11, 12, 21, 22 and 31 of the EEL procedure; those for a sick child are in requestChild.ts. */
export const text = (v: unknown): string | null => (v ? String(v) : null)
export const real = (list: (string | false | null | undefined)[]) => list.filter((x): x is string => Boolean(x))
const isPrivate = (e: EmployeeRecord) => (e.contributionGroup[0] === '0' && !['106', '109', '110', '190'].includes(e.personGroup)) || Boolean(e.privateHealth)
const small = (e: EmployeeRecord) => ['109', '110', '190'].includes(e.personGroup)
/** Why no statutory insurer pays; then the certificate cannot go out. `alone`: also for a small job, which gives no claim to Krankengeld of its own. */
export const noInsurer = (e: EmployeeRecord, alone = true): string =>
  isPrivate(e) ? 'Gesetzliche Krankenkasse: Privat Versicherte bekommen von ihr kein Geld. Ihre Versicherung fragt selbst nach dem Netto.'
  : alone && (small(e) || e.personGroup === '106') ? 'Anspruch auf Krankengeld: Ein Minijob, eine kurzfristige Beschäftigung oder eine Arbeit neben dem Studium gibt keinen.' : ''
/** Who has no claim against the health insurer gets the money from the accident insurance itself. */
export const accidentPays = (e: EmployeeRecord, a: Answers): boolean => a.direct === true || isPrivate(e) || small(e)
const member = 'Nur wenn die Person selbst Mitglied einer gesetzlichen Krankenkasse ist, also nicht über die Familie versichert.'

/** Sick note that covers a day, and the last day with pay. */
function sickness(i: SheetInput, e: EmployeeRecord) {
  const absence = i.absences.find((x) => x.kind === 'sick' && x.start <= i.start && x.end >= i.start)
  return { absence, paidUntil: absence ? paidThrough(e, absence, sickEnds(e, i.absences).get(absence.id)!) : null, first: absence && illnessStart(e, i.absences, absence).start }
}
/** The employer tops up the benefit by an amount that depends on it (wage type 6031). */
export const wantsAmount = (db: Db, employeeId: number, day: IsoDate): boolean =>
  db.value(`SELECT 1 FROM payRecurring WHERE employeeId = $employeeId AND nr = '6031' AND ("end" IS NULL OR "end" >= $day) UNION SELECT 1 FROM payMovements WHERE employeeId = $employeeId AND nr = '6031' AND month >= $month LIMIT 1`, { employeeId, day, month: monthOf(day) }) !== null

interface Words { start: string; during: string }
/** What the DBAL says: first day, how long the pay went on, end of the job, children, short-time work. */
function general(i: SheetInput, e: EmployeeRecord, base: PayBase, paidUntil: IsoDate | null, words: Words) {
  const a = i.answers
  const soon = e.end && e.end <= addMonths(i.start, 36) ? e : { ...e, end: null }
  const end = jobEnd(soon, text(a.endGiven), a.permitted === true)
  // Up to 50 euros a month beside the benefit are not named (3.5.1).
  const more = Number(a.during ?? 0) > 50_00 ? Number(a.during) : 0
  const saves = e.partialRetirement?.model === 'block' || Boolean(e.timeCredit && e.timeCredit.start <= i.start && (!e.timeCredit.end || e.timeCredit.end >= i.start))
  const winter = [['lagFrom1', 'lagTo1'], ['lagFrom2', 'lagTo2']].flatMap(([from, to], n) => (a.scaffolding === true && a[from!] && a[to!] ? [{ n: n + 1, from: String(a[from!]), to: String(a[to!]) }] : []))
  const asks = more > 0 || a.amount === true
  return {
    fields: [
      [words.start, formatDate(i.start)], ['Am ersten Tag noch gearbeitet', yes(a.workedFirstDay)], ['Entgelt fortgezahlt bis', paidUntil && formatDate(paidUntil)], ...end.fields,
      ['Beitragszuschlag für Kinderlose', yes(base.last?.sv.childless)], ['Kinder unter 25', kids(e, i.start)], ['Arbeitszeitmodell mit Wertguthaben', yes(saves)], ...winter.map((w): [string, string] => [`Lohnausgleich im Gerüstbau, Zeitraum ${w.n}`, `${formatDate(w.from)} bis ${formatDate(w.to)}`]), ...base.fields,
      [`Brutto im Monat während des ${words.during}`, more > 0 && euro(more)], ['Gezahlt bis', more > 0 && (a.duringUntil ? formatDate(String(a.duringUntil)) : 'laufend')], [`Höhe des ${words.during} angefordert`, yes(asks)],
    ] as Fields,
    blocks: {
      ...base.blocks,
      DBAL: [{ 'datum-ab': i.start, 'ae-ersttag': a.workedFirstDay ? 'J' : 'N', 'datum-egzbis': paidUntil, ...end.values, pflzuschlag: base.last?.sv.childless ? 'J' : 'N', 'kinder-unter-25': kids(e, i.start) ?? 0, arbzeitmod: saves ? 'J' : 'N', ...base.general, ...Object.assign({}, ...winter.map((w) => ({ [`lag-beginn-${w.n}`]: w.from, [`lag-ende-${w.n}`]: w.to }))) }],
      DBAE: [{ ...(base.blocks.DBAE as FieldValues[])[0], ...(more > 0 ? { 'waehreel-brutto': more, 'datum-ae-bis': a.duringUntil ? String(a.duringUntil) : '99999999' } : {}) }],
      rueckmeldung: asks ? 'J' : 'N',
    } as FieldValues,
    gaps: real([...base.gaps, end.gap]),
  }
}

export function sickPay(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const { absence, paidUntil, first } = sickness(i, e)
  const base = payBase(i, i.start, String(i.answers.payType ?? ''))
  const g = general(i, e, base, paidUntil, { start: 'Arbeitsunfähig ab', during: 'Krankengelds' })
  return {
    until: 'Sobald die Entgeltfortzahlung endet', fields: g.fields, tables: base.tables, record: g.blocks,
    gaps: real([noInsurer(e), !absence && 'Fehlzeit „Krank“ an diesem Tag', ...g.gaps]),
    warnings: real([
      absence && paidUntil && absence.end <= paidUntil && `Die Krankheit endet am ${formatDate(absence.end)}, das Entgelt läuft so lange weiter.`,
      first && first < i.start && `Die Krankheit begann schon am ${formatDate(first)}. Die Krankenkasse braucht eine Bescheinigung für den ersten Tag, nicht für jede Krankschreibung.`,
      i.start === e.start && 'Krank vom ersten Tag der Beschäftigung an: Die Bescheinigung ist nur nötig, wenn die Krankenkasse sie anfordert.',
      absence?.cause === 'accident' && 'Nach einem Arbeitsunfall gehört das Verletztengeld (21) dazu.', absence?.cause === 'cure' && 'Für eine Reha über die Rentenversicherung gehört das Übergangsgeld (11) dazu.',
      ...base.warnings,
    ]),
  }
}

/** 04: a companion of a disabled person in hospital (§ 44b SGB V). */
export function companion(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const paidUntil = text(i.answers.paidUntil) ?? addDays(i.start, -1)
  const base = payBase(i, i.start, String(i.answers.payType ?? ''))
  const g = general(i, e, base, paidUntil, { start: 'Mitaufnahme ab', during: 'Krankengelds' })
  return { until: 'Nach dem Ende der bezahlten Freistellung', fields: g.fields, tables: base.tables, record: g.blocks, gaps: real([noInsurer(e, false), ...g.gaps]), warnings: real([e.contributionGroup[0] !== '1' && !isPrivate(e) && member, ...base.warnings]) }
}

/** The accident insurer pays through the health insurer, unless it asked for the certificate itself (3.1.4). */
const institutionOf = (i: SheetInput) => text(i.answers.institution) ?? text(svFileSettings(i.client).accident.institution)
export const accidentFields = (i: SheetInput, direct: boolean): Fields => {
  const a = i.answers
  return [['Empfänger', direct ? 'Unfallversicherung' : 'Krankenkasse'], ['Tag des Versicherungsfalls', a.accident && formatDate(String(a.accident))], ['Unfallaktenzeichen', text(a.fileNumber)], ['Institutionskennzeichen der Unfallversicherung', institutionOf(i)]]
}
export const accidentValues = (i: SheetInput): FieldValues => ({ unfallaz: text(i.answers.fileNumber), 'v-tag': text(i.answers.accident), ikuv: institutionOf(i) })
export const accidentGaps = (i: SheetInput, direct: boolean, always: boolean): string[] => real([
  direct && !i.answers.fileNumber && 'Unfallaktenzeichen',
  (always || direct) && !isInstitution(institutionOf(i) ?? '', today()) && 'Unfallversicherungsträger',
])
/** One-time pay of twelve months in full: the ceilings do not count in the accident insurance (3.10.8). */
const allOnce = (i: SheetInput, last: string): Cents => lastYear(i, last).reduce((n, s) => n + sumLines(s.lines, (l) => (l.kind === 'earning' || l.kind === 'benefit') && l.sv === 'einmal'), Number(i.answers.earlier === true ? (i.answers.earlierOnceUv ?? i.answers.earlierOnceRv ?? 0) : 0))
const firstDay = (e: EmployeeRecord, day: IsoDate) => day === e.start && 'Einen bezahlten Tag vor diesem: Am ersten Tag der Beschäftigung ist das Geld nicht nach dem Entgelt hier zu rechnen'

/** 21: Verletztengeld. */
export function injury(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const { absence, paidUntil } = sickness(i, e)
  const direct = accidentPays(e, i.answers)
  const base = payBase(i, i.start, String(i.answers.payType ?? ''))
  const g = general(i, e, base, paidUntil, { start: 'Arbeitsunfähig ab', during: 'Verletztengelds' })
  const once = allOnce(i, base.month)
  return {
    until: 'Sobald die Entgeltfortzahlung endet',
    fields: [...accidentFields(i, direct), ...g.fields, ...base.surcharges.map((n, at): [string, string] => [`Steuer- und beitragsfreie Zuschläge, Zeitraum ${at + 1}`, euro(n)]), ['Einmalzahlungen in zwölf Monaten, Unfallversicherung', euro(once)]],
    tables: base.tables, record: { ...g.blocks, DBUN: [{ ...accidentValues(i), ...Object.fromEntries(base.surcharges.map((n, at) => [`zuschl-${at + 1}`, n])), ezuv: once }] },
    gaps: real([!absence && 'Fehlzeit „Krank“ an diesem Tag', firstDay(e, i.start), ...accidentGaps(i, direct, true), ...g.gaps]),
    warnings: real([direct && i.answers.direct !== true && toAccident, ...base.warnings]),
  }
}
export const toAccident = 'Für privat Versicherte und Minijobber zahlt die Unfallversicherung selbst. Die Bescheinigung geht deshalb an sie.'

/** Notes the insurers accept as proven: with a certificate, or entered without the staff file. */
function attested(db: Db, employeeId: number, absences: MonthAbsence[]): MonthAbsence[] {
  const open = new Set(db.all<{ ref: string }>("SELECT 'leave:' || id AS ref FROM hrAbsences WHERE employeeId = ? AND kind = 'sick' AND certificate <> 'received'", [employeeId]).map((r) => r.ref))
  const refs = new Map(db.all<{ id: number; ref: string | null }>("SELECT id, ref FROM payAbsences WHERE employeeId = ? AND kind = 'sick'", [employeeId]).map((r) => [r.id, r.ref]))
  return absences.filter((a) => a.kind === 'sick' && !open.has(refs.get(a.id) ?? '')).sort((a, b) => a.start.localeCompare(b.start))
}
const illnessTable = (list: { start: IsoDate; end: IsoDate }[]): SheetTable[] => (list.length ? [{ title: 'Frühere Krankheiten', columns: ['', 'Beginn', 'Ende'], rows: list.map((x, n) => [String(n + 1), formatDate(x.start), formatDate(x.end)]) }] : [])

/** Proven illnesses before one, as long as no more than six months lie between two, and the proven days in twelve months (3.12). `now`: the note of that day. */
export function illnessesBefore(db: Db, employeeId: number, absences: MonthAbsence[], start: IsoDate) {
  const all = attested(db, employeeId, absences)
  const now = absences.find((x) => x.kind === 'sick' && x.start <= start && x.end >= start)
  const list: MonthAbsence[] = []
  for (const x of all.filter((a) => a.end < start).reverse()) if (x.end >= addMonths(list[0]?.start ?? start, -6)) list.unshift(x)
  const recent = all.filter((a) => a.end >= addMonths(start, -12) && a.start <= start)
  const upTo = now && now.end > addDays(today(), 7) ? addDays(today(), 7) : now?.end
  return { now, proven: Boolean(now && all.includes(now)), list, days: recent.reduce((n, a) => n + Math.max(0, diffDays(a.start, a === now && upTo ? upTo : a.end) + 1), 0) }
}
/** Before that the six weeks cannot run out. */
export const leastDays = 30

/** 41: asks which earlier illnesses count. */
export function priorSick(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const { now, proven, list, days } = illnessesBefore(i.person.shared.db, i.person.employee.id, i.absences, i.start)
  const cure = now?.cause === 'cure'
  return {
    until: 'Vor dem Ende der sechs Wochen',
    fields: [['Grund der Anforderung', cure ? '2 Vorsorge oder Reha' : '1 Arbeitsunfähigkeit wegen Krankheit'], ['Beginn der aktuellen Arbeitsunfähigkeit', formatDate(i.start)], ['Zu prüfende frühere Krankheiten', list.length || null], ['Bescheinigte Tage in zwölf Monaten', days]],
    tables: illnessTable(list), record: { DBVO: [{ grundav: cure ? 2 : 1, 'au-ab-ag': i.start, list: list.map((x) => ({ 'beginn-au': x.start, 'ende-au': x.end })) }], rueckmeldung: 'N' },
    gaps: real([
      noInsurer(e), !now ? 'Fehlzeit „Krank“ an diesem Tag' : !proven && 'Krankschreibung zur aktuellen Krankheit, die als vorgelegt vermerkt ist',
      !list.length && 'Eine bescheinigte frühere Krankheit, die höchstens sechs Monate vorher endete', list.length > 0 && days < leastDays && 'Zusammen mindestens 30 bescheinigte Tage in zwölf Monaten. Vorher sind die sechs Wochen nicht in Gefahr',
    ]),
  }
}

/** Earlier illnesses that shortened the continued pay: those the insurer has confirmed (answer 61), for the privately insured those entered as the same illness (3.12). */
function countedIllnesses(i: SheetInput, e: EmployeeRecord, day: IsoDate): { start: IsoDate; end: IsoDate }[] {
  if (isPrivate(e)) {
    const now = i.absences.find((x) => x.kind === 'sick' && x.start <= day && x.end >= day)
    return i.absences.filter((x) => x.kind === 'sick' && x.end < day && Boolean(x.sameRef) && x.sameRef === now?.sameRef).sort((a, b) => a.start.localeCompare(b.start))
  }
  const answers = i.person.shared.db.all<{ data: string }>("SELECT data FROM payAnswers WHERE clientId = ? AND employeeId = ? AND kind = 'benefit' AND json_extract(data, '$.earlier') IS NOT NULL AND json_extract(data, '$.created') >= ? ORDER BY id DESC LIMIT 1", [i.client.id, i.person.employee.id, day])
  const list = (JSON.parse(answers[0]?.data ?? '{"earlier":{"list":[]}}') as { earlier: { list: { from: IsoDate; to: IsoDate; counts: string | null; partFrom: IsoDate | null; partTo: IsoDate | null }[] } }).earlier.list
  return list.flatMap((l) => (l.to >= day ? [] : l.counts === '1' ? [{ start: l.from, end: l.to }] : l.counts === '5' && l.partFrom && l.partTo ? [{ start: l.partFrom, end: l.partTo }] : [])).sort((a, b) => a.start.localeCompare(b.start))
}
const inKind = (l: PayLine) => l.kind === 'benefit' && l.sv === 'laufend'

/** 11, 12, 22 and 31: Übergangsgeld during rehabilitation or measures for a new job. */
export function rehabilitation(i: SheetInput): Part {
  const e = i.person.record(monthOf(i.start))
  const a = i.answers
  const code = requestKind(i.kind).code
  const [pension, accident] = [code === '11' || code === '12', code === '22']
  const { absence, paidUntil: sickUntil } = sickness(i, e)
  // Sick before without a break: the months before the illness count, and the illness is named.
  const before = i.absences.find((x) => x.kind === 'sick' && x.start < i.start && x.end >= addDays(i.start, -1))
  const chain = before && illnessStart(e, i.absences, before)
  const day = chain?.start ?? i.start
  const paidUntil = text(a.paidUntil) ?? (code === '11' && sickUntil ? sickUntil : chain ? paidThrough(e, chain, sickEnds(e, i.absences).get(chain.id)!) : addDays(i.start, -1))
  const last = chain && paidUntil >= i.start && code !== '11' ? addDays(i.start, -1) : paidUntil
  const base = payBase(i, day, String(a.payType ?? ''), 'pension')
  const g = general(i, e, base, last, { start: 'Maßnahme ab', during: 'Übergangsgelds' })
  const counted = pension ? countedIllnesses(i, e, day) : []
  const illnesses = [...counted, ...(chain && pension ? [{ start: chain.start, end: addDays(i.start, -1) }] : [])]
  // What goes on during the measure is taken from the last pay unless it was typed in.
  const slip: Slip | null = code === '11' ? null : base.last
  const going = slip && base.month === slip.month ? amounts(i, slip.month, { lines: inKind, ordinary: true }) : { gross: 0, net: 0 }
  const typed = (key: string, own: Cents) => (a[key] === null || a[key] === undefined ? own : Number(a[key]))
  const savings = typed('savings', slip ? sumLines(slip.lines, (l) => l.nr === '5000') : 0)
  const gross = typed('kindGross', going.gross)
  const net = gross ? typed('kindNet', a.kindGross === null || a.kindGross === undefined ? going.net : 0) : 0
  const training = e.personGroup === '102' || e.personGroup === '141'
  const midijob = Boolean(base.last?.sv.midijob)
  const once = allOnce(i, base.month)
  const job = text(a.job) ?? (e.activityKey ? e.activityKey.slice(0, 5) : null)
  return {
    until: 'Vor Beginn der Maßnahme, spätestens mit der nächsten Abrechnung',
    fields: [
      ...(accident ? accidentFields(i, true) : [['Empfänger', pension ? 'Deutsche Rentenversicherung' : 'Bundesagentur für Arbeit']] as Fields), ...g.fields,
      ['Beschäftigt seit', !accident && formatDate(e.start)], ['Beschäftigt bis', !accident && e.end && formatDate(e.end)], ['Beschäftigt als', !accident && job], ['Ausbildungsverhältnis', yes(training)],
      ['Kürzere Entgeltfortzahlung wegen Vorerkrankungen', pension && yes(counted.length)], ['Weitergezahlte vermögenswirksame Leistungen im Monat', savings > 0 && euro(savings)],
      ['Weitergezahlte Sachbezüge und Teilentgelte, brutto', gross > 0 && euro(gross)], ['Weitergezahlte Sachbezüge und Teilentgelte, netto', gross > 0 && euro(net)], ['Übergangsbereich', pension && yes(midijob)],
      ...(accident ? base.surcharges.map((n, at): [string, string] => [`Steuer- und beitragsfreie Zuschläge, Zeitraum ${at + 1}`, euro(n)]) : []), ['Einmalzahlungen in zwölf Monaten, Unfallversicherung', accident && euro(once)],
    ],
    tables: [...base.tables, ...illnessTable(illnesses)],
    record: {
      ...g.blocks,
      ...(accident ? { DBUN: [{ ...accidentValues(i), ...Object.fromEntries(base.surcharges.map((n, at) => [`zuschl-${at + 1}`, n])), ezuv: once }] } : {}),
      ...(illnesses.length ? { DBVO: [{ grundav: 3, 'au-ab-ag': i.start, list: illnesses.map((x) => ({ 'beginn-au': x.start, 'ende-au': x.end, 'kz-au': 1 })) }] } : {}),
      DBLT: [{ ...(accident ? {} : { 'bv-seit': e.start, 'bv-bis': e.end, 'bv-als': job }), ausbverh: training ? 'J' : 'N', ...(pension ? { vorer: counted.length ? 'J' : 'N', 'ae-uebergangsbereich': midijob ? 'J' : 'N' } : {}), vwl: savings, 'brutto-sb': gross, 'netto-sb': net }],
    },
    gaps: real([
      pension && e.contributionGroup[1] !== '1' && 'Pflichtversicherung in der Rentenversicherung: Ohne sie zahlt sie kein Übergangsgeld',
      code === '11' && !absence && 'Fehlzeit „Krank“ an diesem Tag, auch für eine Kur', code !== '31' && firstDay(e, day),
      pension && !e.svNumber && 'Versicherungsnummer', code === '12' && !job && 'Beschäftigt als', net > gross && 'Netto, das nicht über dem Brutto liegt', ...(accident ? accidentGaps(i, true, true) : []), ...g.gaps,
    ]),
    warnings: real([
      pension && !isPrivate(e) && !counted.length && Boolean(absence ?? chain) && paidUntil < addDays(day, 41) && paidUntil >= day && 'Die Entgeltfortzahlung war kürzer als sechs Wochen. Lag das an früheren Krankheiten, dann zuerst die Vorerkrankungen anfragen (41): Nur was die Krankenkasse bestätigt hat, geht mit.',
      ...base.warnings,
    ]),
  }
}
