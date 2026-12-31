import { z } from 'zod'
import { isSphere, keyProblem, type RuleSource, type SphereShares, sphereIds, spheres, type Target } from '../../../../core/industry/nonprofit/spheres.ts'
import { type Cents, sum } from '../../../../core/money.ts'
import { vatRules } from '../../../../core/vat/codes.ts'
import { type Db, json } from '../../../db.ts'
import { AppError, type Client, client, zId } from '../../../module.ts'
import { readRows } from '../../../rows.ts'
import { type FiscalYear, fiscalYear } from '../../clients/index.ts'
import { getChart } from '../../ledger/chart.ts'
import { type SphereBooks, sphereBooks } from './books.ts'
import { need } from './settings.ts'

export interface AccountRow {
  account: string
  name: string
  income: boolean
  amount: Cents
  count: number
  /** Targets its entries go to; more than one when single entries were assigned. */
  targets: (Target | null)[]
  source: RuleSource | null
}
export function accountRows(b: SphereBooks): AccountRow[] {
  const rows = new Map<string, AccountRow>()
  for (const l of b.lines) {
    const row = rows.get(l.account) ?? rows.set(l.account, { account: l.account, name: l.name, income: l.income, amount: 0, count: 0, targets: [], source: l.source }).get(l.account)!
    row.amount += l.amount
    row.count++
    if (!row.targets.includes(l.target)) row.targets.push(l.target)
  }
  return [...rows.values()].sort((a, b) => a.account.localeCompare(b.account))
}

export interface VatFinding {
  sphere: 'geschaeft' | 'zweck' | 'ideell'
  rate: number
  account: string
  name: string
  amount: Cents
  tone: 'warn' | 'hint'
  text: string
}
/** § 12 Abs. 2 Nr. 8a UStG: 7 % for tax-privileged bodies, but not in their taxable businesses. */
export function vatFindings(b: SphereBooks): VatFinding[] {
  const found = new Map<string, VatFinding>()
  for (const l of b.lines) {
    const rate = l.vatCode && l.vatCode in vatRules ? vatRules[l.vatCode as keyof typeof vatRules].rate : 0
    if (!l.income || !rate || !l.target || !isSphere(l.target) || l.target === 'vermoegen') continue
    const reduced = rate < 10
    const finding = l.target === 'geschaeft' && reduced && l.role !== 'food'
      ? { tone: 'warn' as const, text: 'Im Geschäftsbetrieb gilt der ermäßigte Satz für Gemeinnützige nicht. 7 % nur, wenn die Leistung selbst ermäßigt ist, etwa Speisen.' }
      : l.target !== 'geschaeft' && !reduced
        ? { tone: 'hint' as const, text: 'Im Zweckbetrieb kommt 7 % in Betracht, wenn er nicht vor allem Einnahmen im Wettbewerb erzielen soll oder eigene Satzungszwecke verwirklicht.' }
        : null
    if (!finding) continue
    const key = `${l.account}:${l.target}:${rate}`
    const row = found.get(key) ?? found.set(key, { sphere: l.target as VatFinding['sphere'], rate, account: l.account, name: l.name, amount: 0, ...finding }).get(key)!
    row.amount += l.amount
  }
  return [...found.values()]
}

export const keyList = (db: Db, clientId: number) => readRows('Verteilschlüssel', db.all<{ id: number; name: string; shares: string }>('SELECT id, name, shares FROM npKeys WHERE clientId = ? ORDER BY name', [clientId]), (k) => ({ ...k, shares: json<SphereShares>(k.shares, {}) }))
export function sphereView(db: Db, c: Client, fy: FiscalYear) {
  const b = sphereBooks(db, c, fy)
  const { lines, ...totals } = b
  return { ...totals, count: lines.length, accounts: accountRows(b), vat: vatFindings(b), cash: c.profitMethod === 'euer', total: sum(Object.values(b.result)) + b.open.income - b.open.costs }
}

const zTarget = z.string().regex(/^(ideell|vermoegen|zweck|geschaeft|key:\d+)$/) as unknown as z.ZodType<Target>
function checkTarget(db: Db, clientId: number, target: Target | null): void {
  if (target && !isSphere(target) && !db.value('SELECT id FROM npKeys WHERE id = ? AND clientId = ?', [Number(target.slice(4)), clientId])) throw new AppError('Diesen Schlüssel gibt es nicht.')
}
const zShares = z.object(Object.fromEntries(sphereIds.map((s) => [s, z.number().min(0).max(100).optional()])) as Record<(typeof sphereIds)[number], z.ZodOptional<z.ZodNumber>>)
/** Numbers of the cost centres that stand for a sphere. */
const centers = { ideell: 'V1', vermoegen: 'V2', zweck: 'V3', geschaeft: 'V4' } as const
export function makeCenters(db: Db, clientId: number): void {
  for (const s of sphereIds) {
    db.run('INSERT INTO costCenters (clientId, dimension, nr, name) VALUES (?, 1, ?, ?) ON CONFLICT DO NOTHING', [clientId, centers[s], spheres[s].label])
    db.run('INSERT INTO npCenters (clientId, nr, target) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [clientId, centers[s], s])
  }
}

export const sphereApi = {
  npSpheres: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    need(c.db, c.clientId)
    return sphereView(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))
  }),
  npRules: client('rewe:read', {}, (c) => {
    need(c.db, c.clientId)
    const used = new Map(c.db.all<{ nr: string; target: Target }>('SELECT nr, target FROM npCenters WHERE clientId = ?', [c.clientId]).map((r) => [r.nr, r.target]))
    return { keys: keyList(c.db, c.clientId), centers: c.db.all<{ nr: string; name: string }>('SELECT nr, name FROM costCenters WHERE clientId = ? AND dimension = 1 ORDER BY nr', [c.clientId]).map((r) => ({ ...r, target: used.get(r.nr) ?? null })) }
  }),
  /** Entries of an account, or all without a sphere. */
  npLines: client('rewe:read', { fiscalYearId: zId, account: z.string().max(12).nullable() }, (c, i) => {
    need(c.db, c.clientId)
    const { lines } = sphereBooks(c.db, c.client, fiscalYear(c.db, c.clientId, i.fiscalYearId))
    return lines.filter((l) => (i.account ? l.account === i.account : !l.target)).slice(0, 500)
  }),
  npAssignEntries: client('rewe:write', { entryIds: z.array(zId).min(1).max(500), target: zTarget.nullable() }, (c, i) => {
    need(c.db, c.clientId)
    checkTarget(c.db, c.clientId, i.target)
    c.db.tx(() => {
      for (const id of i.entryIds) {
        if (!c.db.value('SELECT id FROM entries WHERE id = ? AND clientId = ?', [id, c.clientId])) throw new AppError('Diese Buchung gibt es nicht.')
        if (i.target) c.db.run('INSERT INTO npEntries (entryId, clientId, target) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET target = excluded.target', [id, c.clientId, i.target])
        else c.db.run('DELETE FROM npEntries WHERE entryId = ? AND clientId = ?', [id, c.clientId])
      }
    })
    c.audit('assign', 'npEntries', i.entryIds.length, i)
    return true
  }),
  npAssignAccount: client('rewe:write', { account: z.string().max(12), target: zTarget.nullable() }, (c, i) => {
    need(c.db, c.clientId)
    checkTarget(c.db, c.clientId, i.target)
    if (!getChart(c.db, c.client).get(i.account)) throw new AppError('Dieses Konto gibt es nicht.', 'account')
    if (i.target) c.db.run('INSERT INTO npAccounts (clientId, account, target) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET target = excluded.target', [c.clientId, i.account, i.target])
    else c.db.run('DELETE FROM npAccounts WHERE clientId = ? AND account = ?', [c.clientId, i.account])
    c.audit('assign', 'npAccount', i.account, i)
    return true
  }),
  npAssignCenter: client('rewe:write', { nr: z.string().max(20), target: zTarget.nullable() }, (c, i) => {
    need(c.db, c.clientId)
    checkTarget(c.db, c.clientId, i.target)
    if (i.target) c.db.run('INSERT INTO npCenters (clientId, nr, target) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET target = excluded.target', [c.clientId, i.nr, i.target])
    else c.db.run('DELETE FROM npCenters WHERE clientId = ? AND nr = ?', [c.clientId, i.nr])
    c.audit('assign', 'npCenter', i.nr, i)
    return true
  }),
  /** Four cost centres, so that KOST1 on a posting says the sphere. */
  npMakeCenters: client('rewe:write', {}, (c) => {
    need(c.db, c.clientId)
    c.db.tx(() => makeCenters(c.db, c.clientId))
    c.audit('create', 'npCenters', c.clientId)
    return true
  }),
  npSaveKey: client('rewe:write', { id: zId.optional(), name: z.string().trim().min(2).max(60), shares: zShares }, (c, i) => {
    need(c.db, c.clientId)
    const problem = keyProblem(i.shares)
    if (problem) throw new AppError(problem, 'shares')
    const row = { name: i.name, shares: JSON.stringify(i.shares) }
    if (i.id && !c.db.value('SELECT id FROM npKeys WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diesen Schlüssel gibt es nicht.')
    if (i.id) c.db.update('npKeys', i.id, row)
    const id = i.id ?? c.db.insert('npKeys', { clientId: c.clientId, ...row })
    c.audit('save', 'npKey', id, i)
    return { id }
  }),
  npRemoveKey: client('rewe:write', { id: zId }, (c, i) => {
    const used = c.db.value('SELECT 1 FROM (SELECT target FROM npEntries WHERE clientId = $c UNION ALL SELECT target FROM npAccounts WHERE clientId = $c UNION ALL SELECT target FROM npCenters WHERE clientId = $c) WHERE target = $t LIMIT 1', { c: c.clientId, t: `key:${i.id}` })
    if (used) throw new AppError('Der Schlüssel wird noch verwendet.')
    c.db.run('DELETE FROM npKeys WHERE id = ? AND clientId = ?', [i.id, c.clientId])
    c.audit('delete', 'npKey', i.id)
    return true
  }),
}
