import { z } from 'zod'
import published from '../../../../data/industry/church-index.json' with { type: 'json' }
import type { PriceIndex } from '../../../../core/industry/church/capital.ts'
import type { Db } from '../../../db.ts'
import { type Client, client, zDate } from '../../../module.ts'
import { packSettings, requirePack, savePackSettings } from '../store.ts'

export const bodies = ['stiftung', 'verbrauch', 'kirche'] as const
export type Body = (typeof bodies)[number]
export interface ChurchSettings {
  body: Body | null
  foundedOn: string | null
  /** Last year of a foundation that uses up its assets. */
  until: number | null
  /** The statutes keep gains from regrouping in the Grundstock, § 83c Abs. 1 Satz 3 BGB. */
  shiftsExcluded: boolean
  goal: 'nominal' | 'real'
  /** Index values the user entered; they come before the published ones. */
  index: PriceIndex
}
const fallback: ChurchSettings = { body: null, foundedOn: null, until: null, shiftsExcluded: false, goal: 'real', index: {} }

export function churchSettings(db: Db, c: Client): Omit<ChurchSettings, 'body'> & { body: Body } {
  const s = packSettings(db, c.id, 'church', fallback)
  return { ...s, body: s.body ?? (c.legalForm === 'stiftung' || /stiftung/i.test(c.name) ? 'stiftung' : 'kirche'), foundedOn: s.foundedOn ?? c.since }
}
export const priceIndex = (own: PriceIndex): PriceIndex => ({ ...(published.values as PriceIndex), ...own })

export function activated(db: Db, c: Client): void {
  const s = churchSettings(db, c)
  if (packSettings(db, c.id, 'church', fallback).body === null) savePackSettings(db, c.id, 'church', { ...s, foundedOn: null })
}

export const settingsApi = {
  churchSettings: client('rewe:read', {}, (c) => {
    requirePack(c.db, c.clientId, 'church')
    return { ...churchSettings(c.db, c.client), published }
  }),
  churchSaveSettings: client(
    'rewe:write',
    { body: z.enum(bodies), foundedOn: zDate.nullable(), until: z.number().int().min(1900).max(2200).nullable(), shiftsExcluded: z.boolean(), goal: z.enum(['nominal', 'real']), index: z.record(z.string().regex(/^\d{4}$/), z.number().min(1).max(10_000)) },
    (c, i) => {
      requirePack(c.db, c.clientId, 'church')
      const { clientId: _, ...settings } = i as typeof i & { clientId?: number }
      savePackSettings(c.db, c.clientId, 'church', settings)
      c.audit('settings', 'industryPack', 'church', settings)
      return true
    },
  ),
}
