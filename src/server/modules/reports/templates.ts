import type { CustomDefinition } from '../../../core/reports/custom.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow, readRows } from '../../rows.ts'
import { chartKey } from '../ledger/chart.ts'

export interface Template {
  id: number
  /** null: for every client of the firm with the same chart. */
  clientId: number | null
  chart: string
  name: string
  definition: CustomDefinition
  updatedAt: string
}
type Row = Omit<Template, 'definition'> & { definition: string }
const read = (row: Row): Template => ({ ...row, definition: readRow('Eigener Bericht', row, (r) => JSON.parse(r.definition) as CustomDefinition) })

/** Own reports of the client and those of the firm that fit the chart. */
export const templatesFor = (db: Db, client: Client): Template[] =>
  readRows('Eigener Bericht', db.all<Row>('SELECT id, clientId, chart, name, definition, updatedAt FROM reportTemplates WHERE clientId = $id OR (clientId IS NULL AND chart = $chart) ORDER BY name', { id: client.id, chart: chartKey(db, client) }), read)

export function getTemplate(db: Db, client: Client, id: number): Template {
  const found = templatesFor(db, client).find((t) => t.id === id)
  if (!found) throw new AppError('Diesen Bericht gibt es nicht.')
  return found
}
