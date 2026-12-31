import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { getChart } from '../ledger/chart.ts'
import type { LineTemplate } from './recurring.ts'

export interface Template {
  id: number
  name: string
  /** Typed as the text of a line it brings the text, the accounts and the key. */
  code: string | null
  /** null: for every client with the same chart of accounts. */
  clientId: number | null
  entry: Partial<LineTemplate>
}

/** A chart of the firm has numbers of its own, so its templates stay apart from those for SKR03 and SKR04. */
const ownChart = (db: Db, client: Client): number | null => getChart(db, client).own?.id ?? null

/** Templates of the client, then those of the firm for the same chart. */
export const templates = (db: Db, client: Client): Template[] =>
  readRows('Buchungsvorlage', db.all<Omit<Template, 'entry'> & { entry: string }>('SELECT id, name, code, clientId, entry FROM bookingTemplates WHERE clientId = ? OR (clientId IS NULL AND chart = ? AND ownChart IS ?) ORDER BY clientId IS NULL, name', [client.id, client.chart, ownChart(db, client)]), (t) => ({ ...t, entry: JSON.parse(t.entry) }))

export function saveTemplate(db: Db, client: Client, input: { id?: number; name: string; code?: string | null; firmWide: boolean; entry: Partial<LineTemplate> }, userId: number | null = null): number {
  if (input.id) getTemplate(db, client, input.id)
  const owner = input.firmWide ? null : client.id
  if (db.value('SELECT id FROM bookingTemplates WHERE name = ? AND clientId IS ? AND (chart IS NULL OR (chart = ? AND ownChart IS ?)) AND id IS NOT ?', [input.name, owner, client.chart, ownChart(db, client), input.id ?? null])) throw new AppError('Eine Vorlage mit diesem Namen gibt es schon.', 'name')
  const code = input.code?.trim() || null
  if (code && /\s/.test(code)) throw new AppError('Ein Kürzel ist ein Wort ohne Leerzeichen.', 'code')
  if (code && db.value('SELECT id FROM bookingTemplates WHERE lower(code) = lower(?) AND clientId IS ? AND (chart IS NULL OR (chart = ? AND ownChart IS ?)) AND id IS NOT ?', [code, owner, client.chart, ownChart(db, client), input.id ?? null])) throw new AppError(`Das Kürzel ${code} gibt es schon.`, 'code')
  const row = { name: input.name, code, clientId: owner, chart: input.firmWide ? client.chart : null, ownChart: input.firmWide ? ownChart(db, client) : null, entry: JSON.stringify(input.entry) }
  if (!input.id) return db.insert('bookingTemplates', { ...row, createdAt: new Date().toISOString(), createdBy: userId })
  db.update('bookingTemplates', input.id, row)
  return input.id
}

export function getTemplate(db: Db, client: Client, id: number): Template {
  const found = templates(db, client).find((t) => t.id === id)
  if (!found) throw new AppError('Diese Vorlage gibt es nicht.', undefined, 404)
  return found
}
