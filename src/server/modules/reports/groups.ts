import { z } from 'zod'
import { addMonths, endOfMonth, today } from '../../../core/dates.ts'
import { compare, compareIds, type ComparisonRow, type GroupFigures, leastMembers, type OwnFigures, ownFigures, type Spread, spreadOf } from '../../../core/reports/comparison.ts'
import { visibleClients } from '../../access.ts'
import { type Db, json } from '../../db.ts'
import { AppError, type Client, client, type Ctx, firm, zId, zMonth } from '../../module.ts'
import { clientSetting, fiscalYear, type FiscalYear, fiscalYearAt, saveClientSetting } from '../clients/index.ts'
import { requireStaff } from '../portal/service.ts'
import { lastMonth, ratiosAt } from './service.ts'

export interface Group {
  id: number
  name: string
  kind: 'own' | 'import'
  /** Only for figures from outside. */
  year: number | null
  source: string | null
  members: number
}
type Row = Omit<Group, 'members'> & { figures: string | null }
const settingsKey = 'reportGroup'
const membersOf = (db: Db, id: number) => db.all<{ clientId: number }>('SELECT m.clientId FROM reportGroupMembers m JOIN clients c ON c.id = m.clientId WHERE m.groupId = ? AND c.archived = 0', [id]).map((m) => m.clientId)
const rowOf = (db: Db, id: number) => db.one<Row>('SELECT id, name, kind, year, source, figures FROM reportGroups WHERE id = ?', [id])
const need = (db: Db, id: number, kind?: Group['kind']): Row => {
  const row = rowOf(db, id)
  if (!row || (kind && row.kind !== kind)) throw new AppError('Diese Vergleichsgruppe gibt es nicht.', undefined, 404)
  return row
}
const groupOf = (db: Db, { figures: _figures, ...row }: Row): Group => ({ ...row, members: row.kind === 'own' ? membersOf(db, row.id).length : 0 })

/** The client's figures from the start of the year to this month; null when it is not booked that far. */
function figuresAt(db: Db, clientId: number, fy: FiscalYear | null, month: string): OwnFigures | null {
  if (!fy || lastMonth(db, fy) < month) return null
  const { ratios, bwa } = ratiosAt(db, clientId, fy, month)
  const own = ownFigures(ratios, bwa)
  return own.margin === null ? null : own
}
/** Members count with the same month, so a running year is compared with running years. */
function groupFigures(db: Db, group: Row, month: string): GroupFigures {
  if (group.kind === 'import') return Object.fromEntries(Object.entries(json<Record<string, Spread>>(group.figures, {})).map(([id, spread]) => [id, { ...spread, count: null }]))
  const members = membersOf(db, group.id)
  if (members.length < leastMembers) return {}
  return spreadOf(members.flatMap((id) => figuresAt(db, id, fiscalYearAt(db, id, endOfMonth(`${month}-01`)), month) ?? []))
}

/** The chosen group, otherwise the first one the client belongs to. */
function chosenGroup(db: Db, c: Client): Row | null {
  return rowOf(db, clientSetting(c, settingsKey, { id: 0 }).id) ?? db.one<Row>('SELECT g.id, g.name, g.kind, g.year, g.source, g.figures FROM reportGroups g JOIN reportGroupMembers m ON m.groupId = g.id WHERE m.clientId = ? ORDER BY g.id LIMIT 1', [c.id]) ?? null
}
export interface Comparison {
  month: string
  group: Group | null
  rows: ComparisonRow[]
}
export function comparisonOf(db: Db, c: Client, fy: FiscalYear, q: { month?: string; groupId?: number } = {}): Comparison {
  const month = q.month ?? lastMonth(db, fy)
  const row = q.groupId ? need(db, q.groupId) : chosenGroup(db, c)
  return { month, group: row && groupOf(db, row), rows: row ? compare(figuresAt(db, c.id, fy, month) ?? {}, groupFigures(db, row, month)) : [] }
}
export const groupNote = (g: Group): string => (g.kind === 'own' ? `${g.name}: ${g.members} Mandanten der Kanzlei, ohne Namen` : `${g.name} ${g.year}, Quelle: ${g.source}`)

const zNumber = z.number().min(-10_000).max(10_000)
const zSpread = z.object({ low: zNumber.nullable(), mid: zNumber, high: zNumber.nullable() }).refine((s) => (s.low ?? s.mid) <= s.mid && s.mid <= (s.high ?? s.mid), 'Die drei Werte müssen vom kleinsten zum größten gehen.')
const zName = z.string().trim().min(2).max(80)
const stamp = (c: Ctx) => ({ updatedAt: new Date().toISOString(), updatedBy: c.user.id })
const lastFullMonth = () => addMonths(`${today().slice(0, 7)}-01`, -1).slice(0, 7)

export const groupsApi = {
  groups: firm('rewe:read', {}, (c) => {
    const visible = new Set(visibleClients(c.db, c.user, 'rewe:read'))
    const clients = c.db.all<Pick<Client, 'id' | 'number' | 'name' | 'industry'>>("SELECT id, number, name, industry FROM clients WHERE archived = 0 AND legalForm <> 'privat' ORDER BY number").filter((x) => visible.has(x.id))
    return {
      clients,
      groups: c.db.all<Row>('SELECT id, name, kind, year, source, figures FROM reportGroups ORDER BY kind DESC, name').map((row) => {
        const members = row.kind === 'own' ? membersOf(c.db, row.id) : []
        return { ...groupOf(c.db, row), figures: json<Record<string, Spread>>(row.figures, {}), members: clients.filter((x) => members.includes(x.id)), hidden: members.filter((id) => !visible.has(id)).length }
      }),
    }
  }),
  /** Middle and quarters of a group, without any client beside them. */
  groupFigures: firm('rewe:read', { id: zId, month: zMonth.optional() }, (c, i) => {
    const month = i.month ?? lastFullMonth()
    return { month, rows: compare({}, groupFigures(c.db, need(c.db, i.id), month)) }
  }),
  saveGroup: firm('kanzlei:write', { id: zId.optional(), name: zName, members: z.array(zId).max(1000) }, (c, i) => {
    const visible = new Set(visibleClients(c.db, c.user, 'rewe:read'))
    if (i.members.some((id) => !visible.has(id))) throw new AppError('Für einen der Mandanten fehlt Ihnen das Recht.', 'members', 403)
    if (i.id) need(c.db, i.id, 'own')
    return c.db.tx(() => {
      const id = i.id ?? c.db.insert('reportGroups', { name: i.name, kind: 'own', ...stamp(c) })
      if (i.id) c.db.update('reportGroups', id, { name: i.name, ...stamp(c) })
      // Members the person cannot see stay as they are.
      for (const member of membersOf(c.db, id).filter((m) => visible.has(m))) c.db.run('DELETE FROM reportGroupMembers WHERE groupId = ? AND clientId = ?', [id, member])
      for (const member of new Set(i.members)) c.db.insert('reportGroupMembers', { groupId: id, clientId: member })
      c.audit(i.id ? 'update' : 'create', 'reportGroup', id, i)
      return { id }
    })
  }),
  saveGroupFigures: firm('kanzlei:write', { id: zId.optional(), name: zName, year: z.int().min(2000).max(2100), source: z.string().trim().min(3).max(200), figures: z.partialRecord(z.enum(compareIds), zSpread) }, (c, { id: known, ...i }) => {
    if (Object.keys(i.figures).length === 0) throw new AppError('Es fehlen die Kennzahlen.', 'figures')
    if (known) need(c.db, known, 'import')
    const row = { ...i, kind: 'import', figures: JSON.stringify(i.figures), ...stamp(c) }
    if (known) c.db.update('reportGroups', known, row)
    const id = known ?? c.db.insert('reportGroups', row)
    c.audit(known ? 'update' : 'create', 'reportGroup', id, i)
    return { id }
  }),
  removeGroup: firm('kanzlei:write', { id: zId }, (c, i) => {
    const row = need(c.db, i.id)
    c.audit('delete', 'reportGroup', i.id, { ...row, members: membersOf(c.db, i.id) })
    return c.db.remove('reportGroups', i.id) > 0
  }),

  comparison: client('rewe:read', { fiscalYearId: zId, month: zMonth.nullable().optional(), groupId: zId.optional() }, (c, i) => {
    requireStaff(c.user)
    const fy = fiscalYear(c.db, c.clientId, i.fiscalYearId)
    return { ...comparisonOf(c.db, c.client, fy, { month: i.month ?? undefined, groupId: i.groupId }), groups: c.db.all<{ id: number; name: string; kind: Group['kind']; year: number | null }>('SELECT id, name, kind, year FROM reportGroups ORDER BY kind DESC, name') }
  }),
  chooseGroup: client('rewe:write', { groupId: zId }, (c, i) => {
    requireStaff(c.user)
    saveClientSetting(c.db, c.clientId, settingsKey, { id: need(c.db, i.groupId).id })
    c.audit('setting', 'client', c.clientId, { reportGroup: i.groupId })
    return true
  }),
}

export const placeText = (r: ComparisonRow): string => (r.place === null ? 'kein Wert' : r.place === 'within' ? 'im Mittelfeld' : r.place === 'above' ? 'höher als drei Viertel' : 'niedriger als drei Viertel')
