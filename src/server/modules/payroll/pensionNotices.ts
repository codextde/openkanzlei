import { endOfMonth, formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { isSvNumber } from '../../../core/payroll/checks.ts'
import { insurerName } from '../../../core/payroll/params.ts'
import type { PensionAnswer } from '../../../core/payroll/pensionKinds.ts'
import { type PensionNotice, pensionNotices, pensionReasons } from '../../../core/payroll/pensionNotices.ts'
import { type EmployeeRecord, fullName, sexes } from '../../../core/payroll/record.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { firstMonth } from './notices.ts'
import { nameOf, payDate } from './run.ts'
import { changeEmployee, changes, type Employee, employee, employees, recordAt } from './service.ts'
import { payrollSettings } from './settings.ts'

interface Row {
  id: number
  employeeId: number
  key: string
  data: string
  /** replaced: submitted, but withdrawn since by a cancellation. */
  state: 'open' | 'submitted' | 'replaced'
  cancels: number | null
  submittedAt: string | null
  ticket: string | null
}
const recipients = (db: Db, client: Client) => employees(db, client.id, { who: 'active', date: '9999-12-31' }).filter((e) => e.kind === 'companyPension')

/** Compares what has to be reported with what is on file. A change after submission becomes a cancellation and a new notice. */
export function refreshPensionNotices(db: Db, client: Client): void {
  const people = recipients(db, client)
  if (!people.length) return
  const since = firstMonth(db, client)
  const { payDay } = payrollSettings(client)
  const createdAt = new Date().toISOString()
  for (const e of people) {
    const history = changes(db, e.id)
    const list = pensionNotices({
      record: (day) => recordAt(history, day), changes: [...new Set(history.map((c) => c.validFrom))].sort(), payDate: (m) => payDate(m, payDay), since, today: today(),
      movements: db.all("SELECT month, nr, amount, text FROM payMovements WHERE employeeId = ? AND nr IN ('1620','1640') ORDER BY id", [e.id]),
    })
    const insert = (n: PensionNotice, key: string, cancels: number | null = null) => db.insert('payPensionNotices', { clientId: client.id, employeeId: e.id, key, reason: n.reason, day: n.day, data: JSON.stringify(n), cancels, createdAt })
    const withdraw = (row: Row) => {
      db.update('payPensionNotices', row.id, { state: 'replaced' })
      insert(JSON.parse(row.data), `x${row.id}`, row.id)
    }
    const left = new Map(db.all<Row>("SELECT * FROM payPensionNotices WHERE employeeId = ? AND state <> 'replaced' AND cancels IS NULL", [e.id]).map((r) => [r.key, r]))
    for (const n of list) {
      const key = [n.reason, n.ref, n.day, n.insurer, n.capital ? 'k' : ''].join(':')
      const row = left.get(key)
      left.delete(key)
      if (!row) insert(n, key)
      else if (row.data !== JSON.stringify(n)) {
        if (row.state === 'open') db.update('payPensionNotices', row.id, { data: JSON.stringify(n) })
        else {
          withdraw(row)
          insert(n, key)
        }
      }
    }
    for (const row of left.values()) {
      if (row.state === 'open') db.remove('payPensionNotices', row.id)
      else withdraw(row)
    }
  }
}

/** Open notices for the file, and the insurers that hear from this payer for the first time. */
export function openPensionNotices(db: Db, client: Client) {
  const people = recipients(db, client).map((e) => ({ e, history: changes(db, e.id) }))
  if (!people.length) return { notices: [], first: [], idle: [] }
  const rows = db.all<Row & { createdAt: string }>('SELECT * FROM payPensionNotices WHERE clientId = ?', [client.id]).map((row) => ({ ...row, notice: JSON.parse(row.data) as PensionNotice }))
  const notices = rows.filter((r) => r.state === 'open').flatMap((r) => {
    const person = people.find((p) => p.e.id === r.employeeId)
    if (!person) return []
    const record = recordAt(person.history, r.notice.day)
    return [{ id: r.id, key: r.key, createdAt: r.createdAt, notice: r.notice, cancels: r.cancels !== null, record, number: person.e.number, gaps: gapsOf(client, record, r.notice) }]
  })
  // Pensions that ran before this program took over were reported by somebody else.
  const since = `${firstMonth(db, client)}-01`
  const known = new Set([...rows.filter((r) => r.state !== 'open').map((r) => r.notice.insurer), ...people.map((p) => recordAt(p.history, since)).filter((e) => e.start < since && e.pension?.list.some((p) => p.start < since)).map((e) => e.insurer)])
  // Only notices that were taken back: these insurers never had anything to do with the payer.
  const live = new Set(rows.filter((r) => r.state !== 'replaced' && r.cancels === null).map((r) => r.notice.insurer))
  return { notices, idle: [...new Set(rows.map((r) => r.notice.insurer))].filter((i) => !live.has(i)), first: [...new Set(notices.filter((n) => n.notice.reason === '1' && !n.cancels && !known.has(n.notice.insurer)).map((n) => n.notice.insurer))] }
}

export interface PensionNoticeView extends Pick<Row, 'id' | 'employeeId' | 'state' | 'submittedAt' | 'ticket'> {
  name: string
  number: number
  title: string
  day: string
  insurer: string
  /** Field and value in the order of the form of the SV-Meldeportal. */
  fields: [string, string][]
  gaps: string[]
}

export const pensionTitle = (n: PensionNotice, cancels: boolean): string => `${cancels ? 'Stornierung, ' : ''}${n.capital ? 'Kapitalleistung' : pensionReasons[n.reason]}`
const aids = { yes: 'Ja', no: 'Nein', unknown: 'Unbekannt' }
function fieldsOf(client: Client, e: EmployeeRecord, n: PensionNotice, cancels: boolean): [string, string][] {
  const part = e.pension?.list.find((p) => p.ref === n.ref)
  const place = [e.zip, e.city].filter(Boolean).join(' ')
  const all: [string, string | null | undefined][] = [
    ['Abgabegrund', `${n.reason} ${pensionReasons[n.reason]}`], ['Stornierung', cancels ? 'Ja, einer früheren Meldung' : null],
    ['Zahlstellennummer', payrollSettings(client).payerNumber], ['Name der Zahlstelle', client.name], ['Krankenkasse', `${insurerName(n.insurer)} (${n.insurer})`],
    ['Aktenzeichen der Zahlstelle', n.ref], ['Aktenzeichen der Krankenkasse', part?.answer?.ref],
    ['Versicherungsnummer', e.svNumber], ['Name', e.lastName], ['Vorname', e.firstName], ['Titel', e.title], ['Geburtsdatum', formatDate(e.birthDate)], ['Geschlecht', sexes[e.sex]],
    ...(e.svNumber ? [] : [['Geburtsname', e.birthName], ['Geburtsort', e.birthPlace]] as [string, string | null][]),
    ['Straße', e.street], ['Postleitzahl und Ort', place], ['Land', e.country === 'DE' ? null : e.country],
    ['Art des Versorgungsbezugs', '5 Betriebsrente'], ['Anspruch auf Beihilfe', aids[n.aid]], ['Anteiliger Ausschlusstatbestand', n.ownPart ? 'Ja, ein Teil beruht auf eigenen Beiträgen und ist nicht im Betrag' : null],
    ['Beginn des Versorgungsbezugs', formatDate(n.start)], ['Datum der Änderung', n.reason === '2' ? formatDate(n.day) : null], ['Ende des Versorgungsbezugs', n.reason === '3' ? formatDate(n.day) : null],
    ['Höhe des laufenden Versorgungsbezugs', n.amount === null ? null : `${formatEuro(n.amount)} im vollen Monat`],
    ...(n.capital ? [['Auszahlung der Kapitalleistung', formatDate(n.capital.paid)], ['Zeitraum der Kapitalleistung', `${formatDate(n.capital.from)} bis ${formatDate(n.capital.to)}`], ['Höhe der Kapitalleistung', formatEuro(n.capital.amount)]] as [string, string][] : []),
  ]
  return all.filter((f): f is [string, string] => Boolean(f[1]))
}
function gapsOf(client: Client, e: EmployeeRecord, n: PensionNotice): string[] {
  const gaps: string[] = []
  if (!payrollSettings(client).payerNumber) gaps.push('Zahlstellennummer')
  if (e.svNumber ? !isSvNumber(e.svNumber) : n.reason !== '1') gaps.push('Versicherungsnummer mit richtiger Prüfziffer')
  if (!e.birthDate) gaps.push('Geburtsdatum')
  if (!e.svNumber && !e.birthPlace) gaps.push('Versicherungsnummer oder Geburtsort')
  if (!e.street || !e.zip || !e.city) gaps.push('Anschrift')
  return gaps
}

export function listPensionNotices(db: Db, client: Client): PensionNoticeView[] {
  const people = new Map(recipients(db, client).map((e) => [e.id, { e, history: changes(db, e.id) }]))
  return db.all<Row>("SELECT * FROM payPensionNotices WHERE clientId = ? ORDER BY state = 'open' DESC, CASE WHEN state = 'open' THEN day END, submittedAt DESC, id DESC", [client.id]).flatMap(({ data, key: _key, cancels, ...row }) => {
    const person = people.get(row.employeeId)
    if (!person) return []
    const n = JSON.parse(data) as PensionNotice
    const e = recordAt(person.history, n.day)
    return [{ id: row.id, employeeId: row.employeeId, state: row.state, submittedAt: row.submittedAt, ticket: row.ticket, name: fullName(e), number: person.e.number, title: pensionTitle(n, cancels !== null), day: n.day, insurer: insurerName(n.insurer), fields: fieldsOf(client, e, n, cancels !== null), gaps: gapsOf(client, e, n) }]
  })
}

/** Ticked off by hand after it was entered in the SV-Meldeportal. */
export function submitPensionNotices(db: Db, client: Client, ids: number[], o: { ticket: string | null; date: string; userId: number | null }): void {
  const list = listPensionNotices(db, client)
  for (const id of ids) {
    const row = list.find((n) => n.id === id)
    if (!row) throw new AppError('Diese Meldung gibt es nicht.', undefined, 404)
    if (row.state !== 'open') throw new AppError('Diese Meldung ist schon abgegeben.')
    if (row.gaps.length) throw new AppError(`Es fehlt noch: ${row.gaps.join(', ')}.`)
    db.update('payPensionNotices', id, { state: 'submitted', submittedAt: o.date, submittedBy: o.userId, ticket: o.ticket })
  }
}

export interface PensionRow {
  employeeId: number
  name: string
  ref: string
  insurer: string | null
  amount: number
  start: string
  answer: PensionAnswer | null
}
/** Running pensions with what the insurers answered. */
export const pensionRows = (db: Db, client: Client, month: string): PensionRow[] =>
  employees(db, client.id, { who: 'paid', date: endOfMonth(`${month}-01`) }).flatMap((e) =>
    e.kind !== 'companyPension' || e.pension?.cover === 'private' ? [] : (e.pension?.list ?? []).filter((p) => p.start <= endOfMonth(`${month}-01`) && (!p.end || p.end >= `${month}-01`)).map((p) => ({ employeeId: e.id, name: nameOf(e), ref: p.ref, insurer: e.insurer && insurerName(e.insurer), amount: p.amount, start: p.start, answer: p.answer })))

/** The insurer's answer holds from a day on, also for amounts entered for later. */
export function savePensionAnswer(db: Db, client: Client, i: { employeeId: number; ref: string; from: string; answer: PensionAnswer | null }, userId: number | null): void {
  const at = (e: Pick<Employee, 'pension'>) => e.pension?.list.find((p) => p.ref === i.ref)
  const before = at(employee(db, client.id, i.employeeId, i.from))
  if (!before) throw new AppError('Diese Betriebsrente gibt es an dem Tag nicht.', 'from')
  const old = JSON.stringify(before.answer)
  const later = changes(db, i.employeeId).filter((c) => c.validFrom > i.from && c.patch.pension).map((c) => c.validFrom)
  db.tx(() => {
    for (const day of [i.from, ...new Set(later)]) {
      const { pension } = employee(db, client.id, i.employeeId, day)
      const now = at({ pension })
      if (!pension || !now || (day !== i.from && now.answer && JSON.stringify(now.answer) !== old)) continue
      changeEmployee(db, client.id, i.employeeId, { pension: { ...pension, list: pension.list.map((p) => (p === now ? { ...p, answer: i.answer } : p)) } }, { validFrom: day, note: 'Antwort der Krankenkasse', userId })
    }
  })
}
