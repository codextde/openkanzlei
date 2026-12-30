import { z } from 'zod'
import { makeDate, year as yearOf } from '../../../../core/dates.ts'
import { assessBusiness, businessTax } from '../../../../core/industry/church/business.ts'
import { church as pack } from '../../../../core/industry/packs/church.ts'
import { rateAt } from '../../../../core/industry/rates.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, client, zCents, zId } from '../../../module.ts'
import { fiscalYear } from '../../clients/index.ts'
import { requirePack } from '../store.ts'

interface Row {
  id: number
  name: string
  sovereign: number
  assets: number
  lease: number
  competition: number
  note: string | null
  turnover: number | null
  profit: number | null
  before: number | null
}

/** Activities of a public body with the judgement for one calendar year. */
export function activityView(db: Db, c: Client, year: number) {
  const day = makeDate(year, 12, 31)
  const rate = (key: string) => rateAt(pack.rates!, key, day)
  const limits = { regular: rate('businessRegular'), unit: rate('businessUnit'), competition: rate('publicCompetition') }
  const rows = db.all<Row>(
    `SELECT a.id, a.name, a.sovereign, a.assets, a.lease, a.competition, a.note, y.turnover, y.profit, b.turnover AS before FROM churchActivities a
     LEFT JOIN churchActivityYears y ON y.activityId = a.id AND y.year = $year LEFT JOIN churchActivityYears b ON b.activityId = a.id AND b.year = $year - 1 WHERE a.clientId = $clientId ORDER BY a.name`,
    { year, clientId: c.id },
  )
  const list = rows.map((r) => {
    const flags = { sovereign: Boolean(r.sovereign), assets: Boolean(r.assets), lease: Boolean(r.lease), competition: Boolean(r.competition) }
    const judged = assessBusiness({ turnover: r.turnover ?? 0, ...flags }, limits)
    return { ...r, ...flags, ...judged, tax: judged.state === 'business' && r.profit !== null ? businessTax(r.profit, { allowance: rate('allowance'), corporateTax: rate('corporateTax') }) : null }
  })
  return { year, limits, allowance: rate('allowance'), corporateTax: rate('corporateTax'), rows: list }
}

export const activityApi = {
  churchActivities: client('rewe:read', { fiscalYearId: zId }, (c, i) => {
    requirePack(c.db, c.clientId, 'church')
    return activityView(c.db, c.client, yearOf(fiscalYear(c.db, c.clientId, i.fiscalYearId).end))
  }),
  churchSaveActivity: client(
    'rewe:write',
    { id: zId.optional(), name: z.string().trim().min(2).max(120), sovereign: z.boolean(), assets: z.boolean(), lease: z.boolean(), competition: z.boolean(), note: z.string().trim().max(300).nullable(), year: z.number().int().min(2000).max(2200), turnover: zCents.nonnegative().nullable(), profit: zCents.nullable() },
    (c, i) => {
      requirePack(c.db, c.clientId, 'church')
      if (i.id && !c.db.value('SELECT id FROM churchActivities WHERE id = ? AND clientId = ?', [i.id, c.clientId])) throw new AppError('Diese Tätigkeit gibt es nicht.', undefined, 404)
      const row = { name: i.name, sovereign: Number(i.sovereign), assets: Number(i.assets), lease: Number(i.lease), competition: Number(i.competition), note: i.note || null }
      if (i.id) c.db.update('churchActivities', i.id, row)
      const id = i.id ?? c.db.insert('churchActivities', { clientId: c.clientId, ...row })
      if (i.turnover === null) c.db.run('DELETE FROM churchActivityYears WHERE activityId = ? AND year = ? AND clientId = ?', [id, i.year, c.clientId])
      else c.db.run('INSERT INTO churchActivityYears (clientId, activityId, year, turnover, profit) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET turnover = excluded.turnover, profit = excluded.profit', [c.clientId, id, i.year, i.turnover, i.profit])
      c.audit(i.id ? 'update' : 'create', 'churchActivity', id, i)
      return { id }
    },
  ),
  churchRemoveActivity: client('rewe:write', { id: zId }, (c, i) => {
    if (!c.db.run('DELETE FROM churchActivities WHERE id = ? AND clientId = ?', [i.id, c.clientId]).changes) throw new AppError('Diese Tätigkeit gibt es nicht.', undefined, 404)
    c.audit('delete', 'churchActivity', i.id)
    return true
  }),
}
