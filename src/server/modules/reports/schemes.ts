import { z } from 'zod'
import { type BwaScheme, schemeProblems, standardScheme } from '../../../core/reports/scheme.ts'
import { getClient, visibleClients } from '../../access.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Client, client, firm, zId, zMonth } from '../../module.ts'
import { jsonAt } from '../../rows.ts'
import { clientSetting, fiscalYear, saveClientSetting } from '../clients/index.ts'
import { requireStaff } from '../portal/service.ts'
import { bwa } from './service.ts'

export interface NamedScheme {
  /** "standard", the key a module gave, or "own:12". */
  key: string
  name: string
  scheme: BwaScheme
}
const settingsKey = 'bwaScheme'
const standard: NamedScheme = { key: 'standard', name: 'Standard', scheme: standardScheme }
const offered = new Map<string, NamedScheme>()

/** Makes the BWA of a module, for example an industry pack, available to every client. Call it once when the module loads. */
export function offerScheme(key: string, { name, scheme }: { name: string; scheme: BwaScheme }): void {
  const problems = schemeProblems(scheme)
  if (problems.length) throw new Error(`BWA „${name}“: ${problems.join(' ')}`)
  offered.set(key, { key, name, scheme })
}

interface Row {
  id: number
  name: string
  definition: string
}
const ownScheme = (r: Row): NamedScheme => ({ key: `own:${r.id}`, name: r.name, scheme: json<BwaScheme>(r.definition, standardScheme) })
const allSchemes = (db: Db): NamedScheme[] => [standard, ...offered.values(), ...db.all<Row>('SELECT id, name, definition FROM bwaSchemes ORDER BY name').map(ownScheme)]
function find(db: Db, key: string): NamedScheme | undefined {
  if (key.startsWith('own:')) {
    const row = db.one<Row>('SELECT id, name, definition FROM bwaSchemes WHERE id = ?', [Number(key.slice(4)) || 0])
    return row ? ownScheme(row) : undefined
  }
  return key === standard.key ? standard : offered.get(key)
}

/** The scheme asked for, otherwise the one chosen for the client; the standard one when that is gone. */
export function schemeFor(db: Db, c: Client, key?: string): NamedScheme {
  if (!key) return find(db, clientSetting(c, settingsKey, { key: standard.key }).key) ?? standard
  const found = find(db, key)
  if (!found) throw new AppError('Diesen BWA-Aufbau gibt es nicht.', 'scheme', 404)
  return found
}
export function useScheme(db: Db, clientId: number, key: string): void {
  schemeFor(db, getClient(db, clientId), key)
  saveClientSetting(db, clientId, settingsKey, { key })
}

const zKey = z.string().min(1).max(40)
const zRanges = z.string().trim().max(400).optional()
export const zScheme = z.object({
  rows: z.array(z.object({
    id: zKey, kind: z.enum(['accounts', 'sum', 'heading']), label: z.string().trim().max(80), takes: z.array(zKey).max(40).optional(), ranges: z.object({ skr03: zRanges, skr04: zRanges }).optional(), side: z.enum(['S', 'H']).optional(),
    parts: z.array(z.object({ row: zKey, sign: z.union([z.literal(1), z.literal(-1)]) })).max(60).optional(), cost: z.boolean().optional(),
  })).min(1).max(120),
  base: z.object({ output: zKey, costs: zKey.optional(), personnel: zKey.optional(), goods: zKey.optional(), result: zKey }),
})
const check = (scheme: BwaScheme) => {
  const [problem] = schemeProblems(scheme)
  if (problem) throw new AppError(problem, 'scheme')
}

export const schemesApi = {
  schemes: firm('rewe:read', {}, (c) => {
    const used = new Map<string, number>()
    for (const { key } of c.db.all<{ key: string | null }>(`SELECT ${jsonAt('settings', '$.bwaScheme.key')} AS key FROM clients WHERE archived = 0`)) if (key) used.set(key, (used.get(key) ?? 0) + 1)
    return allSchemes(c.db).map((s) => ({ ...s, own: s.key.startsWith('own:'), clients: used.get(s.key) ?? 0 }))
  }),
  saveScheme: firm('kanzlei:write', { id: zId.optional(), name: z.string().trim().min(2).max(80), scheme: zScheme }, (c, i) => {
    check(i.scheme)
    const row = { name: i.name, definition: JSON.stringify(i.scheme), updatedAt: new Date().toISOString(), updatedBy: c.user.id }
    if (i.id && !c.db.update('bwaSchemes', i.id, row)) throw new AppError('Diesen BWA-Aufbau gibt es nicht.', undefined, 404)
    const id = i.id ?? c.db.insert('bwaSchemes', row)
    c.audit(i.id ? 'update' : 'create', 'bwaScheme', id, i)
    return { id }
  }),
  /** Clients that used it get the standard BWA again. */
  removeScheme: firm('kanzlei:write', { id: zId }, (c, i) => {
    c.audit('delete', 'bwaScheme', i.id, c.db.one('SELECT * FROM bwaSchemes WHERE id = ?', [i.id]))
    return c.db.remove('bwaSchemes', i.id) > 0
  }),
  chooseScheme: client('rewe:write', { key: zKey }, (c, i) => {
    requireStaff(c.user)
    useScheme(c.db, c.clientId, i.key)
    c.audit('setting', 'client', c.clientId, { bwaScheme: i.key })
    return true
  }),
  previewScheme: client('rewe:read', { fiscalYearId: zId, month: zMonth.optional(), scheme: zScheme }, (c, i) => {
    requireStaff(c.user)
    check(i.scheme)
    const b = bwa(c.db, c.clientId, fiscalYear(c.db, c.clientId, i.fiscalYearId), { month: i.month, scheme: i.scheme })
    return { month: b.month, gap: b.gap, unassigned: b.unassigned.map((a) => ({ nr: a.nr, name: a.name })), rows: b.rows.map((r) => ({ id: r.id, label: r.label, sum: r.sum, heading: r.heading, month: r.month, cumulated: r.cumulated })) }
  }),
  /** Clients with books, to try a scheme with. */
  schemeClients: firm('rewe:read', {}, (c) => {
    const ids = new Set(visibleClients(c.db, c.user, 'rewe:read'))
    return c.db.all<{ id: number; number: number; name: string; fiscalYearId: number }>(
      `SELECT c.id, c.number, c.name, (SELECT f.id FROM fiscalYears f WHERE f.clientId = c.id AND EXISTS (SELECT 1 FROM postings p WHERE p.clientId = c.id AND p.fiscalYearId = f.id) ORDER BY f.start DESC LIMIT 1) AS fiscalYearId
       FROM clients c WHERE c.archived = 0 ORDER BY c.number`).filter((x) => ids.has(x.id) && x.fiscalYearId)
  }),
}
