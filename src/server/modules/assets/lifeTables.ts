import { z } from 'zod'
import { splitCsv } from '../../../core/bank/csv.ts'
import type { Db } from '../../db.ts'
import { AppError, client, zId } from '../../module.ts'
import type { Life } from './lives.ts'
import { type AssetType, assetTypes } from './types.ts'

const years = z.number().positive().max(999)
const zLifeTable = z.object({
  name: z.string().trim().min(2, 'Name der Tabelle fehlt').max(120),
  source: z.string().trim().max(300).nullable().default(null),
  items: z.array(z.object({
    no: z.string().trim().min(1, 'Nummer fehlt').max(20),
    group: z.string().trim().max(120).default(''),
    item: z.string().trim().min(2, 'Bezeichnung fehlt').max(300),
    /** Life, or the shortest one of a range. */
    years,
    yearsTo: years.nullable().default(null),
    /** How the register treats assets of this line; the account decides when it is missing. */
    type: z.enum(Object.keys(assetTypes) as [AssetType]).nullable().default(null),
    account: z.string().trim().max(9).nullable().default(null),
  })).min(1, 'Die Tabelle ist leer').max(3000),
})
export type LifeTableInput = z.input<typeof zLifeTable>
export interface LifeTable {
  id: number
  name: string
  source: string | null
  items: Life[]
  /** Cards that point to a line of the table. */
  used: number
}

/** Tables of useful lives a client uses besides the official one, e.g. the one of a municipality. */
export function lifeTables(db: Db, clientId: number): LifeTable[] {
  const items = Map.groupBy(
    db.all<Omit<Life, 'key' | 'table'> & { tableId: number }>('SELECT tableId, no, groupName AS "group", item, years, yearsTo, type, account FROM assetLives WHERE tableId IN (SELECT id FROM assetLifeTables WHERE clientId = ?) ORDER BY position', [clientId]),
    (x) => x.tableId)
  return db.all<Omit<LifeTable, 'items'>>(
    `SELECT id, name, source, (SELECT COUNT(*) FROM assets a WHERE a.clientId = t.clientId AND a.afaNo LIKE t.id || '/%') AS used FROM assetLifeTables t WHERE clientId = ? ORDER BY name, id`, [clientId])
    .map((t) => ({ ...t, items: (items.get(t.id) ?? []).map(({ tableId, ...x }) => ({ ...x, key: `${tableId}/${x.no}`, table: t.name })) }))
}
export const ownLives = (db: Db, clientId: number): Life[] => lifeTables(db, clientId).flatMap((t) => t.items)

function getTable(db: Db, clientId: number, id: number): LifeTable {
  const found = lifeTables(db, clientId).find((t) => t.id === id)
  if (!found) throw new AppError('Diese Tabelle gibt es nicht.', undefined, 404)
  return found
}

/** Creates a table or replaces all its lines. Cards keep their line by its number. */
export function saveLifeTable(db: Db, clientId: number, input: LifeTableInput, id?: number, userId: number | null = null): number {
  const { items, ...table } = zLifeTable.parse(input)
  const twice = items.find((x, n) => items.findIndex((y) => y.no === x.no) !== n)
  if (twice) throw new AppError(`Die Nummer ${twice.no} kommt zweimal vor.`, 'items')
  const wrong = items.find((x) => x.yearsTo !== null && x.yearsTo < x.years)
  if (wrong) throw new AppError(`Bei Nummer ${wrong.no} liegt „bis“ unter „von“.`, 'items')
  if (id) getTable(db, clientId, id)
  return db.tx(() => {
    if (id) db.update('assetLifeTables', id, table)
    const tableId = id ?? db.insert('assetLifeTables', { ...table, clientId, createdAt: new Date().toISOString(), createdBy: userId })
    db.run('DELETE FROM assetLives WHERE tableId = ?', [tableId])
    items.forEach(({ group, ...x }, position) => db.insert('assetLives', { ...x, groupName: group, tableId, position }))
    return tableId
  })
}

const columns: Record<'no' | 'group' | 'item' | 'years' | 'yearsTo' | 'account', RegExp> = {
  no: /^(nummer|nr|schlüssel|lfd)/, group: /^(gruppe|klasse|abschnitt)/, item: /^(bezeichnung|gegenstand|vermögens|anlage)/, yearsTo: /bis|max/, years: /jahr|dauer|von|min/, account: /^konto/,
}
/** Reads a table from a file with a header line; lines that do not fit are named. */
export function readLifeTable(text: string): { items: z.output<typeof zLifeTable>['items']; problems: string[] } {
  const content = text.replace(/^\ufeff/, '')
  const separator = [';', '\t', ','].reduce((a, b) => (content.split('\n')[0]!.split(b).length > content.split('\n')[0]!.split(a).length ? b : a))
  const [header = [], ...rows] = splitCsv(content, separator).filter((r) => r.some((cell) => cell.trim()))
  const names = header.map((h) => h.trim().toLowerCase())
  const at = {} as Record<keyof typeof columns, number>
  for (const key of ['no', 'group', 'item', 'account', 'yearsTo', 'years'] as const) at[key] = names.findIndex((n, i) => columns[key].test(n) && !Object.values(at).includes(i))
  if (at.item < 0 || at.years < 0) throw new AppError('Die erste Zeile muss mindestens die Spalten Bezeichnung und Jahre nennen.')
  const problems: string[] = []
  const items = rows.flatMap((r, n) => {
    const cell = (key: keyof typeof columns) => (at[key] < 0 ? '' : (r[at[key]]?.trim() ?? ''))
    const number = (key: 'years' | 'yearsTo') => Number(cell(key).replace(',', '.')) || null
    const item = cell('item')
    const from = number('years')
    if (!item || !from) {
      problems.push(`Zeile ${n + 2}: ${item ? 'Die Jahre fehlen' : 'Die Bezeichnung fehlt'}.`)
      return []
    }
    return [{ no: cell('no') || String(n + 1), group: cell('group'), item, years: from, yearsTo: number('yearsTo'), type: null, account: cell('account') || null }]
  })
  return { items, problems }
}

export const lifeTablesApi = {
  lifeTables: client('rewe:read', {}, (c) => lifeTables(c.db, c.clientId)),
  readLifeTable: client('rewe:write', { text: z.string().max(2_000_000) }, (_, i) => readLifeTable(i.text)),
  saveLifeTable: client('rewe:write', { id: zId.optional(), table: zLifeTable }, (c, i) => {
    const id = saveLifeTable(c.db, c.clientId, i.table, i.id, c.user.id)
    c.audit(i.id ? 'update' : 'create', 'assetLifeTable', id, { name: i.table.name, items: i.table.items.length })
    return { id }
  }),
  removeLifeTable: client('rewe:write', { id: zId }, (c, i) => {
    const table = getTable(c.db, c.clientId, i.id)
    if (table.used) throw new AppError(`${table.used === 1 ? 'Eine Anlage verwendet' : `${table.used} Anlagen verwenden`} diese Tabelle noch.`)
    c.db.remove('assetLifeTables', table.id)
    c.audit('delete', 'assetLifeTable', table.id, { name: table.name })
    return true
  }),
}
