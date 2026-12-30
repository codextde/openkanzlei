import { z } from 'zod'
import type { Posting } from '../../../core/ledger/types.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zId } from '../../module.ts'
import { type FiscalYear, fiscalYear } from '../clients/index.ts'
import { type EntryRow, getEntry, onPosted, onRemoved, updateEntry } from '../ledger/service.ts'
import { type CostKey, getKey, keyWeights } from './allocation.ts'
import { keyOf, requireCenter, zPeriod } from './centers.ts'
import { costView, entryParts } from './lines.ts'

export interface Share {
  cost1: string | null
  cost2: string | null
  share: number
}
interface Rule {
  account: string
  cost1: string | null
  cost2: string | null
  keyId: number | null
}

const clear = (db: Db, clientId: number, entryId: number) => db.run('DELETE FROM costAssignments WHERE clientId = ? AND entryId = ?', [clientId, entryId])
/** Writes the keys beside the ledger; the entry itself stays as it is. */
export function store(db: Db, clientId: number, entryId: number, shares: Share[], source: 'manual' | 'rule', userId: number | null) {
  clear(db, clientId, entryId)
  for (const s of shares) db.insert('costAssignments', { clientId, entryId, ...s, source, createdAt: new Date().toISOString(), createdBy: userId })
}

/**
 * Gives an entry other cost keys. An open entry with one target is changed in the ledger; a locked entry and a split
 * keep the entry as it is, the new keys lie in a table of their own.
 */
export function assignEntry(db: Db, clientId: number, entryId: number, shares: Share[], userId: number | null): void {
  const entry = getEntry(db, clientId, entryId)
  const only = shares.length === 1 ? shares[0]! : null
  if (only && entry.journalNo === null) {
    clear(db, clientId, entryId)
    updateEntry(db, clientId, entryId, { ...entry, reversal: Boolean(entry.reversal), cost1: only.cost1, cost2: only.cost2 }, userId)
    return
  }
  store(db, clientId, entryId, shares, 'manual', userId)
}

/** Current keys of an entry: the split, or what is on the entry. */
const currentKeys = (db: Db, entry: EntryRow): Share[] => {
  const own = db.all<Share>('SELECT cost1, cost2, share FROM costAssignments WHERE entryId = ? ORDER BY id', [entry.id])
  return own.length ? own : [{ cost1: entry.cost1, cost2: entry.cost2, share: 1 }]
}

export const splitByKey = (db: Db, clientId: number, key: CostKey, fy: FiscalYear, month: string): Record<string, number> => {
  const weights = keyWeights(db, clientId, key, fy, month)
  if (weights === 'costs') throw new AppError('Der Schlüssel „nach Kosten“ geht nur bei Umlagen.')
  const used = Object.fromEntries(Object.entries(weights).filter(([, w]) => w > 0))
  if (Object.keys(used).length === 0) throw new AppError(`Der Schlüssel „${key.name}“ hat keine Werte.`)
  return used
}

function byRule(db: Db, clientId: number, rule: Rule, entry: EntryRow): Share[] {
  if (!rule.keyId) return [{ cost1: rule.cost1, cost2: rule.cost2 ?? entry.cost2, share: 1 }]
  const key = getKey(db, clientId, rule.keyId)
  return Object.entries(splitByKey(db, clientId, key, fiscalYear(db, clientId, entry.fiscalYearId), entry.date.slice(0, 7))).map(([cost1, share]) => ({ cost1, cost2: rule.cost2 ?? entry.cost2, share }))
}

/** New entries without a cost centre follow the rule of their account; a reversal takes the split of what it reverses. */
export function followLedger(): void {
  onPosted((db, { client: c, entry, postings }) => {
    const source = entry.origin?.match(/^reversal:(\d+)$/)?.[1]
    if (source) {
      const shares = db.all<Share>('SELECT cost1, cost2, share FROM costAssignments WHERE entryId = ? AND clientId = ? ORDER BY id', [Number(source), c.id])
      if (shares.length) store(db, c.id, entry.id, shares, 'rule', null)
      return
    }
    if (entry.cost1 || entry.phase === 'open' || db.value('SELECT id FROM costAssignments WHERE entryId = ? LIMIT 1', [entry.id])) return
    const rule = ruleFor(db, c.id, postings)
    if (!rule) return
    try {
      store(db, c.id, entry.id, byRule(db, c.id, rule, entry), 'rule', null)
    } catch (error) {
      // A key without values must not stop the booking; the entry stays on the list without a cost centre.
      if (!(error instanceof AppError)) throw error
    }
  })
  onRemoved((db, { client: c, entry }) => void db.run("DELETE FROM costAssignments WHERE clientId = ? AND entryId = ? AND source = 'rule'", [c.id, entry.id]))
}
const ruleFor = (db: Db, clientId: number, postings: Pick<Posting, 'account'>[]): Rule | null => {
  if (!db.value('SELECT 1 FROM costRules WHERE clientId = ? LIMIT 1', [clientId])) return null
  return db.one<Rule>(`SELECT account, cost1, cost2, keyId FROM costRules WHERE clientId = ? AND account IN (${postings.map(() => '?').join(', ')}) LIMIT 1`, [clientId, ...postings.map((p) => p.account)])
}

export interface OpenLine {
  id: number
  date: string
  account: string
  accountName: string
  row: string
  text: string | null
  doc1: string | null
  /** Cost positive, income negative. */
  amount: number
  locked: boolean
  cost1: string | null
  cost2: string | null
}

/** Cost entries without a cost centre, or income and direct cost without a cost unit. Material needs a unit, not a centre. */
export function openLines(db: Db, c: Client, fy: FiscalYear, dimension: 1 | 2, from: string, to: string): OpenLine[] {
  const view = costView(db, c, fy)
  const wanted = new Map<string, { name: string; row: string }>()
  for (const account of view.chart.all()) {
    const cost = view.costRow(account)
    const row = dimension === 1 ? (cost === 'material' ? null : cost) : (view.outputRow(account) ?? (cost === 'material' || view.isWage(account.nr) ? cost : null))
    if (row) wanted.set(account.nr, { name: account.name, row })
  }
  return entryParts(db, c.id, fy, from, to, (l) => keyOf(l, dimension)).flatMap((r) => {
    const info = wanted.get(r.account)
    if (!info || keyOf(r, dimension) || !r.amount) return []
    return [{ id: r.id, date: r.date, account: r.account, accountName: info.name, row: info.row, text: r.text, doc1: r.doc1, amount: r.amount, locked: r.journalNo !== null, cost1: r.cost1, cost2: r.cost2 }]
  })
}

const cost = z.string().trim().max(36).nullable()

export const assignmentApi = {
  openLines: client('rewe:read', { dimension: z.union([z.literal(1), z.literal(2)]), ...zPeriod }, (c, i) => openLines(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), i.dimension, i.from, i.to)),
  /** One target, a split or a key for many entries at once. A key that is left out stays as it is. */
  assign: client(
    'rewe:write',
    { entries: z.array(zId).min(1).max(5000), cost1: cost.optional(), cost2: cost.optional(), keyId: zId.optional(), split: z.array(z.object({ cost1: cost.optional(), cost2: cost.optional(), share: z.number().positive() })).min(1).max(50).optional() },
    (c, i) => {
      for (const [dimension, nr] of [[1, i.cost1], [2, i.cost2], ...(i.split ?? []).flatMap((s) => [[1, s.cost1], [2, s.cost2]])] as [1 | 2, string | null | undefined][]) if (nr) requireCenter(c.db, c.clientId, dimension, nr)
      const key = i.keyId ? getKey(c.db, c.clientId, i.keyId) : null
      const before: Record<number, Share[]> = {}
      for (const id of i.entries) {
        const entry = getEntry(c.db, c.clientId, id)
        const current = (before[id] = currentKeys(c.db, entry))
        const shares = key
          ? Object.entries(splitByKey(c.db, c.clientId, key, fiscalYear(c.db, c.clientId, entry.fiscalYearId), entry.date.slice(0, 7))).map(([cost1, share]) => ({ cost1, cost2: i.cost2 === undefined ? (current[0]?.cost2 ?? null) : i.cost2 || null, share }))
          : (i.split?.map((s) => ({ cost1: s.cost1 === undefined ? (current[0]?.cost1 ?? null) : s.cost1 || null, cost2: s.cost2 === undefined ? (current[0]?.cost2 ?? null) : s.cost2 || null, share: s.share })) ?? current.map((s) => ({ cost1: i.cost1 === undefined ? s.cost1 : i.cost1 || null, cost2: i.cost2 === undefined ? s.cost2 : i.cost2 || null, share: s.share })))
        const same = shares.every((s) => s.cost1 === shares[0]!.cost1 && s.cost2 === shares[0]!.cost2)
        assignEntry(c.db, c.clientId, id, same ? [{ ...shares[0]!, share: 1 }] : shares, c.user.id)
      }
      c.audit('assign', 'costing', null, { ...i, before })
      return { entries: i.entries.length }
    },
  ),
  entryKeys: client('rewe:read', { id: zId }, (c, i) => currentKeys(c.db, getEntry(c.db, c.clientId, i.id))),
  rules: client('rewe:read', {}, (c) => c.db.all<Rule>('SELECT account, cost1, cost2, keyId FROM costRules WHERE clientId = ? ORDER BY account', [c.clientId])),
  saveRule: client('rewe:write', { account: z.string().regex(/^\d{4,9}$/), cost1: cost, cost2: cost, keyId: zId.nullable() }, (c, i) => {
    if (!i.cost1 && !i.keyId) throw new AppError('Bitte eine Kostenstelle oder einen Schlüssel wählen.', 'cost1')
    if (i.cost1) requireCenter(c.db, c.clientId, 1, i.cost1)
    if (i.cost2) requireCenter(c.db, c.clientId, 2, i.cost2)
    if (i.keyId) getKey(c.db, c.clientId, i.keyId)
    c.db.run('INSERT INTO costRules (clientId, account, cost1, cost2, keyId) VALUES ($clientId, $account, $cost1, $cost2, $keyId) ON CONFLICT DO UPDATE SET cost1 = excluded.cost1, cost2 = excluded.cost2, keyId = excluded.keyId', { clientId: c.clientId, ...i })
    c.audit('save', 'costRule', i.account, i)
    return true
  }),
  removeRule: client('rewe:write', { account: z.string() }, (c, i) => {
    c.audit('delete', 'costRule', i.account)
    return c.db.run('DELETE FROM costRules WHERE clientId = ? AND account = ?', [c.clientId, i.account]).changes > 0
  }),
  /** Applies the rules to everything of the period that has no cost centre yet. */
  applyRules: client('rewe:write', { ...zPeriod }, (c, i) => {
    const rules = new Map(c.db.all<Rule>('SELECT account, cost1, cost2, keyId FROM costRules WHERE clientId = ?', [c.clientId]).map((r) => [r.account, r]))
    let entries = 0
    for (const line of openLines(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId), 1, i.from, i.to)) {
      const rule = rules.get(line.account)
      if (!rule) continue
      const entry = getEntry(c.db, c.clientId, line.id)
      store(c.db, c.clientId, line.id, byRule(c.db, c.clientId, rule, entry), 'rule', c.user.id)
      entries++
    }
    c.audit('assign', 'costing', null, { rules: rules.size, entries })
    return { entries }
  }),
}
