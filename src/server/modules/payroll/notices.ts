import { today } from '../../../core/dates.ts'
import { type NoticeDraft, noticeReasons, notices } from '../../../core/payroll/deuev.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import { type EmployeeRecord, fullName, sexes } from '../../../core/payroll/record.ts'
import { isSvNumber } from '../../../core/payroll/checks.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { placeOf } from '../practice/place.ts'
import { foreignTimes } from './abroad.ts'
import { Case, shared } from './compute.ts'
import { currentDays } from './effective.ts'
import { absences, employees, recordAt } from './service.ts'
import { accidentCap, payrollSettings, payTo } from './settings.ts'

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
}

export const firstMonth = (db: Db, client: Client): string =>
  payrollSettings(client).since || db.value<string>("SELECT MIN(month) FROM payRuns WHERE clientId = ? AND status = 'locked'", [client.id]) || today().slice(0, 7)

/** Compares what has to be reported with what is on file. A change after submission becomes a cancellation and a new notice. */
export function refreshNotices(db: Db, client: Client): void {
  const all = shared(db, client)
  const since = firstMonth(db, client)
  const until = all.lockedMonths.at(-1) ?? '0000-01'
  const place = placeOf(db, client.id)
  const asked = db.all<{ employeeId: number; end: string }>('SELECT employeeId, "end" FROM payRequests WHERE clientId = ? AND kind = \'pension\' ORDER BY "end"', [client.id])
  for (const e of employees(db, client.id, { who: 'active', date: '9999-12-31' })) {
    const person = new Case(all, e)
    const away = absences(db, client.id, { employeeId: e.id })
    const drafts = notices({
      place,
      record: (day) => recordAt(person.history, day), changes: [...new Set(person.history.map((c) => c.validFrom))].sort(),
      absences: away, slips: new Map([...person.known].map(([m, k]) => [m, currentDays(e, k.slip, away)])),
      accidentCap: (year) => accidentCap(all.settings, year), since, until, today: today(), instant: all.settings.instantReport, insurer: payTo, foreign: foreignTimes(e), asked: asked.filter((r) => r.employeeId === e.id).map((r) => r.end),
    })
    const rows = db.all<NoticeRow>("SELECT * FROM payNotices WHERE employeeId = ? AND state <> 'replaced' AND cancels IS NULL", [e.id])
    const left = new Map(rows.map((r) => [r.key, r]))
    const insert = (d: NoticeDraft) => db.insert('payNotices', { clientId: client.id, employeeId: e.id, key: `${d.reason}:${d.start}`, reason: d.reason, start: d.start, due: d.due, data: JSON.stringify(d), createdAt: new Date().toISOString() })
    const withdraw = (row: NoticeRow) => {
      db.update('payNotices', row.id, { state: 'replaced' })
      db.insert('payNotices', { clientId: client.id, employeeId: e.id, key: `x${row.id}`, reason: row.reason, start: row.start, due: today(), data: row.data, cancels: row.id, createdAt: new Date().toISOString() })
    }
    for (const d of drafts) {
      const key = `${d.reason}:${d.start}`
      const row = left.get(key)
      left.delete(key)
      if (!row) insert(d)
      else if (row.state === 'open' && ((d.moved && row.due === d.moved) || (d.leaveFrom && !row.data.includes('leaveFrom')))) db.update('payNotices', row.id, { data: JSON.stringify(d), due: d.due })
      else if (facts(JSON.parse(row.data)) !== facts(d)) {
        if (row.state === 'open') db.update('payNotices', row.id, { data: JSON.stringify(d), due: d.due })
        else {
          withdraw(row)
          insert({ ...d, due: today() })
        }
      }
    }
    for (const row of left.values()) {
      if (row.state === 'open') db.remove('payNotices', row.id)
      else withdraw(row)
    }
  }
}
const facts = ({ due: _due, moved: _moved, leaveFrom: _leaveFrom, ...d }: NoticeDraft) => JSON.stringify(Object.entries(d).sort(([a], [b]) => a.localeCompare(b)))

export interface Notice extends Omit<NoticeRow, 'data' | 'key'> {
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
    ['Betriebsnummer des Arbeitgebers', s.companyNumber],
    ['Name des Arbeitgebers', client.name],
    ['Einzugsstelle', d.insurer ? `${insurerName(d.insurer)} (${d.insurer})` : ''],
    ['Personalnummer', number],
    ['Versicherungsnummer', e.svNumber],
    ['Name', e.lastName], ['Vorname', e.firstName], ['Titel', e.title],
    ...(registration
      ? ([['Geburtsdatum', dmy(e.birthDate)], ['Geschlecht', sexes[e.sex]], ['Staatsangehörigkeit', nationality(e.nationality)], ['Straße', e.street], ['Postleitzahl und Ort', [e.zip, e.city].filter(Boolean).join(' ')], ['Land', nationality(e.country)],
          ...(e.svNumber ? [] : [['Geburtsname', e.birthName], ['Geburtsort', e.birthPlace]])] as [string, string | null][])
      : []),
    [registration ? 'Beginn' : 'Zeitraum', registration ? dmy(d.start) : `${dmy(d.start)} bis ${dmy(d.end)}`],
    ['Personengruppe', d.personGroup],
    ['Beitragsgruppe KV, RV, ALV, PV', d.contributionGroup.split('').join(' ')],
    ['Tätigkeitsschlüssel', e.activityKey],
    ['Mehrfachbeschäftigung', e.otherJobs ? 'Ja' : 'Nein'],
    ['Übergangsbereich', ['Nein', 'Ja, alle Monate', 'Ja, einzelne Monate'][d.midijob]],
    [uv ? 'Unfallversicherungspflichtiges Entgelt' : 'Beitragspflichtiges Bruttoentgelt', d.pay === null ? '' : `${d.pay} EUR`],
    ['Entgelt für die Rentenberechnung', d.pensionPay === null ? '' : `${d.pensionPay} EUR`],
    ...(uv ? ([['Berufsgenossenschaft', s.bg.name], ['Mitgliedsnummer', s.bg.member], ['Gefahrtarifstelle', e.hazardClass], ['Arbeitsstunden', d.hours]] as [string, string | number | null][]) : []),
    ...(d.personGroup === '109' ? ([['Steuernummer des Arbeitgebers', client.taxNumber], ['Steuer-Identifikationsnummer', e.taxIdNumber], ['Art der Besteuerung', e.taxMode === 'flat2' ? '1, Pauschsteuer 2 %' : '0, keine Pauschsteuer']] as [string, string | null][]) : []),
  ]
  return all.filter((f): f is [string, string | number] => f[1] !== null && f[1] !== undefined && f[1] !== '').map(([k, v]) => [k, String(v)])
}

function gapsOf(client: Client, e: EmployeeRecord, d: NoticeDraft): string[] {
  const s = payrollSettings(client)
  const gaps: string[] = []
  if (!s.companyNumber) gaps.push('Betriebsnummer des Arbeitgebers')
  if (!d.insurer) gaps.push('Krankenkasse')
  if (!e.svNumber) {
    if (!e.birthPlace || !e.birthDate) gaps.push('Versicherungsnummer, oder Geburtsort und Geburtsdatum')
  } else if (!isSvNumber(e.svNumber)) gaps.push('Versicherungsnummer mit richtiger Prüfziffer')
  if (!e.activityKey && d.reason !== '20') gaps.push('Tätigkeitsschlüssel')
  if (!e.street || !e.zip || !e.city) gaps.push('Anschrift')
  if (d.reason === '92' && !e.hazardClass) gaps.push('Gefahrtarifstelle')
  if (d.reason === '92' && !s.bg.member) gaps.push('Mitgliedsnummer der Berufsgenossenschaft')
  if (d.personGroup === '109' && !e.taxIdNumber) gaps.push('Steuer-Identifikationsnummer')
  return gaps
}

/** Notices with the data of the person on the day they speak of. */
export function noticeRows(db: Db, client: Client, onlyOpen = false): { row: Omit<NoticeRow, 'data' | 'key'>; draft: NoticeDraft; record: EmployeeRecord; name: string; number: number; gaps: string[] }[] {
  const people = new Map(employees(db, client.id, { who: 'all' }).map((e) => [e.id, e]))
  const histories = new Map<number, Case>()
  const all = shared(db, client)
  return db.all<NoticeRow>("SELECT id, employeeId, key, reason, start, due, data, state, cancels, submittedAt, ticket FROM payNotices WHERE clientId = ? AND (? = 0 OR state = 'open') ORDER BY state = 'open' DESC, CASE WHEN state = 'open' THEN due END, submittedAt DESC, id DESC", [client.id, onlyOpen]).map(({ data, key: _key, ...row }) => {
    const d = JSON.parse(data) as NoticeDraft
    const now = people.get(row.employeeId)!
    if (!histories.has(now.id)) histories.set(now.id, new Case(all, now))
    const e = recordAt(histories.get(now.id)!.history, d.end ?? d.start)
    return { row, draft: d, record: e, name: fullName(e), number: now.number, gaps: gapsOf(client, e, d) }
  })
}
export const noticeTitle = (row: Pick<NoticeRow, 'cancels' | 'reason'>) => `${row.cancels ? 'Stornierung, ' : ''}${noticeReasons[row.reason]}`
export const listNotices = (db: Db, client: Client): Notice[] =>
  noticeRows(db, client).map(({ row, draft: d, record: e, name, number, gaps }) => ({ ...row, moved: d.moved ?? null, name, number, title: noticeTitle(row), fields: fieldsOf(client, e, number, d, row.cancels !== null), gaps }))

/** Ticked off by hand after it was entered in the SV-Meldeportal. */
export function submitNotice(db: Db, client: Client, id: number, o: { ticket: string | null; date: string; userId: number | null }): void {
  const row = listNotices(db, client).find((n) => n.id === id)
  if (!row) throw new AppError('Diese Meldung gibt es nicht.', undefined, 404)
  if (row.state !== 'open') throw new AppError('Diese Meldung ist schon abgegeben.')
  if (row.gaps.length) throw new AppError(`Es fehlt noch: ${row.gaps.join(', ')}.`)
  db.update('payNotices', id, { state: 'submitted', submittedAt: o.date, submittedBy: o.userId, ticket: o.ticket })
}
