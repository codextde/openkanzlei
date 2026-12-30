import type { z } from 'zod'
import type { Db } from '../../../db.ts'
import type { Client } from '../../../module.ts'
import { reopenStatement, statementCopy, storeStatement } from '../authorities.ts'
import { closeRefusal, closeRequest, reopenRefusal } from '../payDataAnswers.ts'
import { claimRows, closeCancellation, fileClaim, filedClaims } from '../levyRegister.ts'
import { listRequests, sheetText } from '../requests.ts'
import { cases, claimCopy, storeClaim, takeBackClaim } from '../shortTime.ts'
import { type FileContent, type Kept, readStored, zAbout, zSent } from '../stored.ts'
import type { About } from '../svSent.ts'

/** Records from the moment they go out: a copy of each, and what the registers say about it when it arrives or comes back. */

const registers = { notice: 'payNotices', pension: 'payPensionNotices', request: 'payRequests' } as const
type Register = keyof typeof registers
const isRegister = (what: About['what']): what is Register => what in registers
interface Row {
  id: number
  state: 'open' | 'submitted' | 'replaced'
  ticket: string | null
}
/** The entry a record came from. Many people share the key and even the moment, so the person belongs to it. */
const rowOf = <T extends Row>(db: Db, clientId: number, employeeId: number | null, a: About & { what: Register }): T | null =>
  db.one<T>(`SELECT * FROM ${registers[a.what]} WHERE clientId = $clientId AND employeeId = $employeeId AND createdAt = $createdAt AND ${a.what === 'request' ? 'kind = $key AND start = $start' : 'key = $key'}`,
    { clientId, employeeId, createdAt: a.createdAt ?? null, key: a.key ?? null, ...(a.what === 'request' ? { start: a.start ?? null } : {}) })
const caseOf = (db: Db, clientId: number, a: About, department: string | null) => cases(db, clientId).find((c) => `${c.kind} ${c.start}` === a.key && c.department === department)

/** One copy of every record, taken in the same step in which it is noted that the file goes out. */
export function freezeRecords(db: Db, client: Client, sendingId: number, list: FileContent): void {
  const people = new Map(db.all<{ id: number; number: number }>('SELECT id, number FROM employees WHERE clientId = ?', [client.id]).map((e) => [e.number, e.id]))
  const requests = list.some((r) => r.about?.what === 'request') ? listRequests(db, client) : []
  const contentOf = (a: About, who: string, employeeId: number | null): Kept<keyof typeof zSent> | null => {
    if (a.what === 'statement') return statementCopy(db, client, a.month!, a.key!)
    if (a.what === 'shortTime') {
      const own = cases(db, client.id).find((c) => `${c.kind} ${c.start}` === a.key && (c.department ?? client.name) === who)
      return own ? claimCopy(db, client, own.id, a.month!) : null
    }
    if (a.what === 'claim' && !a.cancels) {
      const own = claimRows(db, client, Number(a.month!.slice(0, 4))).find((c) => c.employeeId === employeeId && c.type === a.key && c.month === a.month && c.start === a.start && c.state === 'open')
      return own ? zSent.claim.parse(own) : null
    }
    if (!isRegister(a.what)) return null
    const row = rowOf<Row & Record<string, string>>(db, client.id, employeeId, { ...a, what: a.what })
    if (!row) return null
    const sheet = requests.find((r) => r.id === row.id)
    return zSent[a.what].parse({ ...row, ...(a.what === 'request' && sheet ? { sheet: sheetText(sheet) } : {}) })
  }
  for (const { id, who, title, about } of list) {
    const employeeId = people.get(about?.number ?? -1) ?? null
    const content = about ? contentOf(about, who, employeeId) : null
    db.insert('svSent', { clientId: client.id, sendingId, employeeId, record: id, who, title, about: about ? JSON.stringify(about) : null, content: content ? JSON.stringify(content) : null })
  }
}

export interface Copy {
  /** Its id in the file. */
  record: string
  employeeId: number | null
  about: About | null
  content: string | null
}
const copiesOf = (db: Db, sendingId: number): Copy[] =>
  db.all<Omit<Copy, 'about'> & { about: string | null }>('SELECT record, employeeId, about, content FROM svSent WHERE sendingId = ? ORDER BY id', [sendingId]).map((c) => ({ ...c, about: c.about === null ? null : readStored(zAbout, c.about) }))
const keptOf = <K extends keyof typeof zSent>(what: K, content: string | null): Kept<K> | null => (content === null ? null : readStored(zSent[what] as unknown as z.ZodType<Kept<K>>, content))

/** Marks what a file contained as handed in, as it was when it went out. What somebody has noted since stays; what has changed since becomes a cancellation and a new notice. */
export function closeRecords(db: Db, client: Client, sendingId: number, o: { ticket: string | null; date: string; userId: number }): void {
  const done = { state: 'submitted', submittedAt: o.date, submittedBy: o.userId, ticket: o.ticket }
  for (const { about: a, employeeId, content, record } of copiesOf(db, sendingId)) {
    if (a?.what === 'claim') {
      const kept = keptOf('claim', content)
      const withdrawn = a.cancels && filedClaims(db, client.id).find((r) => r.record === a.of && r.state === 'cancelling')
      if (withdrawn) closeCancellation(db, client.id, withdrawn.id, o)
      else if (kept && employeeId !== null) fileClaim(db, client.id, { ...kept, employeeId }, { ...o, record })
    } else if (a?.what === 'statement') {
      const kept = keptOf('statement', content)
      if (kept) storeStatement(db, client, a.month!, a.key!, kept, o)
    } else if (a?.what === 'shortTime') {
      const kept = keptOf('shortTime', content)
      const own = kept && caseOf(db, client.id, a, kept.department)
      if (own) storeClaim(db, client.id, own.id, a.month!, kept, o)
    } else if (a?.what === 'payData') {
      closeRefusal(db, client, a.key!)
    } else if (a?.what === 'fund' && a.month) {
      // The monthly report counts as handed in with the first of its files.
      db.run('INSERT INTO payFundReports (clientId, month, submittedAt, submittedBy, ticket) VALUES (?, ?, ?, ?, ?) ON CONFLICT (clientId, month) DO NOTHING', [client.id, a.month, o.date, o.userId, o.ticket])
    } else if (a && isRegister(a.what)) {
      const kept = keptOf(a.what, content)
      const row = rowOf(db, client.id, employeeId, { ...a, what: a.what })
      if (!kept || employeeId === null) continue
      if (a.what === 'request') closeRequest(db, client.id, a.key!, kept.data)
      if (row) row.state === 'open' && db.update(registers[a.what], row.id, { ...kept, ...done })
      else db.insert(registers[a.what], { clientId: client.id, employeeId, ...(a.what === 'request' ? { kind: a.key, start: a.start } : { key: a.key }), ...kept, ...done, createdAt: a.createdAt })
    }
  }
}

/** How a record that never arrived gets open again; null when there is nothing to open. With a ticket only what went out under it: the rest was noted by hand. */
export function wayBack(db: Db, clientId: number, { about: a, employeeId, content, record }: Copy, ticket?: string | null): (() => void) | null {
  const ours = (row: { ticket: string | null }) => ticket === undefined || row.ticket === ticket
  if (a?.what === 'claim') {
    const row = filedClaims(db, clientId).find((r) => r.record === (a.cancels ? a.of : record))
    if (a.cancels) return row?.state === 'cancelled' ? () => db.update('payLevyClaims', row.id, { state: 'cancelling', cancelledAt: null, cancelTicket: null }) : null
    return row && row.state !== 'cancelled' && ours(row) ? () => db.remove('payLevyClaims', row.id) : null
  }
  if (a?.what === 'statement') {
    const row = db.one<{ id: number; ticket: string | null }>('SELECT id, ticket FROM payStatements WHERE clientId = ? AND insurer = ? AND month = ? AND submittedAt IS NOT NULL', [clientId, a.key!, a.month!])
    return row && ours(row) ? () => reopenStatement(db, clientId, row.id) : null
  }
  if (a?.what === 'shortTime') {
    const kept = keptOf('shortTime', content)
    const own = kept && caseOf(db, clientId, a, kept.department)
    const row = own && db.one<{ ticket: string | null }>("SELECT ticket FROM payShortTimeClaims WHERE caseId = ? AND month = ? AND state = 'submitted' AND amount = ? AND list = ?", [own.id, a.month!, kept.amount, kept.list])
    return row && ours(row) ? () => takeBackClaim(db, own.id, a.month!, kept) : null
  }
  if (a?.what === 'payData') return reopenRefusal(db, clientId, a.key!)
  if (!a || !isRegister(a.what)) return null
  const table = registers[a.what]
  const row = rowOf(db, clientId, employeeId, { ...a, what: a.what })
  if (!row || !ours(row)) return null
  if (row.state === 'submitted') return () => db.update(table, row.id, { state: 'open', submittedAt: null, submittedBy: null, ticket: null, ...(a.what === 'request' ? { sheet: null } : {}) })
  if (row.state !== 'replaced') return null
  // It has changed since. The new notice waits already; a cancellation would withdraw something nobody has.
  const cancellation = db.one<{ id: number; key: string }>(`SELECT id, key FROM ${table} WHERE cancels = ? AND state = 'open'`, [row.id])
  const gone = cancellation && db.value("SELECT 1 FROM svSent r JOIN svSendings s ON s.id = r.sendingId WHERE r.clientId = ? AND r.employeeId = ? AND json_extract(r.about, '$.key') = ? AND s.state <> 'refused'", [clientId, employeeId, cancellation.key])
  return cancellation && !gone ? () => [cancellation.id, row.id].forEach((id) => db.remove(table, id)) : null
}
/** The office could not read the file or refused it as a whole: nothing of it was handed in. */
export function reopenRecords(db: Db, clientId: number, sendingId: number, ticket: string | null): void {
  for (const copy of copiesOf(db, sendingId)) wayBack(db, clientId, copy, ticket)?.()
}

/** Refused, or asked for once more: the record may go out again, under a new id. */
export function freeRecord(db: Db, clientId: number, record: string): boolean {
  const freed = db.run("UPDATE svSent SET freedAt = ? WHERE clientId = ? AND record = ? AND freedAt IS NULL AND sendingId IN (SELECT id FROM svSendings WHERE state <> 'refused')", [new Date().toISOString(), clientId, record]).changes > 0
  // A refund claim has no gaps to fill first: it, or its cancellation, waits again at once.
  if (freed) {
    db.run("DELETE FROM payLevyClaims WHERE clientId = ? AND record = ? AND state = 'submitted'", [clientId, record])
    db.run("UPDATE payLevyClaims SET state = 'cancelling', cancelledAt = NULL, cancelTicket = NULL WHERE clientId = $clientId AND state = 'cancelled' AND record IN (SELECT json_extract(about, '$.of') FROM svSent WHERE clientId = $clientId AND record = $record AND json_extract(about, '$.what') = 'claim')", { clientId, record })
  }
  return freed
}
