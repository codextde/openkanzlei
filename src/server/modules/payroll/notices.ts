import { addDays, formatMonth, localDay, today } from '../../../core/dates.ts'
import { releasedOn } from '../../../core/payroll/accident.ts'
import { isCasual } from '../../../core/payroll/casual.ts'
import { casualNotices } from '../../../core/payroll/casualNotices.ts'
import { type NoticeDraft, noticeReasons, notices } from '../../../core/payroll/deuev.ts'
import { formatEuro } from '../../../core/money.ts'
import { banChanges, duringBan } from '../../../core/payroll/infection.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { pensionerProblems } from '../../../core/payroll/pensioner.ts'
import { type EmployeeRecord, fullName, sexes } from '../../../core/payroll/record.ts'
import { statusMark } from '../../../core/payroll/svBuild.ts'
import { isSvNumber } from '../../../core/payroll/checks.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { placeOf } from '../practice/place.ts'
import { foreignTimes } from './abroad.ts'
import { Case, shared } from './compute.ts'
import { currentDays } from './effective.ts'
import type { ReportCarry } from './carry.ts'
import { absences, type Change, employees, lastDay, recordAt } from './service.ts'
import { hoursWorked, samePeople } from './accidentProof.ts'
import { monthlyPay } from './monthlyReport.ts'
import { undivided } from './monthParts.ts'
import { accidentAccounts, accidentCap, payrollSettings, payTo } from './settings.ts'
import { readStored, zReview } from './stored.ts'
import { freeRecord } from './transport/records.ts'

export interface NoticeRow {
  id: number
  employeeId: number
  key: string
  reason: NoticeDraft['reason']
  start: string
  due: string
  data: string
  /** replaced: submitted, but withdrawn since by a cancellation. */
  state: 'open' | 'submitted' | 'replaced'
  /** This row withdraws an earlier notice. */
  cancels: number | null
  submittedAt: string | null
  ticket: string | null
  createdAt: string
  clientId: number
  /** Master data as they were reported, JSON. */
  record: string | null
  /** Stands for the data the notice follows from; '' in rows of earlier versions. */
  source: string | null
  review: string | null
}

export const firstMonth = (db: Db, client: Client): string =>
  payrollSettings(client).since || db.value<string>("SELECT MIN(month) FROM payRuns WHERE clientId = ? AND status = 'locked'", [client.id]) || today().slice(0, 7)

/** Master data a notice repeats; a cancellation has to say what was sent before. */
const reportedKeys = ['firstName', 'lastName', 'title', 'birthName', 'birthDate', 'birthPlace', 'birthCountry', 'sex', 'nationality', 'street', 'zip', 'city', 'country', 'svNumber', 'activityKey', 'kind', 'family', 'shareholder', 'seasonal', 'taxMode', 'taxIdNumber', 'hazardClass', 'otherJobs', 'sea', 'insurer', 'site'] as const satisfies (keyof EmployeeRecord)[]
export type Reported = Pick<EmployeeRecord, (typeof reportedKeys)[number]>
const personKeys = ['firstName', 'lastName', 'title', 'street', 'zip', 'city', 'country', 'svNumber'] as const satisfies (keyof Reported)[]
/** The record a notice speaks of: the job on its day, name and address as they are now. */
export function noticeRecordOf(history: Change[], d: Pick<NoticeDraft, 'start' | 'end'>): EmployeeRecord {
  const day = d.end ?? d.start
  const now = recordAt(history, day > today() ? day : today())
  return { ...recordAt(history, day), ...Object.fromEntries(personKeys.map((k) => [k, now[k]])) }
}
const pick = (e: EmployeeRecord): Reported => Object.fromEntries(reportedKeys.map((k) => [k, e[k] ?? null])) as Reported

/** Contents that make a correction necessary when they differ from what was sent (GemRS Meldeverfahren, 1.2.8); a new name, address or nationality does not. */
function differs(row: NoticeRow, d: NoticeDraft, e: Reported): boolean {
  const sent = JSON.parse(row.data) as NoticeDraft
  const yearly = d.reason === '92'
  const ignored = ['due', 'moved', 'leaveFrom', 'without', 'address', 'corrected', 'undivided', ...(yearly ? ['insurer', 'hours', 'personGroup', 'contributionGroup'] : [])]
  // Older rows lack what later versions report as well.
  if (Object.keys(sent).some((k) => !ignored.includes(k) && JSON.stringify(sent[k as keyof NoticeDraft]) !== JSON.stringify(d[k as keyof NoticeDraft]))) return true
  if (!row.record || row.state === 'open') return false
  const before = JSON.parse(row.record) as Reported
  const said = (x: Reported) => JSON.stringify([
    x.site ?? null,
    ...(yearly || ['17', '37', '20', '58'].includes(d.reason) ? [] : [x.activityKey]),
    ...(d.reason === '10' || d.reason === '40' ? [statusMark(x), x.seasonal] : []),
    ...(d.personGroup === '109' && !yearly ? [x.taxMode === 'flat2'] : []),
  ])
  return said(before) !== said(e)
}
/** What the program would report today instead of a notice that is out, although nobody has changed the data. */
export interface Review {
  drafts: NoticeDraft[]
  /** Somebody decided to leave the old notice as it is. */
  kept: boolean
}
const family = (reason: string) => (reason === '92' ? 'accident' : reason === '17' || reason === '37' ? 'leave' : reason === '20' ? 'instant' : reason === '58' ? 'monthly' : 'pay')
const overlap = (row: NoticeRow, d: NoticeDraft): boolean => {
  const sent = JSON.parse(row.data) as NoticeDraft
  return family(row.reason) === family(d.reason) && d.start <= (sent.end ?? addDays(row.start, 60)) && (d.end ?? addDays(d.start, 60)) >= row.start
}
const keyOf = (d: NoticeDraft) => `${d.reason}:${d.start}${d.contributionGroup === '6000' ? ':6' : ''}`

const hasEnd = (d: NoticeDraft) => /^3[0-5]$/.test(d.reason)
/** The registration after an end that itself waits for a decision: it goes the same way. */
function returnAfter(ends: NoticeDraft[], drafts: NoticeDraft[]): NoticeDraft[] {
  return ends.filter(hasEnd).flatMap((off) => {
    const next = drafts.find((d) => family(d.reason) === 'pay' && d.start > off.end!)
    return next && next.end === null ? [next] : []
  })
}

/** Compares what has to be reported with what is on file. New data after submission become a cancellation and a new notice; a program that works something out differently only asks. */
export function refreshNotices(db: Db, client: Client): void {
  const all = shared(db, client)
  const since = firstMonth(db, client)
  const until = all.lockedMonths.at(-1) ?? '0000-01'
  const place = placeOf(db, client.id)
  const asked = db.all<{ employeeId: number; end: string }>('SELECT employeeId, "end" FROM payRequests WHERE clientId = ? AND kind = \'pension\' ORDER BY "end"', [client.id])
  const monthly = db.all<{ employeeId: number; start: string; end: string; asked: string | null; createdAt: string }>("SELECT employeeId, start, \"end\", json_extract(data, '$.asked') AS asked, createdAt FROM payRequests WHERE clientId = ? AND kind = 'multi' AND state = 'open' ORDER BY id", [client.id])
  const carried = Map.groupBy(db.all<{ employeeId: number; year: number; data: string }>('SELECT employeeId, year, data FROM payCarry WHERE clientId = ?', [client.id]), (r) => r.employeeId)
  const stored = Map.groupBy(db.all<NoticeRow>("SELECT * FROM payNotices WHERE clientId = ? AND state <> 'replaced' AND cancels IS NULL ORDER BY state = 'open', id", [client.id]), (r) => r.employeeId)
  const everybody = employees(db, client.id, { who: 'active', date: '9999-12-31' })
  const same = samePeople(everybody)
  const people = everybody.map((e) => {
    const person = new Case(all, e)
    const away = absences(db, client.id, { employeeId: e.id })
    const slips = new Map([...person.known].map(([m, k]) => [m, currentDays(recordAt(person.history, `${m}-31`), k.slip, away)]))
    const carry = new Map((carried.get(e.id) ?? []).map((r) => [r.year, JSON.parse(r.data) as ReportCarry]))
    const accidentBefore = (year: number) => {
      const before = carry.get(year)?.accident
      return before ? { ...before, from: e.start > `${year}-01-01` ? e.start : `${year}-01-01` } : null
    }
    return { e, person, away, slips, carry, accidentBefore, hours: hoursWorked(client, (day) => recordAt(person.history, day), away) }
  })
  const accounts = accidentAccounts(client)
  const insolvency = (all.settings.events ?? []).filter((x) => x.kind === 'insolvency').map((x) => x.day).sort().at(-1) ?? null
  const ends = people.flatMap((p) => lastDay(p.person.history, (e) => e.personGroup !== '') ?? []).sort().at(-1) ?? '9999-12-31'
  const closed = ends.slice(0, 7) <= until ? ends : null
  for (const own of people) {
    const { e, person, away, slips, carry, accidentBefore, hours } = own
    const jobs = people.filter((o) => o !== own && same.get(o.e.id) === same.get(e.id))
    const history = person.history
    const mine = asked.filter((r) => r.employeeId === e.id).map((r) => r.end)
    const rows = stored.get(e.id) ?? []
    const jobSpans = isCasual(e) ? person.casualJobs : null
    const drafts = (jobSpans ? casualNotices : notices)({
      ...(jobSpans ? { jobs: jobSpans } : {}),
      place, record: (day) => duringBan(recordAt(history, day), away, day), changes: [...new Set([...history.map((c) => c.validFrom), ...banChanges(away)])].sort(), absences: away, slips, undivided: undivided(history, person.known),
      accident: { accounts, cap: (year, n) => accidentCap(all.settings, year, accounts[n]!.office), hours }, insolvency, closed, since, until, today: today(), instant: all.settings.instantReport, insurer: payTo, foreign: foreignTimes(e), asked: mine,
      monthly: [...new Map(monthly.filter((r) => r.employeeId === e.id).flatMap((r) => monthlyPay(person, r.start, r.end, r.asked ?? localDay(r.createdAt))).map((m) => [m.from, m])).values()],
      sent: new Set(rows.filter((r) => r.state === 'submitted').map((r) => r.key)), carried: (year) => carry.get(year)?.report ?? null, accidentBefore,
      others: jobs.map((o) => ({ record: (day) => recordAt(o.person.history, day), slips: [...o.slips.values()], hours: o.hours, released: releasedOn(o.away), last: o.e.start > e.start || (o.e.start === e.start && o.e.id > e.id) })),
    })
    const data = JSON.stringify([since, all.settings.bg, all.settings.events, all.settings.instantReport, mine, [...carry]])
    /** Everything up to the day after a notice that could have changed it, and what it said: a file may bring back an earlier state of it. */
    const sourceOf = (row: NoticeRow): string => {
      const sent = JSON.parse(row.data) as NoticeDraft
      const last = row.reason === '54' ? '9999-12-31' : addDays(sent.end ?? row.start, sent.end ? 1 : 60)
      const ids = (o: typeof own) => [...o.person.known].filter(([m]) => `${m}-01` <= last).map(([, k]) => k.id)
      return Bun.hash(JSON.stringify([row.data, data, history.filter((c, n) => n === 0 || c.validFrom <= last).map((c) => c.patch), away.filter((a) => a.start <= last), ids(own), jobs.map(ids), ...(jobSpans ? [jobSpans.filter((j) => j.from <= addDays(last, 21))] : [])])).toString(36)
    }
    const snapshot = (d: NoticeDraft) => JSON.stringify(pick(noticeRecordOf(history, d)))
    const insert = (d: NoticeDraft) => {
      const id = db.insert('payNotices', { clientId: client.id, employeeId: e.id, key: keyOf(d), reason: d.reason, start: d.start, due: d.due, data: JSON.stringify(d), record: snapshot(d), createdAt: new Date().toISOString() })
      db.update('payNotices', id, { source: sourceOf(db.one<NoticeRow>('SELECT * FROM payNotices WHERE id = ?', [id])!) })
    }
    const left = new Map(drafts.map((d) => [keyOf(d), d]))
    const wrong: { row: NoticeRow; draft: NoticeDraft | null }[] = []
    for (const row of rows) {
      const d = left.get(row.key) ?? null
      left.delete(row.key)
      if (row.state === 'submitted') {
        if (!d || differs(row, d, pick(noticeRecordOf(history, d)))) wrong.push({ row, draft: d })
        else if (row.review || row.source !== sourceOf(row)) db.update('payNotices', row.id, { source: sourceOf(row), review: null })
      } else if (!d) db.remove('payNotices', row.id)
      else {
        // A day of the law that moved to the next working day, or data that came later, do not change what was planned.
        const { corrected } = JSON.parse(row.data) as NoticeDraft
        const said = JSON.stringify(corrected ? { ...d, due: row.due, moved: null, corrected } : d)
        const next = { data: said, due: corrected ? row.due : differs(row, d, pick(noticeRecordOf(history, d))) || d.due < row.due || row.due === d.moved ? d.due : row.due, record: snapshot(d), source: sourceOf({ ...row, data: said }) }
        if (next.data !== row.data || next.due !== row.due || next.record !== row.record || next.source !== row.source) db.update('payNotices', row.id, next)
      }
    }
    for (const { row, draft } of wrong) {
      const review = row.review ? readStored(zReview, row.review) : null
      const source = sourceOf(row)
      const instead = draft ? [draft] : [...left.values()].filter((d) => overlap(row, d))
      const news = [...new Set([...instead, ...returnAfter(instead, drafts).filter((d) => left.has(keyOf(d)))])]
      const known = review !== null && JSON.stringify(review.drafts.map(withoutDay)) === JSON.stringify(news.map(withoutDay))
      if (known || row.source === '' || row.source === source || news.some((d) => d.undivided)) {
        for (const d of news) left.delete(keyOf(d))
        if (!known || row.source !== source) db.update('payNotices', row.id, { source, review: JSON.stringify({ drafts: news, kept: known && review.kept } satisfies Review) })
      } else {
        withdraw(db, row)
        if (draft) insert({ ...draft, due: today(), moved: null, corrected: true })
      }
    }
    for (const d of left.values()) insert(d)
  }
}
/** The Sofortmeldung has to be out when the work begins: it does not wait for a run or for somebody to look (§ 28a Abs. 4 SGB IV). */
export function planInstant(db: Db, client: Client): void {
  if (payrollSettings(client).instantReport) refreshNotices(db, client)
}
export const openInstant = (db: Db, employeeId: number): string | null => db.value<string>("SELECT start FROM payNotices WHERE employeeId = ? AND reason = '20' AND state = 'open' AND cancels IS NULL", [employeeId])
const withoutDay = ({ due: _due, moved: _moved, ...d }: NoticeDraft) => d
function withdraw(db: Db, row: NoticeRow): void {
  db.update('payNotices', row.id, { state: 'replaced', review: null })
  db.insert('payNotices', { clientId: row.clientId, employeeId: row.employeeId, key: `x${row.id}`, reason: row.reason, start: row.start, due: today(), data: row.data, record: row.record, cancels: row.id, createdAt: new Date().toISOString() })
}

/** Notices that are out and would look different today; one decision for each person and kind. */
export interface NoticeReview {
  /** The rows this is about. */
  ids: number[]
  employeeId: number
  name: string
  sent: string[]
  now: string[]
  /** Months that have to be calculated again before a correction can say the right pay. */
  wait: string | null
}
const inWords = (d: NoticeDraft) => `${d.reason} ${noticeReasons[d.reason]}, ${d.end ? `${dmy(d.start)} bis ${dmy(d.end)}` : dmy(d.start)}${d.pay ? `, ${d.pay} EUR` : ''}${d.accident ? ` (${d.accident.map((a) => `Gefahrtarifstelle ${a.nr || 'fehlt'}: ${a.pay} EUR`).join(', ')})` : ''}`
const openReviews = (db: Db, clientId: number) => db.all<NoticeRow>("SELECT * FROM payNotices WHERE clientId = ? AND state = 'submitted' AND review IS NOT NULL ORDER BY start, id", [clientId]).flatMap((row) => { const review = readStored(zReview, row.review!); return review && !review.kept ? [{ row, review }] : [] })
export function noticeReviews(db: Db, client: Client): NoticeReview[] {
  const names = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, fullName(e)]))
  return [...Map.groupBy(openReviews(db, client.id), ({ row }) => `${row.employeeId}:${family(row.reason)}`).values()].map((list) => {
    const wait = waitsFor(list)
    return { ids: list.map(({ row }) => row.id), employeeId: list[0]!.row.employeeId, name: names.get(list[0]!.row.employeeId) ?? '', sent: list.map(({ row }) => inWords(JSON.parse(row.data) as NoticeDraft)), now: wait ? [] : list.flatMap(({ review }) => review.drafts.map(inWords)), wait }
  })
}
const waitsFor = (list: { review: Review }[]): string | null => { const months = [...new Set(list.flatMap(({ review }) => review.drafts.flatMap((d) => d.undivided ?? [])))].sort(); return months.length ? span(months) : null }
/** Either the old notices are cancelled and reported again, or they stay as they are. */
export function decideReview(db: Db, client: Client, ids: number[], correct: boolean): void {
  const list = openReviews(db, client.id).filter(({ row }) => ids.includes(row.id))
  if (list.length !== ids.length) throw new AppError('Bei diesen Meldungen hat sich inzwischen etwas geändert. Bitte noch einmal ansehen.')
  const wait = correct && waitsFor(list)
  if (wait) throw new AppError(`Bitte zuerst ${wait} nachrechnen lassen. Vorher steht das Entgelt der neuen Meldung nicht fest.`)
  db.tx(() => {
    for (const { row, review } of list) {
      if (correct) withdraw(db, row)
      else db.update('payNotices', row.id, { review: JSON.stringify({ ...review, kept: true } satisfies Review) })
    }
    if (correct) refreshNotices(db, client)
  })
}

type Row = Omit<NoticeRow, 'data' | 'key' | 'clientId' | 'record' | 'source' | 'review'>
export interface Notice extends Row {
  moved: string | null
  name: string
  number: number
  title: string
  /** Field and value in the order of the form of the SV-Meldeportal. */
  fields: [string, string][]
  /** What is missing before it can be submitted. */
  gaps: string[]
}

const dmy = (d: string | null) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '')
const nationality = (code: string) => new Intl.DisplayNames('de', { type: 'region' }).of(code) ?? code

function fieldsOf(client: Client, e: EmployeeRecord, number: number, d: NoticeDraft, cancels: boolean): [string, string][] {
  const s = payrollSettings(client)
  const uv = d.reason === '92'
  const registration = d.end === null
  const all: [string, string | number | null | undefined][] = [
    ['Abgabegrund', `${d.reason} ${noticeReasons[d.reason]}`],
    ['Stornierung', cancels ? 'Ja, einer früheren Meldung' : ''],
    ...(e.site ? [['Betriebsnummer des Beschäftigungsbetriebs', e.site], ['Hauptbetriebsnummer', s.companyNumber]] as [string, string][] : [['Betriebsnummer des Arbeitgebers', s.companyNumber]] as [string, string][]),
    ['Name des Arbeitgebers', client.name],
    ['Einzugsstelle', d.insurer ? `${insurerName(d.insurer)} (${d.insurer})` : ''],
    ['Personalnummer', number],
    ['Versicherungsnummer', e.svNumber],
    ['Name', e.lastName], ['Vorname', e.firstName], ['Titel', e.title],
    ...(registration
      ? ([['Geburtsdatum', dmy(e.birthDate)], ['Geschlecht', sexes[e.sex]], ['Staatsangehörigkeit', nationality(e.nationality)], ['Straße', e.street], ['Postleitzahl und Ort', [e.zip, e.city].filter(Boolean).join(' ')], ['Land', nationality(e.country)],
          ...(e.svNumber ? [] : [['Geburtsname', e.birthName], ['Geburtsort', e.birthPlace]])] as [string, string | null][])
      : []),
    [registration && !d.leaveFrom ? 'Beginn' : 'Zeitraum', d.leaveFrom ? `${dmy(d.leaveFrom)} bis ${dmy(d.start)}` : registration ? dmy(d.start) : `${dmy(d.start)} bis ${dmy(d.end)}`],
    ...(d.address ? ([['Neue Anschrift', [e.street, [e.zip, e.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')]] as [string, string][]) : []),
    ['Personengruppe', d.personGroup],
    ['Beitragsgruppe KV, RV, ALV, PV', d.contributionGroup.split('').join(' ')],
    ...(d.month ? [] : ([['Tätigkeitsschlüssel', e.activityKey], ['Mehrfachbeschäftigung', e.otherJobs ? 'Ja' : 'Nein'], ['Übergangsbereich', ['Nein', 'Ja, alle Monate', 'Ja, einzelne Monate'][d.midijob]]] as [string, string | null][])),
    [uv ? 'Unfallversicherungspflichtiges Entgelt' : 'Beitragspflichtiges Bruttoentgelt', d.pay === null ? '' : `${d.pay} EUR`],
    ...(d.month ? ([['SV-Tage', d.month.days], ['Laufendes Entgelt, Kranken- und Pflegeversicherung', formatEuro(d.month.health)], ['Laufendes Entgelt, Rentenversicherung', formatEuro(d.month.pension)], ['Laufendes Entgelt, Arbeitslosenversicherung', formatEuro(d.month.unemployment)], ['Einmalzahlung', formatEuro(d.month.once)]] as [string, string | number][]) : []),
    ['Entgelt für die Rentenberechnung', d.pensionPay === null ? '' : `${d.pensionPay} EUR`],
    ...(uv ? ([['Berufsgenossenschaft', s.bg.name], ['Mitgliedsnummer', s.bg.member], ...((d.accident?.length ?? 0) > 1 ? d.accident!.map((a) => [`Gefahrtarifstelle ${a.nr}`, `${a.pay} EUR`]) : [['Gefahrtarifstelle', d.accident?.[0]?.nr ?? e.hazardClass]]), ['Arbeitsstunden', d.hours]] as [string, string | number | null][]) : []),
    ...(d.personGroup === '109' ? ([['Steuernummer des Arbeitgebers', client.taxNumber], ['Steuer-Identifikationsnummer', e.taxIdNumber], ['Art der Besteuerung', e.taxMode === 'flat2' ? '1, Pauschsteuer 2 %' : '0, keine Pauschsteuer']] as [string, string | null][]) : []),
  ]
  return all.filter((f): f is [string, string | number] => f[1] !== null && f[1] !== undefined && f[1] !== '').map(([k, v]) => [k, String(v)])
}

const span = (list: string[]) => (list.length > 1 ? `${formatMonth(list[0]!)} bis ${formatMonth(list.at(-1)!)}` : formatMonth(list[0]!))

function gapsOf(client: Client, e: EmployeeRecord, d: NoticeDraft, since: string, waiting: string[]): string[] {
  const s = payrollSettings(client)
  const gaps: string[] = []
  if (!s.companyNumber) gaps.push('Betriebsnummer des Arbeitgebers')
  if (!d.insurer) gaps.push('Krankenkasse')
  if (!e.svNumber) {
    // Only a registration can ask for the number with the data of birth.
    if (!['10', '11', '12', '13', '20'].includes(d.reason)) gaps.push('Versicherungsnummer')
    else if (!e.birthPlace || !e.birthDate) gaps.push('Versicherungsnummer, oder Geburtsort und Geburtsdatum')
  } else if (!isSvNumber(e.svNumber)) gaps.push('Versicherungsnummer mit richtiger Prüfziffer')
  if (!e.activityKey && !['17', '20', '37', '58', '92'].includes(d.reason)) gaps.push('Tätigkeitsschlüssel')
  if (!e.street || !e.zip || !e.city) gaps.push('Anschrift')
  if (d.reason !== '92') gaps.push(...pensionerProblems(e, d.end ?? d.start).map((p) => p.text))
  if (['10', '40'].includes(d.reason) && e.kind === 'director' && !e.family && (e.shareholder ?? null) === null) gaps.push('Ist der Geschäftsführer an der GmbH beteiligt? (Mitarbeiter, Sozialversicherung)')
  if (d.reason === '92' && (d.accident ? d.accident.some((a) => !a.nr) : !e.hazardClass)) gaps.push('Gefahrtarifstelle')
  const [before, here] = [true, false].map((old) => (d.without ?? []).filter((m) => m < since === old)) as [string[], string[]]
  if (before.length) gaps.push(`${d.reason === '92' ? 'Entgelt für die Unfallversicherung' : 'Noch nicht gemeldetes Entgelt'} aus dem früheren Lohnprogramm, ${span(before)} (beim Mitarbeiter unter „Vortrag“)`)
  if (here.length) gaps.push(`Abrechnung oder Fehlzeit für ${span(here)}: Für diese Zeit gibt es kein Entgelt. Ohne Arbeit tragen Sie „Unbezahlt frei“ ein`)
  if (d.undivided) gaps.push(`Nachrechnung für ${span(d.undivided)}: Mitten im Monat wechselten Versicherung und Entgelt, und die Abrechnung nennt nur eine Summe (Lohnabrechnung, „Mehr“, „Festgeschriebene Monate prüfen“)`)
  const late = waiting.filter((m) => d.end !== null && m >= d.start.slice(0, 7) && m <= d.end.slice(0, 7))
  if (late.length && d.pay !== null) gaps.push(`Nachberechnung für ${span(late)}: Sie kommt mit der nächsten Abrechnung`)
  if (d.reason === '92' && !s.bg.member) gaps.push('Mitgliedsnummer der Berufsgenossenschaft')
  if (d.personGroup === '109' && !e.taxIdNumber) gaps.push('Steuer-Identifikationsnummer')
  return gaps
}

/** Notices with the data of the person on the day they speak of; what is out keeps the data it was sent with. */
export function noticeRows(db: Db, client: Client, onlyOpen = false): { row: Row; draft: NoticeDraft; record: EmployeeRecord; name: string; number: number; gaps: string[] }[] {
  const people = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e]))
  const histories = new Map<number, { person: Case; waiting?: string[] }>()
  const all = shared(db, client)
  const since = firstMonth(db, client)
  const last = new Map(db.all<{ employeeId: number; record: string | null; submittedAt: string }>("SELECT employeeId, record, submittedAt FROM payNotices WHERE clientId = ? AND state <> 'open' AND submittedAt IS NOT NULL AND cancels IS NULL AND reason <> '92' ORDER BY submittedAt, id", [client.id]).map((r) => [r.employeeId, r]))
  return db.all<NoticeRow>("SELECT * FROM payNotices WHERE clientId = ? AND (? = 0 OR state = 'open') ORDER BY state = 'open' DESC, CASE WHEN state = 'open' THEN cancels IS NULL END, CASE WHEN state = 'open' THEN cancels END DESC, CASE WHEN state = 'open' THEN due END, submittedAt DESC, id DESC", [client.id, onlyOpen]).map(({ data, key: _key, clientId: _client, record, source: _source, review: _review, ...row }) => {
    const d = JSON.parse(data) as NoticeDraft
    const now = people.get(row.employeeId)!
    if (!histories.has(now.id)) histories.set(now.id, { person: new Case(all, now) })
    const own = histories.get(now.id)!
    const { history } = own.person
    const e = noticeRecordOf(history, d)
    const said = record && (row.state !== 'open' || row.cancels !== null) ? { ...e, ...(JSON.parse(record) as Reported) } : e
    // A new address goes along with the next notice (GemRS, Anlage 3, Hinweis 3).
    const before = last.get(now.id)
    const known = before && (before.record ? (JSON.parse(before.record) as Reported) : recordAt(history, localDay(before.submittedAt)))
    const address = row.state === 'open' && row.cancels === null && known !== undefined && (['street', 'zip', 'city', 'country'] as const).some((k) => known[k] !== e[k])
    return { row, draft: { ...d, ...(address ? { address } : {}) }, record: said, name: fullName(e), number: now.number, gaps: gapsOf(client, said, d, since, row.state === 'open' && row.cancels === null && d.pay !== null ? (own.waiting ??= own.person.waiting()) : []) }
  })
}
export const noticeTitle = (row: Pick<NoticeRow, 'cancels' | 'reason'>) => `${row.cancels ? 'Stornierung, ' : ''}${noticeReasons[row.reason]}`
export const listNotices = (db: Db, client: Client): Notice[] =>
  noticeRows(db, client).map(({ row, draft: d, record: e, name, number, gaps }) => ({ ...row, moved: d.moved ?? null, name, number, title: noticeTitle(row), fields: fieldsOf(client, e, number, d, row.cancels !== null), gaps }))

/** The yearly notice of a person, for an insurer that misses it. */
export const yearlyNotice = (db: Db, clientId: number, employeeId: number, year: string): Pick<NoticeRow, 'id' | 'state' | 'submittedAt'> | null =>
  db.one("SELECT id, state, submittedAt FROM payNotices WHERE clientId = ? AND employeeId = ? AND reason IN ('50', '70') AND cancels IS NULL AND state <> 'replaced' AND start BETWEEN ? AND ? ORDER BY start DESC", [clientId, employeeId, `${year}-01-01`, `${year}-12-31`])
/** A notice that has got lost on its way is open again; as a file it goes out under a new id. */
export function sendAgain(db: Db, clientId: number, id: number): void {
  const row = db.one<NoticeRow>("SELECT * FROM payNotices WHERE id = ? AND clientId = ? AND state = 'submitted'", [id, clientId])
  if (!row) throw new AppError('Diese Meldung ist nicht abgegeben.')
  db.tx(() => {
    db.update('payNotices', id, { state: 'open', submittedAt: null, submittedBy: null, ticket: null })
    for (const { record } of db.all<{ record: string }>("SELECT DISTINCT record FROM svSent WHERE clientId = ? AND employeeId = ? AND json_extract(about, '$.what') = 'notice' AND json_extract(about, '$.key') = ? AND json_extract(about, '$.createdAt') = ?", [clientId, row.employeeId, row.key, row.createdAt])) freeRecord(db, clientId, record)
  })
}

/** Ticked off by hand after it was entered in the SV-Meldeportal. */
export function submitNotice(db: Db, client: Client, id: number, o: { ticket: string | null; date: string; userId: number | null }): void {
  const row = listNotices(db, client).find((n) => n.id === id)
  if (!row) throw new AppError('Diese Meldung gibt es nicht.', undefined, 404)
  if (row.state !== 'open') throw new AppError('Diese Meldung ist schon abgegeben.')
  if (row.gaps.length) throw new AppError(`Es fehlt noch: ${row.gaps.join(', ')}.`)
  db.update('payNotices', id, { state: 'submitted', submittedAt: o.date, submittedBy: o.userId, ticket: o.ticket })
}
