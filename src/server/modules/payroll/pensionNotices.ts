import { addDays, endOfMonth, formatDate, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { isSvNumber } from '../../../core/payroll/checks.ts'
import { insurerName, successorOf } from '../../../core/payroll/params.ts'
import type { PensionAnswer } from '../../../core/payroll/pensionKinds.ts'
import { type PensionNotice, pensionNotices, pensionReasons } from '../../../core/payroll/pensionNotices.ts'
import { type EmployeeRecord, fullName, sexes } from '../../../core/payroll/record.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { firstMonth } from './notices.ts'
import { nameOf, payDate } from './run.ts'
import { changeEmployee, changes, type Employee, employee, employees, recordAt } from './service.ts'
import { payerAt, payrollSettings } from './settings.ts'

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

const keyOf = (n: PensionNotice) => [n.reason, n.of ?? n.ref, n.day, n.insurer, n.capital ? 'k' : ''].join(':')
/** Made by hand: in advance, or a change without a change. They stay when the data change. */
const byHand = (key: string) => key.startsWith('m:')
/** The insurer settles an unknown right to aid with its answer (§ 202 SGB V): later notices say what is known, the first one stays as it was sent. */
function settled(n: PensionNotice, answer: PensionAnswer | null | undefined): PensionNotice {
  const aid = n.aid === 'unknown' ? ({ both: 'no', aid: 'yes' } as const)[answer?.duty as 'both' | 'aid'] : undefined
  return aid ? { ...n, aid } : n
}
/** Does what was sent still hold? A lump sum keeps the file number it was reported under. */
function holds(sent: PensionNotice, now: PensionNotice): boolean {
  const facts = ({ aid: _aid, ref, of: _of, ...n }: PensionNotice) => JSON.stringify([Object.entries(n).sort(([a], [b]) => a.localeCompare(b)), n.capital ? null : ref])
  return facts(sent) === facts(now) && (now.aid === 'unknown' || sent.aid === now.aid)
}

/**
 * Compares what has to be reported with what is on file. After a submission a change takes back everything that came later for
 * the pension, the newest first, and reports again what still holds.
 */
export function refreshPensionNotices(db: Db, client: Client): void {
  const people = recipients(db, client)
  if (!people.length) return
  const since = firstMonth(db, client)
  const { payDay, payerBefore = [] } = payrollSettings(client)
  const createdAt = new Date().toISOString()
  // What an insurer had taken over by another one was told holds for its successor.
  const successor = (id: string) => successorOf(id, today())
  for (const e of people) {
    const history = changes(db, e.id)
    const answers = recordAt(history, '9999-12-31').pension?.list
    const list = pensionNotices({
      record: (day) => recordAt(history, day), changes: [...new Set(history.map((c) => c.validFrom))].sort(), payDate: (m) => payDate(m, payDay), since, today: today(),
      movements: db.all("SELECT month, nr, amount, text, paidOn FROM payMovements WHERE employeeId = ? AND nr IN ('1620','1640') ORDER BY id", [e.id]), payerChanges: payerBefore.map((p) => addDays(p.until, 1)), successor,
    })
    const wanted = new Map<string, PensionNotice>()
    for (const n of list) {
      let key = keyOf(n)
      for (let i = 2; wanted.has(key); i++) key = `${keyOf(n)}${i}`
      wanted.set(key, n)
    }
    const rows = db.all<Row>("SELECT * FROM payPensionNotices WHERE employeeId = ? AND state <> 'replaced' AND cancels IS NULL ORDER BY id", [e.id]).map((row) => {
      const notice = JSON.parse(row.data) as PensionNotice
      const insurer = successor(notice.insurer)
      return { ...row, notice: { ...notice, insurer }, key: row.key.replace(`:${notice.insurer}:`, `:${insurer}:`) }
    })
    const known = new Map(rows.map((r) => [r.key, r]))
    const stale = (r: (typeof rows)[number]) => !byHand(r.key) && r.notice.day.slice(0, 7) >= since && (!wanted.has(r.key) || !holds(r.notice, wanted.get(r.key)!))
    const pensionOf = (n: PensionNotice) => (n.capital ? `${keyOf(n)} ${n.ref}` : n.ref)
    const from = new Map<string, string>()
    const touch = (n: PensionNotice) => void from.set(pensionOf(n), [from.get(pensionOf(n)) ?? n.day, n.day].sort()[0]!)
    for (const r of rows) if (r.state === 'submitted' && stale(r)) touch(r.notice)
    for (const [key, n] of wanted) if (!known.has(key)) touch(n)

    const back = rows.filter((r) => r.state === 'submitted' && (stale(r) || r.notice.day > (from.get(pensionOf(r.notice)) ?? '9999'))).sort((a, b) => b.notice.day.localeCompare(a.notice.day) || b.id - a.id)
    for (const r of back) {
      db.update('payPensionNotices', r.id, { state: 'replaced' })
      db.insert('payPensionNotices', { clientId: client.id, employeeId: e.id, key: `x${r.id}`, reason: r.notice.reason, day: r.notice.day, data: r.data, cancels: r.id, createdAt })
      known.delete(r.key)
    }
    for (const r of rows) if (r.state === 'open' && !byHand(r.key) && !wanted.has(r.key)) db.remove('payPensionNotices', r.id)
    for (const [key, n] of wanted) {
      const row = known.get(key)
      const data = JSON.stringify(settled(n, answers?.find((p) => p.ref === (n.of ?? n.ref))?.answer))
      if (!row) db.insert('payPensionNotices', { clientId: client.id, employeeId: e.id, key, reason: n.reason, day: n.day, data, createdAt })
      else if (row.state === 'open' && row.data !== data) db.update('payPensionNotices', row.id, { data })
    }
  }
}

/** A notice the data do not call for: in advance of a first pension, or a change that only tells the insurer where its answers go now. */
export function addPensionNotice(db: Db, client: Client, i: { employeeId: number; ref: string; reason: '2' | '5'; day: string }): void {
  const part = employee(db, client.id, i.employeeId, i.day).pension?.list.find((p) => p.ref === i.ref)
  const e = employee(db, client.id, i.employeeId, i.day)
  if (!part || !e.insurer || e.pension?.cover === 'private') throw new AppError('Für diese Betriebsrente gibt es an dem Tag keine Meldung an eine Krankenkasse.', 'day')
  const own = db.all<Row>("SELECT * FROM payPensionNotices WHERE employeeId = ? AND state <> 'replaced' AND cancels IS NULL", [i.employeeId]).map((r) => ({ ...r, notice: JSON.parse(r.data) as PensionNotice })).filter((r) => r.notice.ref === i.ref)
  const begun = own.findLast((r) => r.state === 'submitted' && r.notice.reason === '1' && r.notice.day <= i.day)
  if (i.reason === '5' && own.some((r) => r.state === 'submitted' && r.notice.reason === '1')) throw new AppError('Der Beginn ist schon gemeldet. Eine Vorabbescheinigung gibt es nur davor.')
  if (i.reason === '2' && !begun) throw new AppError('Der Beginn ist noch nicht gemeldet. Eine Änderung gibt es erst danach.', 'day')
  if (i.reason === '2' && own.some((r) => r.notice.day === i.day)) throw new AppError('Für diesen Tag gibt es schon eine Meldung.', 'day')
  if (own.some((r) => r.state === 'open' && r.notice.reason === i.reason && byHand(r.key))) throw new AppError('Diese Meldung wartet schon in der Liste.')
  const now = i.reason === '2' ? own.filter((r) => r.notice.amount !== null && r.notice.day <= i.day).sort((a, b) => a.notice.day.localeCompare(b.notice.day)).at(-1)!.notice : null
  const notice: PensionNotice = now ? { ...settled(now, part.answer), reason: '2', day: i.day } : { reason: '5', ref: i.ref, day: part.start, insurer: e.insurer, start: part.start, amount: null, capital: null, aid: part.aid, ownPart: part.ownPart }
  db.insert('payPensionNotices', { clientId: client.id, employeeId: i.employeeId, key: `m:${i.reason}:${i.ref}:${notice.day}`, reason: i.reason, day: notice.day, data: JSON.stringify(notice), createdAt: new Date().toISOString() })
}
/** Takes back a notice made by hand that has not gone out. */
export function removePensionNotice(db: Db, client: Client, id: number): void {
  const row = db.one<Row>("SELECT * FROM payPensionNotices WHERE clientId = ? AND id = ? AND state = 'open'", [client.id, id])
  if (!row || !byHand(row.key)) throw new AppError('Diese Meldung ergibt sich aus den Daten und lässt sich nicht löschen.')
  db.remove('payPensionNotices', id)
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
  // Withdrawals go first, the newest event at the top; then everything that holds, in the order it happened.
  notices.sort((a, b) => Number(b.cancels) - Number(a.cancels) || (a.cancels ? b.notice.day.localeCompare(a.notice.day) || b.id - a.id : a.notice.day.localeCompare(b.notice.day) || a.id - b.id))
  // The account of a payer is kept under its number.
  const settings = payrollSettings(client)
  const ours = (n: PensionNotice) => payerAt(settings, n.day) === settings.payerNumber
  // Pensions that ran before this program took over were reported by somebody else.
  const since = `${firstMonth(db, client)}-01`
  const known = new Set([...rows.filter((r) => r.state !== 'open' && ours(r.notice)).map((r) => r.notice.insurer), ...(settings.payerBefore?.length ? [] : people).map((p) => recordAt(p.history, since)).filter((e) => e.start < since && e.pension?.list.some((p) => p.start < since)).map((e) => e.insurer)])
  // Only notices that were taken back: these insurers never had anything to do with the payer.
  const live = new Set(rows.filter((r) => r.state !== 'replaced' && r.cancels === null).map((r) => r.notice.insurer))
  return { notices, idle: [...new Set(rows.map((r) => r.notice.insurer))].filter((i) => !live.has(i)), first: [...new Set(notices.filter((n) => (n.notice.reason === '1' || n.notice.reason === '5') && !n.cancels && ours(n.notice) && !known.has(n.notice.insurer)).map((n) => n.notice.insurer))] }
}

export interface PensionNoticeView extends Pick<Row, 'id' | 'employeeId' | 'state' | 'submittedAt' | 'ticket'> {
  name: string
  number: number
  title: string
  day: string
  insurer: string
  /** Made by hand and not sent yet: may be deleted. */
  removable: boolean
  /** Field and value in the order of the form of the SV-Meldeportal. */
  fields: [string, string][]
  gaps: string[]
}

export const pensionTitle = (n: PensionNotice, cancels: boolean): string => `${cancels ? 'Stornierung, ' : ''}${n.capital ? 'Kapitalleistung' : pensionReasons[n.reason]}`
const aids = { yes: 'Ja', no: 'Nein', unknown: 'Unbekannt' }
function fieldsOf(client: Client, e: EmployeeRecord, n: PensionNotice, cancels: boolean): [string, string][] {
  const part = e.pension?.list.find((p) => p.ref === (n.of ?? n.ref))
  const place = [e.zip, e.city].filter(Boolean).join(' ')
  const all: [string, string | null | undefined][] = [
    ['Abgabegrund', `${n.reason} ${pensionReasons[n.reason]}`], ['Stornierung', cancels ? 'Ja, einer früheren Meldung' : null],
    ['Zahlstellennummer', payerAt(payrollSettings(client), n.day)], ['Name der Zahlstelle', client.name], ['Krankenkasse', `${insurerName(n.insurer)} (${n.insurer})`],
    ['Aktenzeichen der Zahlstelle', n.ref], ['Aktenzeichen der Krankenkasse', part?.answer?.ref],
    ['Versicherungsnummer', e.svNumber], ['Name', e.lastName], ['Vorname', e.firstName], ['Titel', e.title], ['Geburtsdatum', formatDate(e.birthDate)], ['Geschlecht', sexes[e.sex]],
    ...(e.svNumber ? [] : [['Geburtsname', e.birthName], ['Geburtsort', e.birthPlace]] as [string, string | null][]),
    ['Straße', e.street], ['Postleitzahl und Ort', place], ['Land', e.country === 'DE' ? null : e.country],
    ['Art des Versorgungsbezugs', n.byLaw ? '0 Versorgungsbezug nach § 229 Abs. 1 Satz 1 Nr. 1 bis 4 SGB V' : '5 Betriebsrente'], ['Waisenleistung', n.orphan ? `${n.orphan}` : null], ['Anspruch auf Beihilfe', aids[n.aid]], ['Anteiliger Ausschlusstatbestand', n.ownPart ? 'Ja, ein Teil beruht auf eigenen Beiträgen und ist nicht im Betrag' : null],
    ['Beginn des Versorgungsbezugs', formatDate(n.start)], ['Datum der Änderung', n.reason === '2' ? formatDate(n.day) : null], ['Ende des Versorgungsbezugs', n.reason === '3' ? formatDate(n.day) : null],
    ['Höhe des laufenden Versorgungsbezugs', n.amount === null ? null : `${formatEuro(n.amount)} im vollen Monat`],
    ...(n.capital ? [['Auszahlung der Kapitalleistung', formatDate(n.capital.paid)], ['Zeitraum der Kapitalleistung', `${formatDate(n.capital.from)} bis ${formatDate(n.capital.to)}`], ['Höhe der Kapitalleistung', formatEuro(n.capital.amount)]] as [string, string][] : []),
  ]
  return all.filter((f): f is [string, string] => Boolean(f[1]))
}
function gapsOf(client: Client, e: EmployeeRecord, n: PensionNotice): string[] {
  const gaps: string[] = []
  if (!payrollSettings(client).payerNumber) gaps.push('Zahlstellennummer')
  if (e.svNumber ? !isSvNumber(e.svNumber) : n.reason !== '1' && n.reason !== '5') gaps.push('Versicherungsnummer mit richtiger Prüfziffer')
  if (!e.birthDate) gaps.push('Geburtsdatum')
  if (!e.svNumber && !e.birthPlace) gaps.push('Versicherungsnummer oder Geburtsort')
  if (!e.street || !e.zip || !e.city) gaps.push('Anschrift')
  return gaps
}

export function listPensionNotices(db: Db, client: Client): PensionNoticeView[] {
  const people = new Map(recipients(db, client).map((e) => [e.id, { e, history: changes(db, e.id) }]))
  return db.all<Row>("SELECT * FROM payPensionNotices WHERE clientId = ? ORDER BY state = 'open' DESC, CASE WHEN state = 'open' THEN day END, submittedAt DESC, id DESC", [client.id]).flatMap(({ data, key, cancels, ...row }) => {
    const person = people.get(row.employeeId)
    if (!person) return []
    const n = JSON.parse(data) as PensionNotice
    const e = recordAt(person.history, n.day)
    return [{ id: row.id, employeeId: row.employeeId, state: row.state, submittedAt: row.submittedAt, ticket: row.ticket, name: fullName(e), number: person.e.number, title: pensionTitle(n, cancels !== null), day: n.day, insurer: insurerName(n.insurer), removable: row.state === 'open' && byHand(key), fields: fieldsOf(client, e, n, cancels !== null), gaps: gapsOf(client, e, n) }]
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
/** Running and granted pensions with what the insurers answered. */
export const pensionRows = (db: Db, client: Client, month: string): PensionRow[] =>
  employees(db, client.id, { who: 'active', date: endOfMonth(`${month}-01`) }).flatMap((e) =>
    e.kind !== 'companyPension' || e.pension?.cover === 'private' || (e.end && e.end < `${month}-01`) ? [] : (e.pension?.list ?? []).filter((p) => !p.end || p.end >= `${month}-01`).map((p) => ({ employeeId: e.id, name: nameOf(e), ref: p.ref, insurer: e.insurer && insurerName(e.insurer), amount: p.amount, start: p.start, answer: p.answer })))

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
