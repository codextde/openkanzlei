import { z } from 'zod'
import { addDays, endOfMonth, formatDate, formatMonth, today } from '../../../../core/dates.ts'
import { arrearsState, type Due, dueKeys, dueOf, type DuePart, dueTotal, termsAt } from '../../../../core/industry/estate/lease.ts'
import type { EntryInput } from '../../../../core/ledger/types.ts'
import { sum } from '../../../../core/money.ts'
import type { Db } from '../../../db.ts'
import { json } from '../../../db.ts'
import { AppError, type Client, client, zId, zMonth } from '../../../module.ts'
import { mandateProblem, mandates } from '../../bank/payments.ts'
import { insertPayment } from '../../bank/service.ts'
import { getPartner } from '../../invoicing/docs.ts'
import { deleteEntry, getEntry, post, reverseEntry } from '../../ledger/service.ts'
import { items, type Item } from '../../opos/service.ts'
import { requirePack } from '../store.ts'
import { type EstateAccount, estateAccount } from './accounts.ts'
import { type EstateObject, type Lease, leasesOf, objects, pack, type Unit, unitsOf } from './objects.ts'

export interface DueRow extends Due {
  id: number
  leaseId: number
  month: string
  doc1: string
  /** Entry of each part. */
  entryIds: string
}
export const duesOf = (db: Db, clientId: number, from: string, to: string): DueRow[] => db.all('SELECT * FROM estateDues WHERE clientId = ? AND month BETWEEN ? AND ? ORDER BY month, id', [clientId, from, to])
const target = (o: EstateObject, part: DuePart): EstateAccount => (o.kind === 'house' ? (part === 'reserve' ? 'costs' : part) : part === 'reserve' ? 'ownerReserve' : 'ownerCosts')
const partText: Record<DuePart, string> = { rent: 'Miete', costs: 'Betriebskosten', heating: 'Heizkosten', parking: 'Stellplatz', reserve: 'Rücklage' }

export interface RollRow {
  objectId: number
  object: string
  kind: EstateObject['kind']
  unitId: number
  unit: string
  area: number
  leaseId: number | null
  partner: string | null
  account: string | null
  due: Due | null
  total: number
  /** Null: not booked yet. */
  open: number | null
  collect: boolean
}
/** Every unit with who pays what in a month. */
export function rentRoll(db: Db, c: Client, month: string): RollRow[] {
  const booked = new Map(duesOf(db, c.id, month, month).map((d) => [d.leaseId, d]))
  const open = new Map(items(db, c.id, { kind: 'customer' }).map((i) => [i.entryId, i.open]))
  const [first, last] = [`${month}-01`, endOfMonth(`${month}-01`)]
  return objects(db, c.id).flatMap((o) => {
    const leases = leasesOf(db, c.id, o.id)
    return unitsOf(db, c.id, o.id).flatMap((u): RollRow[] => {
      const base = { objectId: o.id, object: o.name, kind: o.kind, unitId: u.id, unit: u.nr, area: u.area }
      const here = leases.filter((l) => l.unitId === u.id && l.start <= last && (l.end === null || l.end >= first))
      if (!here.length) return [{ ...base, leaseId: null, partner: null, account: null, due: null, total: 0, open: null, collect: false }]
      return here.map((l) => {
        const done = booked.get(l.id)
        const due = done ?? dueOf(l, l.terms, month)
        return { ...base, leaseId: l.id, partner: l.partner, account: l.account, due, total: due ? dueTotal(due) : 0, open: done ? (o.books ? sum(Object.values(json<Record<string, number>>(done.entryIds, {})).map((id) => open.get(id) ?? 0)) : 0) : null, collect: Boolean(l.collect) }
      })
    })
  })
}

const docOf = (o: EstateObject, u: Unit, month: string) => `M${month.slice(2, 4)}${month.slice(5)}-${`${o.cost1}${u.nr}`.replace(/[^\p{L}\p{N}]/gu, '')}`.slice(0, 36)

/** Books the claims of a month: one entry per part, all with one number, so that one payment settles them. */
export function postDues(db: Db, c: Client, month: string, userId: number | null, objectId?: number): number {
  const known = new Set(duesOf(db, c.id, month, month).map((d) => d.leaseId))
  let count = 0
  db.tx(() => {
    for (const o of objects(db, c.id).filter((o) => objectId === undefined || o.id === objectId)) {
      const units = new Map(unitsOf(db, c.id, o.id).map((u) => [u.id, u]))
      for (const l of leasesOf(db, c.id, o.id)) {
        const due = known.has(l.id) ? null : dueOf(l, l.terms, month)
        if (!due || dueTotal(due) === 0) continue
        const u = units.get(l.unitId)!
        const doc1 = docOf(o, u, month)
        const parts = dueKeys.filter((k) => due[k] > 0)
        const day = `${month}-01` < l.start ? l.start : `${month}-01`
        const dueDate = `${month}-${String(l.dueDay).padStart(2, '0')}`
        const entries = parts.map((k): EntryInput => ({ date: day, account: l.account, contra: estateAccount(c, target(o, k)), side: 'S', amount: due[k], doc1, dueDate: dueDate < day ? day : dueDate, cost1: o.cost1, text: `${partText[k]} ${formatMonth(month)} ${u.nr}`.slice(0, 60) }))
        const ids = o.books ? post(db, c.id, entries, { userId, origin: 'invoices', batchName: `Mieten ${formatMonth(month)}` }) : []
        db.insert('estateDues', { clientId: c.id, leaseId: l.id, month, ...Object.fromEntries(dueKeys.map((k) => [k, due[k]])), doc1, entryIds: JSON.stringify(Object.fromEntries(ids.map((id, n) => [parts[n]!, id]))) })
        count++
      }
    }
  })
  return count
}

export interface Arrear { leaseId: number; objectId: number; partnerId: number; partner: string; account: string; unit: string; open: number; since: string; rent: number; state: 'open' | 'notice' }
/** What tenants and owners owe beyond the due day. */
export function arrears(db: Db, c: Client, day = today()): Arrear[] {
  const late = Map.groupBy(items(db, c.id, { kind: 'customer', asOf: day }).filter((i: Item) => i.dueDate < day || i.open < 0), (i) => i.account)
  return objects(db, c.id).filter((o) => o.books).flatMap((o) => {
    const units = new Map(unitsOf(db, c.id, o.id).map((u) => [u.id, u.nr]))
    // The newest lease stands for a person who rented twice.
    const leases = [...new Map(leasesOf(db, c.id, o.id).map((l) => [l.account, l])).values()]
    return leases.flatMap((l): Arrear[] => {
      const list = late.get(l.account) ?? []
      const open = sum(list.map((i) => i.open))
      const terms = termsAt(l.terms, (l.end !== null && l.end < day ? l.end : day).slice(0, 7))
      const rent = terms ? dueTotal(terms) : 0
      const state = arrearsState(open, rent)
      return state === 'none' ? [] : [{ leaseId: l.id, objectId: o.id, partnerId: l.partnerId, partner: l.partner, account: l.account, unit: units.get(l.unitId)!, open, since: list.filter((i) => i.open > 0).map((i) => i.dueDate).sort()[0]!, rent, state }]
    })
  })
}

export function collectable(db: Db, c: Client, month: string) {
  const open = new Map(items(db, c.id, { kind: 'customer' }).map((i) => [i.entryId, i]))
  const signed = new Map(mandates(db, c.id).map((m) => [m.partnerId, m]))
  const leases = new Map(objects(db, c.id).filter((o) => o.books).flatMap((o) => leasesOf(db, c.id, o.id).map((l) => [l.id, { l, o }] as [number, { l: Lease; o: EstateObject }])))
  return duesOf(db, c.id, month, month).flatMap((d) => {
    const found = leases.get(d.leaseId)
    if (!found?.l.collect || db.value('SELECT id FROM bankPayments WHERE clientId = ? AND ref = ?', [c.id, `estate:due:${d.id}`])) return []
    const list = Object.values(json<Record<string, number>>(d.entryIds, {})).flatMap((id) => open.get(id) ?? []).filter((i) => i.open > 0)
    const amount = sum(list.map((i) => i.open))
    if (!amount) return []
    const partner = getPartner(db, c.id, found.l.partnerId)
    return [{ due: d, ...found, partner, items: list, amount, problem: partner.iban ? mandateProblem(signed.get(partner.id), today()) : 'Die IBAN fehlt.' }]
  })
}

export const dueApi = {
  estateRentRoll: client('rewe:read', { month: zMonth }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const rows = rentRoll(c.db, c.client, i.month)
    const waiting = collectable(c.db, c.client, i.month)
    return {
      rows, missing: rows.filter((r) => r.leaseId !== null && r.open === null && r.total > 0).length, total: sum(rows.map((r) => r.total)), vacant: rows.filter((r) => r.leaseId === null).length,
      collect: { count: waiting.filter((w) => !w.problem).length, amount: sum(waiting.filter((w) => !w.problem).map((w) => w.amount)), problems: waiting.filter((w) => w.problem).map((w) => `${w.partner.name}: ${w.problem}`) },
      arrears: arrears(c.db, c.client),
    }
  }),
  estatePostDues: client('rewe:write', { month: zMonth }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    if (i.month > addDays(today(), 31).slice(0, 7)) throw new AppError('Buchen Sie höchstens einen Monat im Voraus.', 'month')
    const count = postDues(c.db, c.client, i.month, c.user.id)
    c.audit('post', 'estateDues', null, { month: i.month, count })
    return { count }
  }),
  estateUndoDues: client('rewe:write', { month: zMonth }, (c, i) => {
    const rows = duesOf(c.db, c.clientId, i.month, i.month)
    const paid = new Set(items(c.db, c.clientId, { kind: 'customer', settled: true }).filter((x) => x.paid !== 0).map((x) => x.entryId))
    const ids = rows.flatMap((r) => Object.values(json<Record<string, number>>(r.entryIds, {})))
    if (ids.some((id) => paid.has(id))) throw new AppError(`Für ${formatMonth(i.month)} ist schon Geld eingegangen. Die Buchung bleibt deshalb stehen.`)
    c.db.tx(() => {
      for (const id of ids) getEntry(c.db, c.clientId, id).journalNo === null ? deleteEntry(c.db, c.clientId, id, c.user.id) : reverseEntry(c.db, c.clientId, id, { userId: c.user.id })
      c.db.run('DELETE FROM estateDues WHERE clientId = ? AND month = ?', [c.clientId, i.month])
      c.audit('undo', 'estateDues', null, { month: i.month, count: rows.length })
    })
    return { count: rows.length }
  }),
  /** Direct debits for tenants with a mandate; they wait in the payment list for approval. */
  estateCollect: client('bank:write', { month: zMonth }, (c, i) => {
    requirePack(c.db, c.clientId, pack)
    const list = collectable(c.db, c.client, i.month).filter((w) => !w.problem)
    if (!list.length) throw new AppError('Es gibt nichts einzuziehen.')
    c.db.tx(() => {
      for (const w of list) {
        const day = w.items.map((x) => x.dueDate).sort()[0]!
        insertPayment(c.db, c.clientId, {
          kind: 'debit', purpose: 'customer', name: w.partner.name, iban: w.partner.iban!, bic: w.partner.bic, amount: w.amount, partnerId: w.partner.id, ref: `estate:due:${w.due.id}`,
          text: `${w.o.kind === 'house' ? 'Miete' : 'Hausgeld'} ${formatMonth(i.month)} ${w.o.name}`.slice(0, 140), date: day > addDays(today(), 1) ? day : addDays(today(), 2),
          items: w.items.map((x) => ({ entryId: x.entryId, amount: x.open, discount: 0, doc1: x.doc1 })),
        }, c.user.id)
      }
      c.audit('collect', 'estateDues', null, { month: i.month, count: list.length })
    })
    return { count: list.length, amount: sum(list.map((w) => w.amount)) }
  }),
  /** Statement of the tenant's account: every claim and what is open. */
  estateLedger: client('rewe:read', { leaseId: zId, limit: z.number().int().max(500).default(60) }, (c, i) => {
    const lease = c.db.one<{ account: string }>('SELECT p.account FROM estateLeases l JOIN partners p ON p.id = l.partnerId WHERE l.id = ? AND l.clientId = ?', [i.leaseId, c.clientId])
    if (!lease) throw new AppError('Diesen Vertrag gibt es nicht.', undefined, 404)
    const rows = [...Map.groupBy(items(c.db, c.clientId, { account: lease.account, settled: true }).filter((x) => x.amount > 0), (x) => x.doc1 ?? `#${x.entryId}`)].map(([doc1, list]) => ({
      doc1, date: list[0]!.date, dueDate: list[0]!.dueDate, text: list.length > 1 ? `${formatMonth(list[0]!.date)}, ${list.length} Teile` : (list[0]!.text ?? formatDate(list[0]!.date)), amount: sum(list.map((x) => x.amount)), open: sum(list.map((x) => x.open)),
    }))
    return rows.sort((a, b) => b.date.localeCompare(a.date)).slice(0, i.limit)
  }),
}
