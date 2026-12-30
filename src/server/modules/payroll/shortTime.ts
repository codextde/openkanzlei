import { endOfMonth, formatDate, formatMonth, today } from '../../../core/dates.ts'
import { formatEuro } from '../../../core/money.ts'
import { payrollAccounts } from '../../../core/payroll/posting.ts'
import { claimDeadline, durationOf, longestDuration, rowTotal, shortTimeKinds, type ShortTimeKind, type ShortTimeRow, shortTimeRow } from '../../../core/payroll/shortTime.ts'
import { mergeLists, type ShortTimeList } from '../../../core/payroll/shortTimeRecord.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { payAccount } from './booking.ts'
import { effective } from './effective.ts'
import { nameOf } from './run.ts'
import { type Employee, employees } from './service.ts'
import { ratesFor } from './settings.ts'
import { claimList } from './shortTimeList.ts'
import { type Kept, readStored, zShortTimeList } from './stored.ts'

/** Short-time work of a firm or a department: numbers and time of the approval. */
export interface ShortTimeCase {
  id: number
  kind: ShortTimeKind
  /** Betriebsabteilung; the whole firm when missing. */
  department: string | null
  companyNumber: string
  /** Kug number (Stammnummer) and number of the Arbeitsausfall from the notice. */
  kugNumber: string | null
  caseNumber: string | null
  /** Address of the Agentur für Arbeit. */
  agency: string | null
  /** There is a works council; it signs the claim. */
  council: number
  start: string
  end: string | null
  note: string | null
}
export type CaseInput = Omit<ShortTimeCase, 'id' | 'council'> & { council: boolean }
export const cases = (db: Db, clientId: number): ShortTimeCase[] => db.all<ShortTimeCase>('SELECT id, kind, department, companyNumber, kugNumber, caseNumber, agency, council, start, "end", note FROM payShortTime WHERE clientId = ? ORDER BY start DESC, id DESC', [clientId])

export function saveCase(db: Db, clientId: number, id: number | null, input: CaseInput, userId: number): number {
  if (input.end && input.end < input.start) throw new AppError('Das Ende liegt vor dem Beginn.', 'end')
  if (input.kind === 'normal' && !input.end) throw new AppError('Bitte das Ende der Bewilligung eintragen. Es steht im Bescheid der Agentur für Arbeit.', 'end')
  const clash = cases(db, clientId).find((c) => c.id !== id && c.kind === input.kind && (c.department ?? '') === (input.department ?? '') && c.start <= (input.end ?? '9999') && (c.end ?? '9999') >= input.start)
  if (clash) throw new AppError('Für diese Zeit gibt es schon eine Kurzarbeit mit derselben Abteilung.', 'start')
  const row = { ...input, council: input.council ? 1 : 0 }
  if (id === null) return db.insert('payShortTime', { ...row, clientId, createdAt: new Date().toISOString(), createdBy: userId })
  if (!cases(db, clientId).some((c) => c.id === id)) throw new AppError('Diese Kurzarbeit gibt es nicht.', undefined, 404)
  db.update('payShortTime', id, row)
  return id
}
export function removeCase(db: Db, clientId: number, id: number): void {
  if (db.value('SELECT id FROM payShortTimeClaims WHERE caseId = ? LIMIT 1', [id])) throw new AppError('Dazu ist schon ein Antrag vermerkt. Bitte statt zu löschen das Ende ändern.')
  db.run('DELETE FROM payShortTime WHERE id = ? AND clientId = ?', [id, clientId])
}

export interface ClaimPerson extends ShortTimeRow {
  employeeId: number
  name: string
  svNumber: string | null
  sex: Employee['sex']
  /** Personalveränderung in the month, in words. */
  change: string | null
  /** Zusatzbeitrag of the health insurer, for the refund of contributions. */
  supplement: number | null
  total: number
}
export interface Claim {
  key: string
  month: string
  kind: ShortTimeKind
  case: ShortTimeCase | null
  people: ClaimPerson[]
  /** Everybody employed in the firm or the department in this month. */
  employed: number
  sums: { hours: number; target: number; actual: number; benefit: number; extra: number; bonus: number; refund: number; total: number }
  deadline: string
  state: 'open' | 'submitted' | 'paid'
  submittedAt: string | null
  /** Of the file it went out with. */
  ticket: string | null
  paidAt: string | null
  paidAmount: number | null
  /** What the claim said when it was handed in, if the wages have changed since. */
  claimed: number | null
  corrected: number
  /** The list handed in last; missing for claims noted before the program kept it. */
  list: ShortTimeList | null
  warnings: string[]
}
interface StoredClaim {
  caseId: number
  month: string
  state: 'submitted' | 'paid'
  amount: number
  corrected: number
  list: string | null
  submittedAt: string
  ticket: string | null
  paidAt: string | null
  paidAmount: number | null
}

const covers = (c: ShortTimeCase, month: string) => c.start <= endOfMonth(`${month}-01`) && (!c.end || c.end >= `${month}-01`)
/** Personalveränderung the form asks for: a new job, or one that is about to end. */
function changeOf(e: Employee, month: string): string | null {
  if (e.start.startsWith(month)) return `Neueinstellung ${formatDate(e.start)}`
  if (!e.end || e.end < `${month}-01`) return null
  return `${{ agreement: 'Aufhebungsvertrag', retirement: 'Altersrente' }[e.endReason as string] ?? 'Kündigung oder Vertragsende'} zum ${formatDate(e.end)}`
}
export const employedIn = (staff: Employee[], month: string, department: string | null) =>
  staff.filter((e) => e.start <= endOfMonth(`${month}-01`) && (!e.end || e.end >= `${month}-01`) && !['owner', 'official', 'companyPension'].includes(e.kind) && (!department || e.department === department))

/** Claims of a time, one for each month, kind and approved case; months without approval stand alone. */
export function claims(db: Db, client: Client, from: string, to: string): Claim[] {
  const list = cases(db, client.id)
  const stored = db.all<StoredClaim>('SELECT caseId, month, state, amount, corrected, list, submittedAt, ticket, paidAt, paidAmount FROM payShortTimeClaims WHERE clientId = ?', [client.id])
  const slips = effective(db, client.id, '2000-01', to)
  const staff = employees(db, client.id, { who: 'active', date: endOfMonth(`${to}-01`) })
  const groups = new Map<string, { month: string; kind: ShortTimeKind; found: ShortTimeCase | null; people: ClaimPerson[] }>()
  const used = new Map<string, string[]>()
  const place = (c: ShortTimeCase | null) => c?.department ?? ''
  for (const e of staff) {
    for (const [month, slip] of slips.get(e.id) ?? []) {
      for (const kind of Object.keys(shortTimeKinds) as ShortTimeKind[]) {
        const row = shortTimeRow(slip, kind)
        if (!row) continue
        const fitting = list.filter((c) => c.kind === kind && covers(c, month))
        const found = fitting.find((c) => c.department && c.department === e.department) ?? fitting.find((c) => !c.department) ?? null
        if (kind === 'normal') used.set(place(found), [...(used.get(place(found)) ?? []), month])
        if (month < from) continue
        const key = `${month}:${kind}:${found?.id ?? 'none'}`
        const members = groups.get(key) ?? { month, kind, found, people: [] }
        groups.set(key, members)
        const health = slip.person.contributionGroup[0] !== '0'
        members.people.push({ ...row, employeeId: e.id, name: nameOf(e), svNumber: slip.person.svNumber, sex: e.sex, change: changeOf(e, month), supplement: health ? (ratesFor(slip.person, month)?.supplement ?? null) : null, total: rowTotal(row) })
      }
    }
  }
  // Nobody is left, but a claim went out: it has to be corrected to nothing.
  for (const row of stored) {
    const found = list.find((c) => c.id === row.caseId)
    if (found && row.month >= from && row.month <= to && !groups.has(`${row.month}:${found.kind}:${found.id}`)) groups.set(`${row.month}:${found.kind}:${found.id}`, { month: row.month, kind: found.kind, found, people: [] })
  }
  return [...groups].map(([key, g]): Claim => {
    const row = g.found ? stored.find((r) => r.caseId === g.found!.id && r.month === g.month) : undefined
    const sum = (pick: (p: ClaimPerson) => number) => g.people.reduce((n, p) => n + pick(p), 0)
    const sums = { hours: sum((p) => p.hours), target: sum((p) => p.figures?.target ?? 0), actual: sum((p) => p.figures?.actual ?? 0), benefit: sum((p) => p.benefit), extra: sum((p) => p.extra.amount), bonus: sum((p) => p.bonus.amount), refund: sum((p) => p.refund), total: sum((p) => p.total) }
    const people = g.people.sort((a, b) => a.name.localeCompare(b.name, 'de'))
    const employed = employedIn(staff, g.month, g.found?.department ?? null).length
    const last = row?.list ? readStored(zShortTimeList, row.list) : null
    const differs = row !== undefined && (row.amount !== sums.total || (last !== null && mergeLists(last, claimList(db, { month: g.month, kind: g.kind, people, employed }, staff, slips)).differs))
    const claim: Omit<Claim, 'warnings'> = {
      key, month: g.month, kind: g.kind, case: g.found, people, employed, sums, list: last, deadline: claimDeadline(g.month, client.state),
      state: row?.state ?? 'open', submittedAt: row?.submittedAt ?? null, ticket: row?.ticket ?? null, paidAt: row?.paidAt ?? null, paidAmount: row?.paidAmount ?? null, claimed: differs ? row.amount : null, corrected: row?.corrected ?? 0,
    }
    return { ...claim, warnings: warningsOf(claim, (used.get(place(g.found)) ?? []).filter((m) => m <= g.month), staff) }
  }).sort((a, b) => b.month.localeCompare(a.month) || a.kind.localeCompare(b.kind))
}

function warningsOf(c: Omit<Claim, 'warnings'>, months: string[], staff: Employee[]): string[] {
  const list: string[] = []
  if (!c.case) list.push(c.kind === 'normal' ? `Für ${formatMonth(c.month)} ist keine Bewilligung eingetragen. Kurzarbeitergeld gibt es erst ab dem Monat, in dem die Anzeige bei der Agentur für Arbeit eingeht (§ 99 SGB III).` : 'Für die Saison-Kurzarbeit fehlen noch die Kug-Nummer und die Betriebsnummer.')
  if (c.state === 'open' && c.deadline < today()) list.push(`Die Frist ist am ${formatDate(c.deadline)} abgelaufen. Danach zahlt die Agentur für Arbeit nicht mehr (§ 325 Abs. 3 SGB III).`)
  if (c.claimed !== null) list.push(c.claimed === c.sums.total ? 'Angaben zu Beschäftigten haben sich seit dem Antrag geändert. Bitte einen Korrekturantrag abgeben.' : `Beantragt sind ${formatEuro(c.claimed)}, die Abrechnung ergibt jetzt ${formatEuro(c.sums.total)}. Bitte einen Korrekturantrag abgeben.`)
  if (c.claimed !== null && c.deadline < today() && c.list && c.people.some((p) => !c.list!.entries.some((e) => e.Identifikation === String(staff.find((s) => s.id === p.employeeId)!.number)))) list.push(`Seit dem ${formatDate(c.deadline)} lassen sich keine weiteren Beschäftigten nachmelden (§ 325 Abs. 3 SGB III).`)
  if (c.people.some((p) => p.hours > 0 && !p.figures)) list.push('Bei einem Teil der Abrechnungen fehlen Soll- und Ist-Entgelt. Bitte diese Monate neu berechnen.')
  if (c.kind !== 'normal') return list
  const duration = durationOf(months)
  const limit = longestDuration(c.month)
  if (duration && duration.used > limit) list.push(`Seit ${formatMonth(duration.start)} ist das der ${duration.used}. Monat mit Kurzarbeitergeld. Höchstens ${limit} Monate sind möglich (§ 104 SGB III).`)
  // Trainees do not count for the third (§ 96 Abs. 1 Satz 2 SGB III).
  const counted = employedIn(staff, c.month, c.case?.department ?? null).filter((e) => e.kind !== 'trainee')
  const affected = c.people.filter((p) => p.figures && p.figures.target - p.figures.actual > p.figures.target / 10 && counted.some((e) => e.id === p.employeeId)).length
  if (affected * 3 < counted.length) list.push(`Mehr als 10 % Entgelt fehlen bei ${affected} von ${counted.length} Beschäftigten. Nötig ist mindestens ein Drittel (§ 96 SGB III).`)
  return list
}

function claimOf(db: Db, client: Client, caseId: number, month: string): Claim {
  const found = claims(db, client, month, month).find((c) => c.case?.id === caseId)
  if (!found) throw new AppError('Für diesen Monat gibt es keinen Anspruch.', undefined, 404)
  return found
}
const deadlineRef = (caseId: number, month: string) => `kug:${caseId}:${month}`

const earlierClaim = (db: Db, caseId: number, month: string) => db.one<NonNullable<Kept<'shortTime'>['earlier']>>('SELECT state, amount, list, corrected, submittedAt, ticket FROM payShortTimeClaims WHERE caseId = ? AND month = ?', [caseId, month])
/** The figures of a claim nobody has handed in yet, and the claim a correction replaces. */
export function claimCopy(db: Db, client: Client, caseId: number, month: string): Kept<'shortTime'> {
  const claim = claimOf(db, client, caseId, month)
  if (claim.state !== 'open' && claim.claimed === null) throw new AppError('Dieser Antrag ist schon abgegeben.')
  const now = claimList(db, claim, employees(db, client.id, { who: 'active', date: endOfMonth(`${month}-01`) }), effective(db, client.id, month, month))
  return { department: claim.case!.department, amount: claim.sums.total, list: JSON.stringify(claim.list ? mergeLists(claim.list, now).list : now), earlier: earlierClaim(db, caseId, month) }
}
/** The claim went to the Agentur für Arbeit; done again after a correction. What somebody has noted since the copy stays. */
export function storeClaim(db: Db, clientId: number, caseId: number, month: string, c: Kept<'shortTime'>, o: { date: string; userId: number; ticket: string | null }): void {
  if (JSON.stringify(earlierClaim(db, caseId, month)) !== JSON.stringify(c.earlier)) return
  db.run(
    `INSERT INTO payShortTimeClaims (caseId, clientId, month, state, amount, list, submittedAt, submittedBy, ticket) VALUES (?, ?, ?, 'submitted', ?, ?, ?, ?, ?)
     ON CONFLICT (caseId, month) DO UPDATE SET state = 'submitted', amount = excluded.amount, list = excluded.list, corrected = corrected + 1, submittedAt = excluded.submittedAt, submittedBy = excluded.submittedBy, ticket = excluded.ticket`,
    [caseId, clientId, month, c.amount, c.list, o.date, o.userId, o.ticket],
  )
  finishDeadline(db, deadlineRef(caseId, month), o.userId)
}
export const submitClaim = (db: Db, client: Client, caseId: number, month: string, date: string, userId: number): void => storeClaim(db, client.id, caseId, month, claimCopy(db, client, caseId, month), { date, userId, ticket: null })
/** The office never got it: a first claim is open again, before a correction stands what was there. */
export function takeBackClaim(db: Db, caseId: number, month: string, { earlier }: Kept<'shortTime'>): void {
  if (!earlier) return void db.run('DELETE FROM payShortTimeClaims WHERE caseId = ? AND month = ?', [caseId, month])
  db.run('UPDATE payShortTimeClaims SET state = $state, amount = $amount, list = $list, corrected = $corrected, submittedAt = $submittedAt, ticket = $ticket WHERE caseId = $caseId AND month = $month', { ...earlier, caseId, month })
}
/** Money has arrived, or the note was a mistake. */
export function payClaim(db: Db, client: Client, caseId: number, month: string, paid: { date: string; amount: number } | null): void {
  if (claimOf(db, client, caseId, month).state === 'open') throw new AppError('Der Antrag ist noch nicht abgegeben.')
  db.run('UPDATE payShortTimeClaims SET state = ?, paidAt = ?, paidAmount = ? WHERE caseId = ? AND month = ? AND clientId = ?', [paid ? 'paid' : 'submitted', paid?.date ?? null, paid?.amount ?? null, caseId, month, client.id])
}
export function reopenClaim(db: Db, client: Client, caseId: number, month: string): void {
  if (claimOf(db, client, caseId, month).state === 'paid') throw new AppError('Bitte zuerst den Zahlungseingang zurücknehmen.')
  db.run('DELETE FROM payShortTimeClaims WHERE caseId = ? AND month = ? AND clientId = ?', [caseId, month, client.id])
}

/** Claims by the wages, and what the ledger shows for them. */
export function agencyCheck(db: Db, client: Client) {
  const all = claims(db, client, '2000-01', '9998-12')
  const account = payAccount(db, client, payrollAccounts[client.chart].agency)
  const balance = (origin: string) => db.value<number>(`SELECT COALESCE(SUM(p.debit - p.credit), 0) FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.account = ? ${origin}`, [client.id, account]) ?? 0
  const claimed = all.reduce((n, c) => n + c.sums.total, 0)
  return { account, claimed, posted: balance("AND e.origin LIKE 'payroll:%'"), open: claimed - all.reduce((n, c) => n + (c.paidAmount ?? 0), 0), balance: balance('') }
}

/** After a month is locked: the last day for its claims goes into the deadlines of the practice. */
export function planShortTime(db: Db, client: Client, month: string): void {
  for (const c of cases(db, client.id).length ? claims(db, client, month, month) : []) {
    if (c.case && c.state === 'open' && c.deadline >= today()) setDeadline(db, { clientId: client.id, kind: 'other', title: `Antrag ${shortTimeKinds[c.kind]} ${formatMonth(month)}`, due: c.deadline, ref: deadlineRef(c.case.id, month), strict: true })
  }
}
