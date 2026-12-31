import { z } from 'zod'
import type { Db } from '../../db.ts'
import { AppError, firm, type LegalForm, legalForms } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { type Procedure, type ProcedureStep, standardProcedures } from '../../../core/practice/procedures.ts'
import { mustLeadFirm } from './rights.ts'

interface ProcedureRow {
  key: string
  name: string
  area: string
  description: string | null
  steps: string
  version: number
  archived: number
  changedAt: string
}
export interface ProcedureView extends Procedure {
  version: number
  /** Changed by the firm, or its own. */
  own: boolean
  archived: boolean
  changedAt: string | null
}

/** The firm's manual: our procedures, replaced by the firm's version where it made one. */
export function procedures(db: Db): ProcedureView[] {
  const view = (r: ProcedureRow): ProcedureView => ({ key: r.key, name: r.name, area: r.area, description: r.description ?? '', steps: JSON.parse(r.steps) as ProcedureStep[], version: r.version, own: true, archived: Boolean(r.archived), changedAt: r.changedAt })
  const own = new Map(readRows('Kapitel des Kanzleihandbuchs', db.all<ProcedureRow>('SELECT * FROM procedures'), (r) => [r.key, view(r)]))
  const standard = standardProcedures.map((p): ProcedureView => own.get(p.key) ?? { ...p, version: 1, own: false, archived: false, changedAt: null })
  const keys = new Set(standardProcedures.map((p) => p.key))
  return [...standard, ...[...own.values()].filter((r) => !keys.has(r.key))]
}

export function procedure(db: Db, key: string): ProcedureView {
  const found = procedures(db).find((p) => p.key === key)
  if (!found) throw new AppError('Diesen Ablauf gibt es nicht.')
  return found
}

const zStep = z.object({ title: z.string().trim().min(2, 'Schritt benennen').max(200), hint: z.string().trim().max(1000).optional(), role: z.string().max(40).optional(), link: z.string().max(200).regex(/^\//, 'Verweise beginnen mit /').optional(), required: z.boolean().optional(), forms: z.array(z.enum(Object.keys(legalForms) as [LegalForm])).optional() })

export const procedureApi = {
  procedures: firm('kanzlei:read', {}, (c) => procedures(c.db)),
  saveProcedure: firm(
    'kanzlei:write',
    { key: z.string().regex(/^[a-zA-Z0-9_-]{2,60}$/).optional(), name: z.string().trim().min(3).max(100), area: z.string().trim().min(2).max(40), description: z.string().trim().max(2000).default(''), steps: z.array(zStep).min(1, 'Ein Ablauf braucht mindestens einen Schritt').max(120) },
    (c, i) => {
      mustLeadFirm(c)
      const key = i.key ?? `own-${crypto.randomUUID().slice(0, 8)}`
      const before = procedures(c.db).find((p) => p.key === key)
      if (i.key && !before) throw new AppError('Diesen Ablauf gibt es nicht.')
      const row = { name: i.name, area: i.area, description: i.description, steps: JSON.stringify(i.steps), version: before ? before.version + 1 : 1, changedAt: new Date().toISOString(), changedBy: c.user.id }
      c.db.run(
        `INSERT INTO procedures (key, name, area, description, steps, version, changedAt, changedBy) VALUES ($key, $name, $area, $description, $steps, $version, $changedAt, $changedBy)
         ON CONFLICT(key) DO UPDATE SET name = $name, area = $area, description = $description, steps = $steps, version = $version, archived = 0, changedAt = $changedAt, changedBy = $changedBy`,
        { key, ...row },
      )
      c.audit(before ? 'update' : 'create', 'procedure', key, { version: row.version, before: before && { name: before.name, steps: before.steps }, after: { name: i.name, steps: i.steps } })
      return { key }
    },
  ),
  archiveProcedure: firm('kanzlei:write', { key: z.string(), archived: z.boolean() }, (c, i) => {
    mustLeadFirm(c)
    const p = procedure(c.db, i.key)
    c.db.run(
      `INSERT INTO procedures (key, name, area, description, steps, version, archived, changedAt, changedBy) VALUES ($key, $name, $area, $description, $steps, $version, $archived, $at, $by)
       ON CONFLICT(key) DO UPDATE SET archived = $archived, changedAt = $at, changedBy = $by`,
      { key: p.key, name: p.name, area: p.area, description: p.description, steps: JSON.stringify(p.steps), version: p.version, archived: i.archived, at: new Date().toISOString(), by: c.user.id },
    )
    c.audit(i.archived ? 'archive' : 'restore', 'procedure', i.key)
    return true
  }),
}
