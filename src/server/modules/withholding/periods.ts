import { addDays, formatDate, formatMonth, today } from '../../../core/dates.ts'
import { type Cents, sum } from '../../../core/money.ts'
import type { State } from '../../../core/tax/est.ts'
import { buildingDue } from '../../../core/tax/deductions/construction.ts'
import { foreignDue, orderDue } from '../../../core/tax/deductions/foreign.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { placeOf } from '../practice/place.ts'
import { finishDeadline, setDeadline } from '../practice/service.ts'
import { type CertificateRow, getOrder, getParty, type Line, linesOf, nameOf } from './store.ts'

export interface ReturnRow {
  id: number
  key: string
  version: number
  filedAt: string
  ticket: string | null
  /** Tax transferred to the office. */
  paidOn: string | null
  reopened: number
  tax: Cents
  soli: Cents
  lines: string
}
export interface Period {
  key: string
  kind: 'foreign' | 'builder' | 'order'
  partyId: number | null
  title: string
  due: string
  lines: Line[]
  base: Cents
  tax: Cents
  soli: Cents
  /** Last one handed in. */
  filed: Omit<ReturnRow, 'lines'> | null
  state: 'open' | 'filed' | 'reopened'
}

const latest = (db: Db, clientId: number): Map<string, ReturnRow> => new Map(db.all<ReturnRow>('SELECT * FROM withholdingReturns WHERE clientId = ? ORDER BY version', [clientId]).map((r) => [r.key, r]))

function describe(db: Db, owner: Client, key: string): Pick<Period, 'kind' | 'partyId' | 'title' | 'due'> {
  const foreign = /^ausland-(\d{4})-Q([1-4])$/.exec(key)
  if (foreign) return { kind: 'foreign', partyId: null, title: `${foreign[2]}. Quartal ${foreign[1]}`, due: foreignDue(`${foreign[1]}-Q${foreign[2]}`) }
  const ordered = /^anordnung-(\d+)-(\d{4}-(?:Q[1-4]|0[1-9]|1[0-2]))$/.exec(key)
  if (ordered) {
    const order = getOrder(db, owner.id, Number(ordered[1]))
    const party = getParty(db, owner.id, order.partyId)
    const time = ordered[2]!.includes('Q') ? `${ordered[2]![6]}. Quartal ${ordered[2]!.slice(0, 4)}` : formatMonth(ordered[2]!)
    return { kind: 'order', partyId: party.id, title: `${time}, ${nameOf(party)}`, due: orderDue(ordered[2]!, order.state as State) }
  }
  const building = /^bau-(\d+)-(\d{4}-(?:0[1-9]|1[0-2]))$/.exec(key)
  if (!building) throw new AppError('Diese Anmeldung gibt es nicht.', undefined, 404)
  const party = getParty(db, owner.id, Number(building[1]))
  return { kind: 'builder', partyId: party.id, title: `${formatMonth(building[2]!)}, ${nameOf(party)}`, due: buildingDue(building[2]!, (party.state as State | null) ?? placeOf(db, owner.id)) }
}

/** Returns that are due or handed in, newest first. */
export function periodsOf(db: Db, owner: Client, lines = linesOf(db, owner.id)): Period[] {
  const filed = latest(db, owner.id)
  const byKey = Map.groupBy(lines.filter((l) => l.key), (l) => l.key!)
  return [...new Set([...byKey.keys(), ...filed.keys()])].map((key): Period => {
    const list = byKey.get(key) ?? []
    const last = filed.get(key)
    const { lines: _, ...row } = last ?? { lines: '' }
    return {
      key, ...describe(db, owner, key), lines: list, base: sum(list.map((l) => l.base)), tax: sum(list.map((l) => l.tax)), soli: sum(list.map((l) => l.soli)),
      filed: last ? (row as Period['filed']) : null, state: !last ? 'open' : last.reopened ? 'reopened' : 'filed',
    }
  }).sort((a, b) => b.due.localeCompare(a.due) || a.title.localeCompare(b.title))
}
export function periodOf(db: Db, owner: Client, key: string): Period {
  const period = periodsOf(db, owner).find((p) => p.key === key)
  if (!period) throw new AppError('Für diesen Zeitraum ist nichts anzumelden.', undefined, 404)
  return period
}

/** What the office was told, in a form that shows every change. */
const digest = (lines: Line[]) => JSON.stringify(lines.map((l) => [l.id, l.partyId, l.paidOn, l.base, l.tax, l.soli]))

const refOf = (clientId: number, key: string, version: number, emptied: number) => `withholding:${clientId}:${key}${version > 1 ? `:v${version}` : ''}${emptied ? `:${emptied}` : ''}`

/** After every change: what was handed in must still be right, and the deadline book follows. */
export function settle(db: Db, owner: Client, userId: number | null): void {
  const rows = latest(db, owner.id)
  const periods = periodsOf(db, owner)
  for (const p of periods) {
    if (p.state === 'filed' && digest(p.lines) !== rows.get(p.key)!.lines) throw new AppError(`Dadurch ändert sich die Anmeldung für ${p.title}, die schon eingetragen ist. Bitte öffnen Sie diese zuerst zur Berichtigung.`)
  }
  const emptied = new Map(db.all<{ key: string; count: number }>('SELECT key, count FROM withholdingEmptied WHERE clientId = ?', [owner.id]).map((r) => [r.key, r.count]))
  const wanted = new Set<string>()
  for (const p of periods) {
    if (p.state === 'filed' || !p.lines.length || (p.state === 'reopened' && p.due < today())) continue
    const ref = refOf(owner.id, p.key, (p.filed?.version ?? 0) + 1, emptied.get(p.key) ?? 0)
    wanted.add(ref)
    setDeadline(db, { clientId: owner.id, kind: 'payment', title: `${{ foreign: 'Steuerabzug § 50a EStG', order: 'Angeordneten Steuerabzug § 50a Abs. 7 EStG', builder: 'Bauabzugsteuer' }[p.kind]} anmelden und zahlen, ${p.title}`, due: p.due, ref })
  }
  const prefix = `withholding:${owner.id}:`
  for (const { ref } of db.all<{ ref: string }>("SELECT ref FROM deadlines WHERE status = 'open' AND ref LIKE ? AND ref NOT LIKE ?", [`${prefix}%`, `${prefix}bescheinigung-%`])) {
    if (wanted.has(ref)) continue
    finishDeadline(db, ref, userId)
    const key = ref.slice(prefix.length).split(':')[0]!
    // A finished deadline does not open again, so the next payment of this period needs a new one.
    if (!rows.has(key)) db.run('INSERT INTO withholdingEmptied (clientId, key, count) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET count = count + 1', [owner.id, key])
  }
  certificateReminders(db, owner, userId)
}

/** Days before the end; the BZSt has three months to decide (§ 50c Abs. 2 Satz 6 EStG). */
const lead = { foreign: 100, builder: 30 }
function certificateReminders(db: Db, owner: Client, userId: number | null): void {
  const prefix = `withholding:${owner.id}:bescheinigung-`
  const rows = db.all<CertificateRow & { kind: 'foreign' | 'builder' }>('SELECT c.*, p.kind FROM withholdingCertificates c JOIN withholdingParties p ON p.id = c.partyId WHERE c.clientId = ?', [owner.id])
  const wanted = new Set<string>()
  for (const c of rows) {
    if (c.onlyFor || c.revokedOn || c.validTo < today() || rows.some((o) => o.partyId === c.partyId && !o.onlyFor && !o.revokedOn && o.validTo > c.validTo)) continue
    const ref = `${prefix}${c.id}-${c.validTo}`
    wanted.add(ref)
    setDeadline(db, { clientId: owner.id, kind: 'other', title: `Neue Freistellungsbescheinigung anfordern, ${nameOf(getParty(db, owner.id, c.partyId))}, gültig bis ${formatDate(c.validTo)}`, due: addDays(c.validTo, -lead[c.kind]), ref })
  }
  for (const { ref } of db.all<{ ref: string }>("SELECT ref FROM deadlines WHERE status = 'open' AND ref LIKE ?", [`${prefix}%`])) if (!wanted.has(ref)) finishDeadline(db, ref, userId)
}

export function fileReturn(db: Db, owner: Client, i: { key: string; date: string; ticket: string | null; paidOn: string | null }, userId: number | null): void {
  const period = periodOf(db, owner, i.key)
  if (period.state === 'filed') throw new AppError('Diese Anmeldung ist schon eingetragen.')
  if (i.date > today()) throw new AppError('Das Datum liegt in der Zukunft.', 'date')
  const first = period.lines.map((l) => l.paidOn).sort()[0]
  if (first && i.date < first) throw new AppError('Die Anmeldung liegt vor der ersten Zahlung.', 'date')
  db.insert('withholdingReturns', { clientId: owner.id, key: i.key, version: (period.filed?.version ?? 0) + 1, filedAt: i.date, ticket: i.ticket, paidOn: i.paidOn, tax: period.tax, soli: period.soli, lines: digest(period.lines), createdAt: new Date().toISOString(), createdBy: userId })
  settle(db, owner, userId)
}

export function reopenReturn(db: Db, owner: Client, key: string): void {
  const { filed, state } = periodOf(db, owner, key)
  if (!filed || state !== 'filed') throw new AppError('Diese Anmeldung ist nicht eingetragen.')
  db.update('withholdingReturns', filed.id, { reopened: 1 })
  settle(db, owner, null)
}
