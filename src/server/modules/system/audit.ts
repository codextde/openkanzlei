import { z } from 'zod'
import { addDays } from '../../../core/dates.ts'
import { berlinToUtc } from '../../../core/practice/ics.ts'
import type { Db } from '../../db.ts'
import { fileResponse, type RouteCtx, siteAdmin, zDate } from '../../module.ts'
import { csv } from './csv.ts'
import { requireSiteAdmin } from './firm.ts'

const zFilter = {
  clientId: z.number().optional(),
  userId: z.number().optional(),
  entity: z.string().max(60).optional(),
  entityId: z.string().max(60).optional(),
  action: z.string().max(60).optional(),
  from: zDate.optional(),
  to: zDate.optional(),
  text: z.string().max(200).optional(),
}
type Filter = z.output<z.ZodObject<typeof zFilter>>

export interface AuditRow {
  id: number
  at: string
  user: string | null
  client: string | null
  clientNumber: number | null
  action: string
  entity: string
  entityId: string | null
  data: string | null
}

/** SQL: what the log says about one site: its clients, and what its people did without a client. */
const here = '($site IS NULL OR c.siteId = $site OR (a.clientId IS NULL AND u.siteId = $site))'
const log = 'auditLog a LEFT JOIN users u ON u.id = a.userId LEFT JOIN clients c ON c.id = a.clientId'

function search(db: Db, site: number | null, f: Filter, before: number | undefined, limit: number): AuditRow[] {
  return db.all<AuditRow>(
    `SELECT a.id, a.at, u.name AS user, c.name AS client, c.number AS clientNumber, a.action, a.entity, a.entityId, a.data FROM ${log}
     WHERE ${here} AND ($clientId IS NULL OR a.clientId = $clientId) AND ($userId IS NULL OR a.userId = $userId) AND ($entity IS NULL OR a.entity = $entity) AND ($entityId IS NULL OR a.entityId = $entityId)
       AND ($action IS NULL OR a.action = $action) AND ($from IS NULL OR a.at >= $from) AND ($to IS NULL OR a.at < $to)
       AND ($text IS NULL OR a.data LIKE $text ESCAPE '\\' OR c.name LIKE $text ESCAPE '\\' OR u.name LIKE $text ESCAPE '\\') AND ($before IS NULL OR a.id < $before)
     ORDER BY a.id DESC LIMIT $limit`,
    {
      site, clientId: f.clientId, userId: f.userId, entity: f.entity, entityId: f.entityId, action: f.action, from: f.from && berlinToUtc(`${f.from}T00:00`), to: f.to && berlinToUtc(`${addDays(f.to, 1)}T00:00`),
      text: f.text ? `%${f.text.replace(/[\\%_]/g, '\\$&')}%` : null, before, limit,
    },
  )
}

export const auditApi = {
  audit: siteAdmin({ ...zFilter, before: z.number().optional(), limit: z.number().max(500).default(100) }, (c, i) => search(c.db, c.user.siteId, i, i.before, i.limit)),
  auditFilters: siteAdmin({}, (c) => {
    const site = { site: c.user.siteId }
    return {
      entities: c.db.all<{ entity: string }>(`SELECT DISTINCT a.entity FROM ${log} WHERE ${here} ORDER BY a.entity`, site).map((r) => r.entity),
      actions: c.db.all<{ action: string }>(`SELECT DISTINCT a.action FROM ${log} WHERE ${here} ORDER BY a.action`, site).map((r) => r.action),
      people: c.db.all<{ id: number; name: string }>(`SELECT DISTINCT u.id, u.name FROM ${log} WHERE ${here} AND u.id IS NOT NULL ORDER BY u.name`, site),
      total: c.db.value<number>(`SELECT COUNT(*) FROM ${log} WHERE ${here}`, site) ?? 0,
    }
  }),
}

/** The filtered log as CSV, all lines. */
export function auditCsv(c: RouteCtx): Response {
  requireSiteAdmin(c)
  const raw = Object.fromEntries([...c.url.searchParams].filter(([, v]) => v !== ''))
  const filter = z.object({ ...zFilter, clientId: z.coerce.number().optional(), userId: z.coerce.number().optional() }).parse(raw)
  const rows = search(c.db, c.user.siteId, filter, undefined, 1_000_000)
  c.audit('export', 'auditLog', null, { ...filter, rows: rows.length })
  const text = csv(['Nummer', 'Zeitpunkt (UTC)', 'Person', 'Mandantennummer', 'Mandant', 'Aktion', 'Gegenstand', 'Schlüssel', 'Daten'], rows.map((r) => [r.id, r.at, r.user, r.clientNumber, r.client, r.action, r.entity, r.entityId, r.data]))
  return fileResponse(text, 'Protokoll.csv', 'text/csv; charset=utf-8')
}
