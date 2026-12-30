import type { z } from 'zod'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { type LevyClaim, levyClaims } from './levies.ts'
import { readStored, zClaim } from './stored.ts'

/** Refund claims that were handed in, as they were then: a later change is shown and waits for the user, who withdraws the old claim and claims again. */

type Filed = z.output<typeof zClaim>

interface Row {
  id: number
  employeeId: number
  month: string
  kind: LevyClaim['type']
  start: string
  data: string
  record: string | null
  state: 'submitted' | 'cancelling' | 'cancelled'
  submittedAt: string
  ticket: string | null
  kept: string | null
}
export interface FiledClaim extends Omit<Row, 'data'> {
  claim: Filed & { employeeId: number }
}
const keyOf = (c: Pick<Row, 'employeeId' | 'month' | 'kind' | 'start'>) => [c.employeeId, c.month, c.kind, c.start].join(' ')
const claimKey = (c: Pick<LevyClaim, 'employeeId' | 'month' | 'type' | 'start'>) => keyOf({ employeeId: c.employeeId, month: c.month, kind: c.type, start: c.start })
/** What a change of matters: only another period or another amount withdraws a claim (Verfahrensbeschreibung AAG 2.1.4). */
const figures = (c: Pick<LevyClaim, 'from' | 'to' | 'refund'>) => [c.from, c.to, c.refund].join(' ')

export const filedClaims = (db: Db, clientId: number): FiledClaim[] =>
  db.all<Row>('SELECT id, employeeId, month, kind, start, data, record, state, submittedAt, ticket, kept FROM payLevyClaims WHERE clientId = ? ORDER BY id', [clientId]).flatMap(({ data, ...row }) => {
    const claim = readStored(zClaim, data)
    return claim ? [{ ...row, claim: { ...claim, employeeId: row.employeeId } }] : []
  })

export type ClaimState = 'open' | 'submitted' | 'changed' | 'gone' | 'cancelling'
export interface ClaimRow extends LevyClaim {
  state: ClaimState
  /** The claim that was handed in, with the day and the ticket. */
  filed: { id: number; from: string; to: string; refund: number; submittedAt: string; ticket: string | null; byFile: boolean } | null
  /** How often this claim was withdrawn before: a new one needs a new id. */
  round: number
}
/** All claims of a year with what became of them. */
export function claimRows(db: Db, client: Client, year: number): ClaimRow[] {
  const filed = filedClaims(db, client.id).filter((r) => r.month.startsWith(`${year}-`))
  const live = levyClaims(db, client, year)
  const out = new Map(filed.filter((r) => r.state === 'submitted').map((r) => [keyOf(r), r]))
  const before = (r: FiledClaim): ClaimRow['filed'] => ({ id: r.id, from: r.claim.from, to: r.claim.to, refund: r.claim.refund, submittedAt: r.submittedAt, ticket: r.ticket, byFile: r.record !== null })
  const rows = live.map((c): ClaimRow => {
    const key = claimKey(c)
    const own = out.get(key)
    out.delete(key)
    const round = filed.filter((r) => keyOf(r) === key && r.state !== 'submitted').length
    const same = own && (figures(own.claim) === figures(c) || own.kept === figures(c))
    return { ...c, state: own ? (same ? 'submitted' : 'changed') : 'open', filed: own ? before(own) : null, round }
  })
  const rest = [...[...out.values()].filter((r) => r.kept !== '').map((r) => ({ r, state: 'gone' as const })), ...filed.filter((r) => r.state === 'cancelling').map((r) => ({ r, state: 'cancelling' as const }))]
  return [...rows, ...rest.map(({ r, state }): ClaimRow => ({ ...r.claim, state, filed: before(r), round: 0 }))]
    .sort((a, b) => b.month.localeCompare(a.month) || a.name.localeCompare(b.name, 'de') || a.from.localeCompare(b.from))
}

/** Notes that a claim was handed in, as it stands now or as it went out. */
export function fileClaim(db: Db, clientId: number, c: FiledClaim['claim'], o: { date: string; ticket: string | null; userId: number; record: string | null }): void {
  if (db.value("SELECT 1 FROM payLevyClaims WHERE clientId = ? AND employeeId = ? AND month = ? AND kind = ? AND start = ? AND state = 'submitted'", [clientId, c.employeeId, c.month, c.type, c.start])) return
  db.insert('payLevyClaims', { clientId, employeeId: c.employeeId, month: c.month, kind: c.type, start: c.start, data: JSON.stringify(zClaim.parse(c)), record: o.record, state: 'submitted', submittedAt: o.date, submittedBy: o.userId, ticket: o.ticket })
}
export type ClaimKey = Pick<Row, 'employeeId' | 'month' | 'kind' | 'start'>
/** Handed in by hand, in the SV-Meldeportal. */
export function submitClaims(db: Db, client: Client, keys: ClaimKey[], o: { date: string; ticket: string | null; userId: number }): void {
  const live = new Map([...new Set(keys.map((k) => k.month.slice(0, 4)))].flatMap((y) => claimRows(db, client, Number(y))).filter((c) => c.state === 'open').map((c) => [claimKey(c), c]))
  db.tx(() => {
    for (const k of keys) {
      const c = live.get(keyOf(k))
      if (!c) throw new AppError('Dieser Antrag ist nicht mehr offen.')
      if (c.noPeriod) throw new AppError(`${c.name}: Bitte zuerst die Fehlzeit „Beschäftigungsverbot“ eintragen, sie nennt Beginn und Ende.`)
      if (c.offHours === null) throw new AppError(`${c.name}: Bitte zuerst unter „Angaben“ eintragen, wie viele Ausfallstunden durch Kurzarbeit auf die Krankheitstage fallen.`)
      fileClaim(db, client.id, c, { ...o, record: null })
    }
  })
}
/** Everything open in the closed months. */
function openClaims(db: Db, client: Client): ClaimRow[] {
  const years = db.all<{ year: string }>("SELECT DISTINCT substr(month, 1, 4) AS year FROM payRuns WHERE clientId = ? AND status = 'locked'", [client.id])
  return years.flatMap(({ year }) => claimRows(db, client, Number(year))).filter((c) => c.state === 'open')
}
/** Earlier versions kept no record of the claims: by month what may be out already, as long as none is noted. */
export function oldClaims(db: Db, client: Client): { month: string; count: number; refund: number }[] {
  if (db.value('SELECT 1 FROM payLevyClaims WHERE clientId = ? LIMIT 1', [client.id])) return []
  const months = [...Map.groupBy(openClaims(db, client), (c) => c.month)].map(([month, list]) => ({ month, count: list.length, refund: list.reduce((n, c) => n + c.refund, 0) })).sort((a, b) => a.month.localeCompare(b.month))
  return months.length > 1 ? months : []
}
/** Notes all open claims up to a month as handed in before. */
export function noteOldClaims(db: Db, client: Client, until: string, o: { date: string; userId: number }): number {
  const list = openClaims(db, client).filter((c) => c.month <= until)
  db.tx(() => list.forEach((c) => fileClaim(db, client.id, c, { ...o, ticket: 'nachträglich vermerkt', record: null })))
  return list.length
}
const filedRow = (db: Db, clientId: number, id: number, states: Row['state'][]): Row => {
  const row = db.one<Row>('SELECT * FROM payLevyClaims WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row || !states.includes(row.state)) throw new AppError('Diesen Antrag gibt es so nicht mehr.', undefined, 404)
  return row
}
/** Withdraws a claim: the cancellation waits like every other record, and what is due today can be claimed again. */
export const cancelClaim = (db: Db, clientId: number, id: number): void => void db.update('payLevyClaims', filedRow(db, clientId, id, ['submitted']).id, { state: 'cancelling' })
/** The cancellation is handed in, by a file or in the SV-Meldeportal. */
export const closeCancellation = (db: Db, clientId: number, id: number, o: { date: string; ticket: string | null }): void => void db.update('payLevyClaims', filedRow(db, clientId, id, ['cancelling']).id, { state: 'cancelled', cancelledAt: o.date, cancelTicket: o.ticket })
/** The user has seen the difference and leaves the claim as it is; the next change asks again. */
export function keepClaim(db: Db, client: Client, id: number): void {
  const row = filedRow(db, client.id, id, ['submitted'])
  const now = levyClaims(db, client, Number(row.month.slice(0, 4))).find((c) => claimKey(c) === keyOf(row))
  db.update('payLevyClaims', row.id, { kept: now ? figures(now) : '' })
}
/** Takes back a note made by hand, or the wish to cancel. */
export function reopenClaim(db: Db, clientId: number, id: number): void {
  const row = filedRow(db, clientId, id, ['submitted', 'cancelling'])
  if (row.state === 'cancelling') {
    if (db.value("SELECT 1 FROM payLevyClaims WHERE clientId = ? AND employeeId = ? AND month = ? AND kind = ? AND start = ? AND state = 'submitted'", [clientId, row.employeeId, row.month, row.kind, row.start])) throw new AppError('Der neue Antrag ist schon abgegeben, die Stornierung gehört dazu.')
    db.update('payLevyClaims', row.id, { state: 'submitted' })
  } else if (row.record !== null) throw new AppError('Dieser Antrag ist als Datei übermittelt. Bitte stornieren Sie ihn.')
  else db.remove('payLevyClaims', row.id)
}
