import { z } from 'zod'
import { addDays, addMonths, diffDays, formatDate, today, year } from '../../../../core/dates.ts'
import { type CostKey, costKeys, costKind, costKinds } from '../../../../core/industry/estate/costs.ts'
import { type Due, dueOf, statementDeadline } from '../../../../core/industry/estate/lease.ts'
import { type CostLine, occupancies, type Occupancy, settle, type StatementResult } from '../../../../core/industry/estate/statement.ts'
import { reserve } from '../../../../core/industry/estate/weg.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { json } from '../../../db.ts'
import { AppError, type Client, client, zCents, zDate, zId } from '../../../module.ts'
import { saveDocument } from '../../files/service.ts'
import { deleteEntry, getEntry, post, reverseEntry } from '../../ledger/service.ts'
import { items } from '../../opos/service.ts'
import { requirePack } from '../store.ts'
import { costAccount, type EstateAccount, estateAccount } from './accounts.ts'
import { duesOf } from './dues.ts'
import { statementLetter } from './letters.ts'
import { type EstateObject, getObject, type Lease, leasesOf, metersOf, pack, unitsOf } from './objects.ts'

export interface StatementData {
  lines: CostLine[]
  /** From the bill of the supplier, § 3 CO2KostAufG. */
  co2: { kg: number; cost: number } | null
  /** Advances typed by hand per lease; otherwise they come from the books. */
  advances: Record<string, number>
  /** Owners' association: the reserve and the other assets at the end of the year. */
  reserve: { opening: number; interest: number; spent: number }
  assets: { text: string; amount: number }[]
}
export interface Party {
  leaseId: number | null
  partnerId: number | null
  account: string | null
  partner: string | null
  unitId: number
  unit: string
  from: string
  to: string
  shares: number[]
  total: number
  services: number
  craftsmen: number
  /** Advances that count: paid ones for tenants, resolved ones for owners. */
  advances: number
  /** Claims for advances in the books. */
  claimed: number
  balance: number
  /** Suggestion for the next advances per month. */
  next: number
}
export interface Computed {
  settled: StatementResult
  parties: Party[]
  deadline: string
  reserve: { opening: number; due: number; paid: number; interest: number; spent: number; closing: number; missing: number } | null
}
interface Row { id: number; objectId: number; from: string; to: string; data: string; sentOn: string | null; result: string | null; entryIds: string }
const find = (db: Db, clientId: number, objectId: number, from: string) => db.one<Row>('SELECT * FROM estateStatements WHERE clientId = ? AND objectId = ? AND "from" = ?', [clientId, objectId, from])
export function getStatement(db: Db, clientId: number, id: number): Row {
  const row = db.one<Row>('SELECT * FROM estateStatements WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Abrechnung gibt es nicht.', undefined, 404)
  return row
}

/** What was booked on the object in the period, per kind of cost. */
function costsInBooks(db: Db, c: Client, o: EstateObject, from: string, to: string): { kind: number | null; text: string; amount: number }[] {
  const booked = new Map(db.all<{ account: string; amount: number }>("SELECT account, SUM(debit - credit) AS amount FROM postings WHERE clientId = ? AND cost1 = ? AND date BETWEEN ? AND ? AND phase <> 'open' AND book IN ('all', 'hgb') GROUP BY account", [c.id, o.cost1, from, to]).map((r) => [r.account, r.amount]))
  const own: [EstateAccount, string][] = [['administration', 'Verwaltung'], ['repairs', 'Instandhaltung'], ['bankFees', 'Kontoführung'], ['other', 'Übrige Kosten']]
  return [
    ...costKinds.map((k) => ({ kind: k.nr, text: k.name, amount: booked.get(costAccount(c, k.nr)) ?? 0 })),
    // § 1 Abs. 2 BetrKV: tenants do not pay these, owners do.
    ...(o.kind === 'weg' ? own.map(([key, text]) => ({ kind: null, text, amount: booked.get(estateAccount(c, key)) ?? 0 })) : []),
  ].filter((r) => r.amount !== 0)
}
const usualKey = (o: EstateObject, kind: number | null): CostKey => (o.kind === 'weg' ? 'mea' : (costKind(kind)?.key ?? 'area'))

/** First draft: amounts from the books, texts and keys from the last statement of the object. */
function proposal(db: Db, c: Client, o: EstateObject, from: string, to: string): StatementData {
  const last = db.one<Row>('SELECT * FROM estateStatements WHERE clientId = ? AND objectId = ? AND "from" < ? ORDER BY "from" DESC LIMIT 1', [c.id, o.id, from])
  const before = last ? json<StatementData | null>(last.data, null) : null
  const booked = o.books ? costsInBooks(db, c, o, from, to) : []
  const used = new Set<number>()
  const lines = (before?.lines ?? []).map((l) => {
    const n = booked.findIndex((b, k) => !used.has(k) && b.kind === l.kind && (l.kind !== null || b.text === l.text))
    if (n >= 0) used.add(n)
    return { ...l, amount: booked[n]?.amount ?? 0, services: 0, craftsmen: 0 }
  })
  booked.forEach((b, k) => used.has(k) || lines.push({ id: `n${k}`, ...b, key: usualKey(o, b.kind), unitId: null, services: 0, craftsmen: 0 }))
  const closing = last?.result ? json<Computed | null>(last.result, null)?.reserve?.closing : undefined
  return { lines, co2: null, advances: {}, reserve: { opening: closing ?? 0, interest: 0, spent: 0 }, assets: [] }
}

/** Claims of a lease in the period and what of them was paid. */
function advancesOf(db: Db, c: Client, o: EstateObject, leases: Lease[], from: string, to: string, parts: (keyof Due)[]): Map<number, { claimed: number; paid: number }> {
  const result = new Map<number, { claimed: number; paid: number }>()
  const add = (id: number, claimed: number, open: number) => {
    const r = result.get(id) ?? { claimed: 0, paid: 0 }
    result.set(id, { claimed: r.claimed + claimed, paid: r.paid + claimed - open })
  }
  const dues = new Map(duesOf(db, c.id, from.slice(0, 7), to.slice(0, 7)).map((d) => [`${d.leaseId} ${d.month}`, d]))
  const open = new Map(o.books ? items(db, c.id, { kind: 'customer' }).map((i) => [i.entryId, i.open]) : [])
  for (const l of leases) {
    for (let month = from.slice(0, 7); month <= to.slice(0, 7); month = addMonths(`${month}-01`, 1).slice(0, 7)) {
      const booked = dues.get(`${l.id} ${month}`)
      const due = booked ?? (o.books ? null : dueOf(l, l.terms, month))
      if (!due) continue
      const ids = json<Partial<Record<keyof Due, number>>>(booked?.entryIds ?? '{}', {})
      for (const p of parts) add(l.id, due[p], ids[p] ? (open.get(ids[p]!) ?? 0) : 0)
    }
  }
  return result
}

/** One stay per unit for an association: whoever owns the unit at the end owes the result of the whole year. */
function ownerStays(units: { id: number }[], leases: Lease[], from: string, to: string): Occupancy[] {
  return units.map((u) => {
    const owner = leases.filter((l) => l.unitId === u.id && l.start <= to).at(-1)
    return { unitId: u.id, leaseId: owner?.id ?? null, from, to, persons: owner?.persons ?? 1 }
  })
}

export function compute(db: Db, c: Client, o: EstateObject, data: StatementData, from: string, to: string): Computed {
  const units = unitsOf(db, c.id, o.id)
  const leases = leasesOf(db, c.id, o.id)
  const weg = o.kind === 'weg'
  const settled = settle({
    from, to, units, occupancies: weg ? ownerStays(units, leases, from, to) : occupancies(units, leases, from, to), lines: data.lines, meters: metersOf(db, c.id, o.id), heatShare: o.heatShare, basis: o.basis,
    co2: data.co2 && !weg ? { ...data.co2, shop: Boolean(o.shop), limits: o.limits } : null,
  })
  const advances = advancesOf(db, c, o, leases, from, to, ['costs', 'heating'])
  const parties = settled.occupancies.map((s, k): Party => {
    const lease = leases.find((l) => l.id === s.leaseId)
    const list = weg ? leases.filter((l) => l.unitId === s.unitId).map((l) => advances.get(l.id)) : [advances.get(s.leaseId ?? 0)]
    const claimed = sum(list.map((a) => a?.claimed ?? 0))
    // Owners: the advances as resolved. Tenants: the money that came in.
    const counted = lease ? (data.advances[lease.id] ?? (weg ? claimed : sum(list.map((a) => a?.paid ?? 0)))) : 0
    const { total, services, craftsmen } = settled.sums[k]!
    const days = diffDays(s.from, s.to) + 1
    return {
      leaseId: s.leaseId, partnerId: lease?.partnerId ?? null, account: lease?.account ?? null, partner: lease?.partner ?? null, unitId: s.unitId, unit: units.find((u) => u.id === s.unitId)!.nr, from: s.from, to: s.to,
      shares: settled.lines.map((l) => l.shares[k]!), total, services, craftsmen, advances: counted, claimed, balance: lease ? total - counted : 0, next: Math.ceil((total * 365) / days / 12 / 100) * 100,
    }
  })
  const saved = [...advancesOf(db, c, o, leases, from, to, ['reserve']).values()]
  const kept = { ...data.reserve, due: sum(saved.map((a) => a.claimed)), paid: sum(saved.map((a) => a.paid)) }
  return { settled, parties, deadline: statementDeadline(to), reserve: weg ? { ...kept, ...reserve(kept) } : null }
}

export function loadStatement(db: Db, c: Client, objectId: number, from: string, to: string) {
  const object = getObject(db, c.id, objectId)
  const row = find(db, c.id, objectId, from)
  const data = row ? json<StatementData>(row.data, proposal(db, c, object, from, to)) : proposal(db, c, object, from, to)
  const computed = row?.sentOn ? json<Computed | null>(row.result, null) : null
  const areas = Object.fromEntries(unitsOf(db, c.id, object.id).map((u) => [u.id, u.area])) as Record<number, number>
  return { id: row?.id ?? null, object, areas, from, to: row?.to ?? to, sentOn: row?.sentOn ?? null, data, ...(computed ?? compute(db, c, object, data, from, row?.to ?? to)) }
}
export type LoadedStatement = ReturnType<typeof loadStatement>

const zLine = z.object({
  id: z.string().max(20), kind: z.number().int().min(1).max(17).nullable(), text: z.string().trim().min(1).max(80), amount: zCents.min(0), key: z.enum(Object.keys(costKeys) as [CostKey]), unitId: zId.nullable(), services: zCents.min(0), craftsmen: zCents.min(0),
})
const zData = z.object({
  lines: z.array(zLine).max(60), co2: z.object({ kg: z.number().min(0), cost: zCents.min(0) }).nullable(), advances: z.record(z.string(), zCents.min(0)),
  reserve: z.object({ opening: zCents, interest: zCents, spent: zCents.min(0) }), assets: z.array(z.object({ text: z.string().trim().min(1).max(80), amount: zCents })).max(20),
})

export function saveStatement(db: Db, c: Client, i: { objectId: number; from: string; to: string; data: StatementData }): number {
  const o = getObject(db, c.id, i.objectId)
  if (i.to < i.from || diffDays(i.from, i.to) > 366) throw new AppError('Eine Abrechnung umfasst höchstens zwölf Monate (§ 556 Abs. 3 Satz 1 BGB).', 'to')
  const row = find(db, c.id, o.id, i.from)
  if (row?.sentOn) throw new AppError('Diese Abrechnung ist schon verschickt. Bitte zuerst wieder öffnen.')
  for (const l of i.data.lines) {
    if (l.key === 'direct' && !l.unitId) throw new AppError(`Zu „${l.text}“ fehlt die Einheit.`)
    if (l.services + l.craftsmen > l.amount) throw new AppError(`Bei „${l.text}“ sind die Lohnkosten höher als der Betrag.`)
    if (o.kind === 'house' && l.kind === null) throw new AppError(`„${l.text}“ ist keine Betriebskostenart nach § 2 BetrKV.`)
  }
  const values = { to: i.to, data: JSON.stringify(i.data), updatedAt: new Date().toISOString() }
  if (row) db.update('estateStatements', row.id, values)
  return row?.id ?? db.insert('estateStatements', { clientId: c.id, objectId: o.id, from: i.from, ...values })
}

export const statementApi = {
  estateStatements: client('rewe:read', { objectId: zId }, (c, i) => {
    getObject(c.db, c.clientId, i.objectId)
    return c.db.all<{ id: number; from: string; to: string; sentOn: string | null }>('SELECT id, "from", "to", sentOn FROM estateStatements WHERE clientId = ? AND objectId = ? ORDER BY "from" DESC', [c.clientId, i.objectId]).map((r) => ({ ...r, deadline: statementDeadline(r.to) }))
  }),
  estateStatement: client('rewe:read', { objectId: zId, from: zDate, to: zDate }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    return loadStatement(c.db, c.client, i.objectId, i.from, i.to)
  }),
  estateSaveStatement: client('rewe:write', { objectId: zId, from: zDate, to: zDate, data: zData }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const id = saveStatement(c.db, c.client, i)
    c.audit('save', 'estateStatement', id, { objectId: i.objectId, from: i.from, to: i.to })
    return { id }
  }),
  /** Files a letter per tenant or owner, books the balances and closes the statement. */
  estateSendStatement: client('rewe:write', { id: zId, date: zDate, termDays: z.number().int().min(0).max(90) }, async (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const row = getStatement(c.db, c.clientId, i.id)
    if (row.sentOn) throw new AppError('Diese Abrechnung ist schon verschickt.')
    if (i.date <= row.to) throw new AppError('Abrechnen geht erst nach dem Ende des Zeitraums.', 'date')
    const s = loadStatement(c.db, c.client, row.objectId, row.from, row.to)
    if (!s.data.lines.length) throw new AppError('Die Abrechnung hat noch keine Kosten.')
    const late = s.object.kind === 'house' && i.date > s.deadline
    const people = s.parties.filter((p) => p.leaseId !== null)
    const letters = await Promise.all(people.map(async (p) => ({ p, bytes: await statementLetter(c.db, c.client, s, p, { date: i.date, termDays: i.termDays, late }) })))
    return c.db.tx(() => {
      const weg = s.object.kind === 'weg'
      // The books already hold the claims for advances, paid or not. The rest up to the share of the costs is missing there.
      const entries = s.object.books ? people.map((p) => ({ p, amount: late && p.balance > 0 ? 0 : p.total - (s.data.advances[p.leaseId!] ?? p.claimed) })).filter((x) => x.amount !== 0) : []
      const ids = post(c.db, c.clientId, entries.map(({ p, amount }) => ({
        date: i.date, account: p.account!, contra: estateAccount(c.client, weg ? 'ownerCosts' : 'settlement'), side: amount > 0 ? 'S' : 'H', amount: Math.abs(amount), doc1: `${weg ? 'JA' : 'NK'}${year(row.to)}-${p.unit}`.replace(/\s/g, ''),
        dueDate: addDays(i.date, i.termDays), cost1: s.object.cost1, text: `${weg ? 'Jahresabrechnung' : 'Betriebskosten'} ${year(row.to)} ${p.unit}`,
      })), { userId: c.user.id, origin: 'invoices', batchName: `${weg ? 'Jahresabrechnung' : 'Betriebskosten'} ${year(row.to)}` })
      for (const { p, bytes } of letters) saveDocument(c.db, { clientId: c.clientId, name: `${weg ? 'Jahresabrechnung' : 'Betriebskosten'}_${year(row.to)}_${p.unit}.pdf`.replace(/\s/g, '_'), mime: 'application/pdf', bytes, kind: 'letter', title: `${weg ? 'Jahresabrechnung' : 'Betriebskosten'} ${year(row.to)} ${p.partner}`, date: i.date, partnerId: p.partnerId, amount: p.balance, userId: c.user.id })
      const { settled, parties, deadline, reserve: kept } = s
      c.db.update('estateStatements', row.id, { sentOn: i.date, result: JSON.stringify({ settled, parties, deadline, reserve: kept }), entryIds: JSON.stringify(ids) })
      c.audit('send', 'estateStatement', row.id, { date: i.date, letters: letters.length, entries: ids.length })
      return { letters: letters.length, entries: ids.length, late }
    })
  }),
  estateReopenStatement: client('rewe:write', { id: zId }, (c, i) => {
    const row = getStatement(c.db, c.clientId, i.id)
    if (!row.sentOn) throw new AppError('Diese Abrechnung ist noch offen.')
    c.db.tx(() => {
      for (const id of json<number[]>(row.entryIds, [])) {
        if (!c.db.value('SELECT id FROM entries WHERE id = ? AND clientId = ?', [id, c.clientId]) || c.db.value('SELECT id FROM entries WHERE reversalOf = ?', [id])) continue
        getEntry(c.db, c.clientId, id).journalNo === null ? deleteEntry(c.db, c.clientId, id, c.user.id) : reverseEntry(c.db, c.clientId, id, { userId: c.user.id })
      }
      c.db.update('estateStatements', row.id, { sentOn: null, result: null, entryIds: '[]' })
      c.audit('reopen', 'estateStatement', row.id, { sentOn: row.sentOn })
    })
  }),
}
/** Statements nobody has sent yet, with the day they have to arrive. */
export function pendingStatements(db: Db, clientId: number, o: EstateObject, day = today()): { from: string; to: string; deadline: string }[] {
  const y = year(day) - 1
  const first = db.value<string>('SELECT MIN(l.start) FROM estateLeases l JOIN estateUnits u ON u.id = l.unitId WHERE u.objectId = ?', [o.id])
  if (!first || first > `${y}-12-31` || (o.since ?? '') > `${y}-12-31`) return []
  const sent = db.value('SELECT id FROM estateStatements WHERE clientId = ? AND objectId = ? AND "to" >= ? AND sentOn IS NOT NULL', [clientId, o.id, `${y}-01-01`])
  return sent ? [] : [{ from: `${y}-01-01`, to: `${y}-12-31`, deadline: statementDeadline(`${y}-12-31`) }]
}
export const periodText = (from: string, to: string): string => `${formatDate(from)} bis ${formatDate(to)}`
