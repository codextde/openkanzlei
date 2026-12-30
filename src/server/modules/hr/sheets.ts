import { createHash } from 'node:crypto'
import type { Content, TableCell } from 'pdfmake/interfaces'
import { addMonths, endOfMonth, formatDate, formatMonth, type IsoDate, localDay, today, weekday } from '../../../core/dates.ts'
import { shareOf } from '../../../core/hr/days.ts'
import { recordedLate } from '../../../core/hr/worktime.ts'
import { baseWageType } from '../../../core/payroll/wagetypes.ts'
import personal from '../../../data/personal.json' with { type: 'json' }
import { writeAudit } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { ink, plainTable, reportPdf } from '../../pdf.ts'
import { xlsx } from '../../xlsx.ts'
import { addEmployeeDocument, addMovement, isLocked, removeMovement } from '../payroll/service.ts'
import { getSetting } from '../system/settings.ts'
import { type AbsenceEntry, listAbsences, sickPayOf, spanOf, tellEmployee, tellEmployer } from './absences.ts'
import { type Employee, person, type Person, staffBetween, toPerson } from './people.ts'
import { hrSettings } from './settings.ts'
import { balanceAt, bookBalance, listShifts, type Sheet, sheetOf, timeMonth, type TimeMonth } from './times.ts'

export const clockText = (minutes: number): string => `${minutes < 0 ? '−' : ''}${Math.floor(Math.abs(minutes) / 60)}:${String(Math.round(Math.abs(minutes)) % 60).padStart(2, '0')}`
const dayNames = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
const hourText = (local: string, day: IsoDate) => `${local.slice(11)}${local.slice(0, 10) > day ? ' (+1)' : ''}`

/** What a signature stands for. */
export function snapshot(m: Pick<TimeMonth, 'month' | 'planned' | 'worked' | 'credit' | 'before' | 'balance' | 'days'>): { data: string; hash: string } {
  const data = JSON.stringify({ month: m.month, planned: m.planned, worked: m.worked, credit: m.credit, before: m.before, balance: m.balance, days: m.days.filter((d) => d.shifts.length || d.absence).map((d) => ({ date: d.date, worked: d.worked, credit: d.credit, absence: d.absence?.label, shifts: d.shifts.map((s) => [s.start, s.end, s.pause]) })) })
  return { data, hash: createHash('sha256').update(data).digest('hex') }
}
function requireComplete(m: TimeMonth) {
  if (`${m.month}-01` > today()) throw new AppError('Dieser Monat hat noch nicht begonnen.')
  if (endOfMonth(`${m.month}-01`) >= today()) throw new AppError('Der Monat ist noch nicht zu Ende.')
  if (m.days.some((d) => d.proposals.length)) throw new AppError('Es gibt noch Änderungen, über die nicht entschieden ist.')
  if (m.days.some((d) => d.shifts.some((s) => !s.end))) throw new AppError('Bei einer Schicht fehlt das Ende.')
}

/** The employee confirms the month. */
export function signSheet(db: Db, p: Person, month: string): void {
  db.tx(() => {
    const m = timeMonth(db, p, month)
    requireComplete(m)
    if (m.sheet?.signedAt) throw new AppError('Dieser Monat ist schon unterschrieben.')
    const { data, hash } = snapshot(m)
    db.run('INSERT INTO hrSheets (clientId, employeeId, month, data, hash, signedAt, signedName) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (employeeId, month) DO UPDATE SET data = excluded.data, hash = excluded.hash, signedAt = excluded.signedAt, signedName = excluded.signedName', [
      p.client.id, p.e.id, month, data, hash, new Date().toISOString(), p.name,
    ])
    writeAudit(db, p.e.userId, p.client.id, 'sign', 'timesheet', `${p.e.id}:${month}`, { hash })
    tellEmployer(db, p.client.id, `${p.name} hat den Stundenzettel ${formatMonth(month)} unterschrieben`, '/zeiten', p.e.userId)
  })
}
export function unsignSheet(db: Db, p: Person, month: string): void {
  const sheet = sheetOf(db, p.e.id, month)
  if (!sheet?.signedAt) return
  if (sheet.approvedAt) throw new AppError('Ihr Arbeitgeber hat den Monat schon abgeschlossen.')
  db.remove('hrSheets', sheet.id)
}

const movementRef = (employeeId: number, month: string, nr: string) => `time:${employeeId}:${month}:${nr}`
const supplementTypes = { night25: '1200', night40: '1201', sunday50: '1210', holiday125: '1220', holiday150: '1221' } as const
const handedTypes = (e: Employee): string[] => [...Object.values(supplementTypes), '1100', baseWageType(e)]
const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100

/** Hours the employer pays: worked, public holidays and paid time off. */
export function paidMinutes(p: Person, m: TimeMonth, absences: AbsenceEntry[]): number {
  const sick = sickPayOf(p, absences)
  return m.days.reduce((n, d) => {
    const a = d.absence && absences.find((x) => x.id === d.absence!.id)
    const paid = a && (['vacation', 'special', 'training'].includes(a.kind) || (a.kind === 'sick' && (sick.get(a.id)?.paidUntil ?? '') >= d.date))
    const holiday = d.holiday && !a ? Math.round(p.calendar.weekAt(d.date)[weekday(d.date) - 1]! * 60) : 0
    return n + d.worked + holiday + (a && paid ? Math.round(d.planned * shareOf(spanOf(a), d.date)) : 0)
  }, 0)
}

export interface Handover {
  nr: string
  label: string
  hours: number
}
/** What payroll gets for a month. */
export function handoverLines(db: Db, p: Person, m: TimeMonth): Handover[] {
  const s = hrSettings(p.client)
  const lines: Handover[] = []
  if (s.overtime === 'pay' && p.e.payKind === 'hourly') lines.push({ nr: baseWageType(p.e), label: 'Stundenlohn', hours: hours(paidMinutes(p, m, listAbsences(db, p.client.id, { employeeId: p.e.id }))) })
  else if (s.overtime === 'pay' && m.diff > 0) lines.push({ nr: '1100', label: 'Überstunden', hours: hours(m.diff) })
  const names = { night25: 'Nachtarbeit 25 %', night40: 'Nachtarbeit 0 bis 4 Uhr 40 %', sunday50: 'Sonntagsarbeit 50 %', holiday125: 'Feiertagsarbeit 125 %', holiday150: 'Feiertagsarbeit 150 %' }
  if (s.supplements) for (const [key, nr] of Object.entries(supplementTypes) as [keyof typeof supplementTypes, string][]) if (m.supplements[key]) lines.push({ nr, label: names[key], hours: hours(m.supplements[key]) })
  return lines.filter((l) => l.hours > 0)
}

/** Closes the month: PDF into the personnel file, hours to payroll. Nothing can be changed afterwards until it is opened again. */
export async function approveSheet(db: Db, client: Client, employeeId: number, month: string, userId: number): Promise<{ lines: Handover[] }> {
  const p = person(db, client, employeeId)
  const m = timeMonth(db, p, month)
  requireComplete(m)
  if (m.sheet?.approvedAt) throw new AppError('Dieser Monat ist schon abgeschlossen.')
  const lines = handoverLines(db, p, m)
  const now = new Date().toISOString()
  // What is paid with the month leaves the account; by the hour that is every difference, otherwise only overtime.
  const paid = hrSettings(client).overtime === 'pay' && (p.e.payKind === 'hourly' || m.diff > 0) ? m.diff : 0
  const final = { ...m, booked: m.booked - paid, balance: m.balance - paid }
  const { data, hash } = snapshot(final)
  const pdf = await sheetPdf(db, p, { ...final, sheet: { ...(m.sheet ?? { id: 0, signedAt: null, signedName: null, handedAt: null, documentId: null }), hash, approvedAt: now } })
  db.tx(() => {
    if (snapshot(timeMonth(db, p, month)).hash !== snapshot(m).hash) throw new AppError('Die Zeiten haben sich gerade geändert. Bitte noch einmal prüfen.')
    if (paid) db.insert('hrBalances', { clientId: client.id, employeeId, day: endOfMonth(`${month}-01`), minutes: -paid, kind: 'payout', reason: `Ausgezahlt mit ${formatMonth(month)}`, createdAt: now, createdBy: userId })
    // Of a paid month only what is no longer due goes; payroll corrects the difference.
    for (const nr of handedTypes(p.e)) if (!lines.some((l) => l.nr === nr)) removeMovement(db, client.id, { ref: movementRef(employeeId, month, nr) })
    for (const l of lines) addMovement(db, client.id, { employeeId, month, nr: l.nr, quantity: l.hours, text: `Zeiterfassung ${formatMonth(month)}`, source: 'hr', ref: movementRef(employeeId, month, l.nr), userId })
    const documentId = addEmployeeDocument(db, client.id, { employeeId, folder: 'Arbeitszeit', visible: true, file: { name: `Stundenzettel ${month} ${p.name}.pdf`, title: `Stundenzettel ${formatMonth(month)}`, mime: 'application/pdf', bytes: pdf, date: endOfMonth(`${month}-01`), source: 'hr', userId } })
    db.run('INSERT INTO hrSheets (clientId, employeeId, month, data, hash, approvedAt, approvedBy, handedAt, documentId) VALUES ($c, $e, $m, $data, $hash, $now, $user, $handed, $doc) ON CONFLICT (employeeId, month) DO UPDATE SET data = $data, hash = $hash, approvedAt = $now, approvedBy = $user, handedAt = $handed, documentId = $doc', {
      c: client.id, e: employeeId, m: month, data, hash, now, user: userId, handed: lines.length ? now : null, doc: documentId,
    })
    writeAudit(db, userId, client.id, 'approve', 'timesheet', `${employeeId}:${month}`, { hash, lines })
    tellEmployee(db, p, `Stundenzettel ${formatMonth(month)} ist abgeschlossen`, '/zeiten')
  })
  return { lines }
}

export function reopenSheet(db: Db, client: Client, employeeId: number, month: string, reason: string, userId: number): void {
  db.tx(() => {
    const p = person(db, client, employeeId)
    const sheet = sheetOf(db, employeeId, month)
    if (!sheet) throw new AppError('Dieser Monat ist nicht abgeschlossen.')
    // A paid month keeps its hours until it is approved again, otherwise the next run would take the pay back.
    if (!isLocked(db, client.id, month)) for (const nr of handedTypes(p.e)) removeMovement(db, client.id, { ref: movementRef(employeeId, month, nr) })
    db.run("DELETE FROM hrBalances WHERE employeeId = ? AND kind = 'payout' AND reason = ?", [employeeId, `Ausgezahlt mit ${formatMonth(month)}`])
    db.remove('hrSheets', sheet.id)
    writeAudit(db, userId, client.id, 'reopen', 'timesheet', `${employeeId}:${month}`, { reason, hash: sheet.hash })
    tellEmployee(db, p, `Stundenzettel ${formatMonth(month)} wurde wieder geöffnet`, '/zeiten', reason)
  })
}

/** Pays hours from the account with a month's pay (wage type 1120). */
export function payOut(db: Db, client: Client, employeeId: number, month: string, minutes: number, userId: number): void {
  db.tx(() => {
    const p = person(db, client, employeeId)
    const day = endOfMonth(`${month}-01`) < today() ? endOfMonth(`${month}-01`) : today()
    if (minutes <= 0 || balanceAt(db, p, day) < minutes) throw new AppError('So viele Stunden sind nicht auf dem Konto.', 'minutes')
    const id = bookBalance(db, p, { day, minutes: -minutes, kind: 'payout', reason: `Auszahlung mit ${formatMonth(month)}` }, userId)
    addMovement(db, client.id, { employeeId, month, nr: '1120', quantity: hours(minutes), text: 'Auszahlung Zeitkonto', source: 'hr', ref: `time:payout:${id}`, userId })
    tellEmployee(db, p, `${clockText(minutes)} Stunden werden mit ${formatMonth(month)} ausgezahlt`, '/zeiten')
  })
}

const cell = (text: string | number, extra: Record<string, unknown> = {}): TableCell => ({ text: String(text), ...extra })
const right = (text: string): TableCell => ({ text, alignment: 'right', noWrap: true })
const head = (labels: string[], numbers: number[] = []): TableCell[] => labels.map((text, i) => ({ text, style: 'th', alignment: numbers.includes(i) ? 'right' : 'left' }))

export function sheetPdf(db: Db, p: Person, m: TimeMonth & { sheet: Sheet | null }): Promise<Uint8Array> {
  const rows = m.days.map((d): TableCell[] => [
    cell(`${dayNames[weekday(d.date) - 1]} ${formatDate(d.date).slice(0, 6)}`, weekday(d.date) > 5 ? { color: ink.muted } : {}),
    cell(d.shifts.map((s) => hourText(s.start, d.date)).join('\n')),
    cell(d.shifts.map((s) => (s.end ? hourText(s.end, d.date) : 'offen')).join('\n')),
    right(d.pause ? clockText(d.pause) : ''), right(d.worked ? clockText(d.worked) : ''), right(d.planned ? clockText(d.planned) : ''),
    cell([d.holiday, d.absence?.label, ...d.shifts.map((s) => s.note)].filter(Boolean).join(', '), { color: ink.muted }),
  ])
  const fact = (label: string, minutes: number): Content => ({ stack: [{ text: label, style: 'muted', fontSize: 8 }, { text: `${clockText(minutes)} Std.`, bold: true, fontSize: 11 }] })
  const sheet = m.sheet
  return reportPdf(db, p.client, {
    title: `Stundenzettel ${formatMonth(m.month)}`, subtitle: `${p.name}, Personalnummer ${p.e.number}`,
    content: [
      { columns: [fact('Vereinbart', m.planned), fact('Gearbeitet', m.worked), fact('Urlaub, Krankheit u. a.', m.credit), fact('Konto vorher', m.before), fact('Konto nachher', m.balance)], margin: [0, 0, 0, 12] },
      { table: { headerRows: 1, widths: [44, 52, 52, 40, 48, 48, '*'], body: [head(['Tag', 'Beginn', 'Ende', 'Pause', 'Arbeit', 'Soll', 'Bemerkung'], [3, 4, 5]), ...rows] }, layout: plainTable, fontSize: 8 },
      { text: [sheet?.signedAt ? `Bestätigt von ${sheet.signedName} am ${formatDate(localDay(sheet.signedAt))}. ` : 'Vom Mitarbeiter nicht bestätigt. ', sheet?.approvedAt ? `Abgeschlossen vom Arbeitgeber am ${formatDate(localDay(sheet.approvedAt))}. ` : '', sheet ? `Prüfsumme ${sheet.hash.slice(0, 16)}` : ''], margin: [0, 10, 0, 0], style: 'muted', fontSize: 8 },
    ],
  })
}

/** Who needs the record of § 17 MiLoG: minijobs always, everybody in the branches of § 2a SchwarzArbG. */
export const needsRecord = (client: Client, e: Employee): boolean => e.kind === 'minijob' || hrSettings(client).branch !== null
export const branches = personal.aufzeichnung.branchen as Record<string, string>

interface RecordLine {
  employee: Employee
  name: string
  day: IsoDate
  start: string
  end: string
  pause: number
  minutes: number
  recordedAt: IsoDate
  late: boolean
}
export function wageRecords(db: Db, client: Client, from: IsoDate, to: IsoDate, everybody: boolean): RecordLine[] {
  const staff = new Map(staffBetween(db, client.id, from, to).filter((e) => everybody || needsRecord(client, e)).map((e) => [e.id, toPerson(db, client, e)]))
  return listShifts(db, client.id, { from, to, status: ['valid'] }).flatMap((s) => {
    const p = staff.get(s.employeeId)
    if (!p) return []
    // A correction does not make the first record late.
    let first = s
    while (first.replaces) first = { ...first, ...db.one<{ replaces: number | null; createdAt: string }>('SELECT replaces, createdAt FROM hrShifts WHERE id = ?', [first.replaces])! }
    const recordedAt = localDay(first.createdAt)
    return [{ employee: p.e, name: p.name, day: s.day, start: s.start, end: s.end!, pause: s.pause, minutes: s.minutes, recordedAt, late: recordedLate(s.day, recordedAt) }]
  }).sort((a, b) => a.employee.number - b.employee.number || a.start.localeCompare(b.start))
}
export function recordsXlsx(db: Db, client: Client, from: IsoDate, to: IsoDate, everybody: boolean): Uint8Array {
  const lines = wageRecords(db, client, from, to, everybody)
  const firm = getSetting<{ name: string }>(db, 'firm', { name: '' })
  return xlsx([{
    name: 'Arbeitszeiten', title: [`Aufzeichnung der Arbeitszeit nach § 17 MiLoG: ${client.name}`, `${formatDate(from)} bis ${formatDate(to)}, erstellt am ${formatDate(today())}${firm.name ? ` von ${firm.name}` : ''}`],
    columns: [{ label: 'Personalnummer', width: 15 }, { label: 'Name', width: 26 }, { label: 'Tag', type: 'date' }, { label: 'Beginn', width: 10 }, { label: 'Ende', width: 12 }, { label: 'Pause (Min.)', type: 'number', width: 12 }, { label: 'Dauer (Std.)', width: 12 }, { label: 'Aufgezeichnet am', type: 'date', width: 17 }],
    rows: lines.map((l) => [l.employee.number, l.name, l.day, hourText(l.start, l.day), hourText(l.end, l.day), l.pause, clockText(l.minutes), l.recordedAt]),
  }])
}
export function recordsPdf(db: Db, client: Client, from: IsoDate, to: IsoDate, everybody: boolean): Promise<Uint8Array> {
  const groups = [...Map.groupBy(wageRecords(db, client, from, to, everybody), (l) => l.employee.id).values()]
  const kept = formatDate(addMonths(to, 24))
  return reportPdf(db, client, {
    title: 'Aufzeichnung der Arbeitszeit', subtitle: `§ 17 MiLoG, ${formatDate(from)} bis ${formatDate(to)}`,
    content: [
      ...groups.map((lines, i): Content => ({
        stack: [
          { text: `${lines[0]!.name}, Personalnummer ${lines[0]!.employee.number}`, style: 'h2' },
          { table: { headerRows: 1, widths: [70, 55, 60, 45, 55, '*'], body: [head(['Tag', 'Beginn', 'Ende', 'Pause', 'Dauer', 'Aufgezeichnet am'], [3, 4]), ...lines.map((l) => [cell(`${dayNames[weekday(l.day) - 1]} ${formatDate(l.day)}`), cell(hourText(l.start, l.day)), cell(hourText(l.end, l.day)), right(clockText(l.pause)), right(clockText(l.minutes)), cell(formatDate(l.recordedAt))]), [cell('Summe', { bold: true }), '', '', '', { ...(right(clockText(lines.reduce((n, l) => n + l.minutes, 0))) as object), bold: true } as TableCell, '']] }, layout: plainTable, fontSize: 8 },
        ],
        pageBreak: i ? 'before' : undefined,
      })),
      groups.length ? { text: `Mindestens bis ${kept} aufbewahren.`, style: 'muted', margin: [0, 10, 0, 0] } : { text: 'In diesem Zeitraum sind keine Zeiten aufgezeichnet.' },
    ],
  })
}
