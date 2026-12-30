import { z } from 'zod'
import { type CareType, careTypes } from '../../../../core/industry/health/care.ts'
import type { Split } from '../../../../core/industry/health/costing.ts'
import { guessHouse, type House, houses, usualRules } from '../../../../core/industry/health/kinds.ts'
import { health as pack } from '../../../../core/industry/packs/health.ts'
import { getClient } from '../../../access.ts'
import type { Db } from '../../../db.ts'
import { type Client, client } from '../../../module.ts'
import { schemeFor, useScheme } from '../../reports/schemes.ts'
import { packSettings, requirePack, savePackSettings } from '../store.ts'

export interface HealthSettings {
  house: House | null
  /** Uses the exemption for small businesses for its taxed services. */
  small: boolean
  /** Taxed turnover of the calendar year before the first one kept here. */
  turnoverBefore: number | null
  shareBy: 'income' | 'percent'
  care: CareType
  places: number | null
  staff: number | null
  /** Turnover under the care contract in the financial year before the first one kept here, § 9 Abs. 1 PBV. */
  careTurnoverBefore: number | null
  /** Givers of investment grants that are not grants under state law: a schedule of their own, note to annex 3b PBV. */
  otherGivers: string[]
  /** Cost accounting of § 7 PBV: what the centres work for, and the work a day of each grade takes. */
  splits: Partial<Record<string, Split>>
  weights: number[]
}
const fallback: HealthSettings = { house: null, small: false, turnoverBefore: null, shareBy: 'income', care: 'voll', places: null, staff: null, careTurnoverBefore: null, otherGivers: [], splits: {}, weights: [1, 1, 1, 1, 1] }

export type Settled = Omit<HealthSettings, 'house'> & { house: House }
export function healthSettings(db: Db, c: Client): Settled {
  const s = packSettings(db, c.id, 'health', fallback)
  return { ...s, house: s.house ?? guessHouse(`${c.industry ?? ''} ${c.name}`) }
}

const reportsFor: Record<House, string[]> = { arzt: ['Praxisauswertung'], zahnarzt: ['Praxisauswertung'], andere: ['Praxisauswertung'], pflege: ['Pflege: Gewinn- und Verlustrechnung nach PBV'], apotheke: ['Apotheke: Rohertrag nach Sortiment'] }

/** Only the report schemes that fit the house stay in the list of own reports. */
function placeReports(db: Db, c: Client, house: House): void {
  for (const r of pack.reports!) {
    const known = db.value('SELECT id FROM reportTemplates WHERE clientId = ? AND name = ?', [c.id, r.name])
    const wanted = reportsFor[house].includes(r.name)
    if (known && !wanted) db.run('DELETE FROM reportTemplates WHERE clientId = ? AND name = ?', [c.id, r.name])
    if (!known && wanted) db.insert('reportTemplates', { clientId: c.id, chart: c.chart, name: r.name, definition: JSON.stringify(r.definition[c.chart]), updatedAt: new Date().toISOString() })
  }
}

export function activated(db: Db, c: Client): void {
  const { house, ...rest } = healthSettings(db, c)
  const first = packSettings(db, c.id, 'health', fallback).house === null
  if (first) savePackSettings(db, c.id, 'health', { ...rest, small: c.vatMethod === 'none' || c.vatPeriod === 'none', house })
  placeReports(db, c, house)
  // Only between our own schemes; one that somebody chose stays.
  if (pack.bwa!.some((b) => b.key === schemeFor(db, getClient(db, c.id)).key)) useScheme(db, c.id, house === 'pflege' ? 'health.care' : house === 'apotheke' ? 'health.pharmacy' : 'health')
  if (house === 'pflege' || house === 'apotheke' || db.value('SELECT 1 FROM healthRules WHERE clientId = ? LIMIT 1', [c.id])) return
  for (const r of usualRules) db.insert('healthRules', { clientId: c.id, account: null, ...r })
}

export const settingsApi = {
  healthSettings: client('rewe:read', {}, (c) => {
    requirePack(c.db, c.clientId, 'health')
    return healthSettings(c.db, c.client)
  }),
  healthSaveSettings: client(
    'rewe:write',
    {
      house: z.enum(Object.keys(houses) as [House]), small: z.boolean(), turnoverBefore: z.number().int().min(0).nullable(), shareBy: z.enum(['income', 'percent']),
      care: z.enum(Object.keys(careTypes) as [CareType]), places: z.number().int().min(0).max(2000).nullable(), staff: z.number().min(0).max(2000).nullable(),
      careTurnoverBefore: z.number().int().min(0).nullable().default(null),
    },
    (c, i) => {
      savePackSettings(c.db, c.clientId, 'health', { ...packSettings(c.db, c.clientId, 'health', fallback), ...i })
      activated(c.db, c.client)
      c.audit('settings', 'industryPack', 'health', i)
      return true
    },
  ),
}
