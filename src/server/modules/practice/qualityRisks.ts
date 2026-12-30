import { z } from 'zod'
import { addMonths, today } from '../../../core/dates.ts'
import { riskLevel } from '../../../core/practice/gwg.ts'
import { type QualityRisk, standardChapters, standardRisks } from '../../../core/practice/quality.ts'
import type { Db } from '../../db.ts'
import { AppError, firm, zId } from '../../module.ts'
import { mustLeadFirm } from './rights.ts'

/** Objectives, what endangers them, and the answer: the part of the quality system that is thought through anew every year (§ 55b Abs. 2 Nr. 1 WPO). */
export const qualityRiskSchema = `
  CREATE TABLE qmRisks (
    id INTEGER PRIMARY KEY, chapter TEXT NOT NULL, objective TEXT NOT NULL, risk TEXT NOT NULL, likelihood INTEGER NOT NULL CHECK (likelihood BETWEEN 1 AND 3), impact INTEGER NOT NULL CHECK (impact BETWEEN 1 AND 3), response TEXT NOT NULL,
    checkedAt TEXT, checkedBy INTEGER, note TEXT NOT NULL DEFAULT '', retiredAt TEXT, createdAt TEXT NOT NULL, createdBy INTEGER);`

interface RiskRow extends QualityRisk {
  id: number
  checkedAt: string | null
  checkedBy: number | null
  note: string
  retiredAt: string | null
}
/** Our examples, once; they count only after somebody has looked at them. */
export function addRisks(db: Db, userId: number | null): void {
  if (db.value('SELECT id FROM qmRisks LIMIT 1')) return
  for (const r of standardRisks) db.insert('qmRisks', { ...r, createdAt: new Date().toISOString(), createdBy: userId })
}
const audit = standardChapters.filter((c) => c.group === 'audit')
const load = (db: Db, id: number): RiskRow => {
  const row = db.one<RiskRow>('SELECT * FROM qmRisks WHERE id = ? AND retiredAt IS NULL', [id])
  if (!row) throw new AppError('Dieses Risiko gibt es nicht mehr.', undefined, 404)
  return row
}

export const qualityRiskApi = {
  qualityRisks: firm('kanzlei:read', {}, (c) => ({
    topics: audit.map((t) => ({ key: t.key, title: t.title.replace(/^Prüfung: /, '') })),
    rows: c.db.all<RiskRow & { by: string | null }>('SELECT r.*, u.name AS by FROM qmRisks r LEFT JOIN users u ON u.id = r.checkedBy WHERE r.retiredAt IS NULL ORDER BY r.id').map((r) => ({ ...r, level: riskLevel(r), next: r.checkedAt && addMonths(r.checkedAt, 12) })),
  })),
  /** A changed answer counts as looked at today. */
  saveQualityRisk: firm('kanzlei:write', { id: zId.optional(), chapter: z.enum(audit.map((t) => t.key) as [string]), objective: z.string().trim().min(5, 'Was soll erreicht werden?').max(300), risk: z.string().trim().min(5, 'Was gefährdet das Ziel?').max(300), likelihood: z.number().int().min(1).max(3), impact: z.number().int().min(1).max(3), response: z.string().trim().min(5, 'Was tun Sie dagegen?').max(1000), note: z.string().trim().max(1000) }, (c, { id, ...i }) => {
    mustLeadFirm(c)
    const row = { ...i, checkedAt: today(), checkedBy: c.user.id }
    if (id) {
      c.audit('update', 'qmRisk', id, { before: load(c.db, id) })
      c.db.update('qmRisks', id, row)
    } else {
      id = c.db.insert('qmRisks', { ...row, createdAt: new Date().toISOString(), createdBy: c.user.id })
      c.audit('create', 'qmRisk', id)
    }
    return { id }
  }),
  retireQualityRisk: firm('kanzlei:write', { id: zId }, (c, i) => {
    mustLeadFirm(c)
    load(c.db, i.id)
    c.audit('retire', 'qmRisk', i.id)
    c.db.update('qmRisks', i.id, { retiredAt: today() })
    return true
  }),
}
