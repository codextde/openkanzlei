import { z } from 'zod'
import { nonprofit as pack } from '../../../../core/industry/packs/nonprofit.ts'
import { type Notice, noticeUntil } from '../../../../core/industry/nonprofit/receipts.ts'
import { rateAt } from '../../../../core/industry/rates.ts'
import type { Db } from '../../../db.ts'
import { type Client, client, zDate } from '../../../module.ts'
import { packSettings, requirePack, savePackSettings } from '../store.ts'

export interface NonprofitSettings {
  /** "des Sports (§ 52 Abs. 2 Satz 1 Nr. 21 AO)" */
  purposes: string
  notice: Omit<Notice, 'purposes'> | null
  statutes: string | null
  /** Sports clubs: § 67a AO applies. */
  sports: boolean
  /** First year of the waiver of § 67a Abs. 1 AO. */
  optOut: number | null
  flatAds: boolean
  feesDeductible: boolean
  /** Funds that were there while the income was under the limit, free for good. */
  released: number
  /** Unused maximum of the free reserve of years before this program. */
  freeBefore: { year: number; amount: number }[]
  registerId: string | null
  signer: string | null
  /** Machine-made receipts without a signature, R 10b.1 Abs. 4 EStR. */
  unsigned: boolean
}
const fallback: NonprofitSettings = { purposes: '', notice: null, statutes: null, sports: false, optOut: null, flatAds: false, feesDeductible: false, released: 0, freeBefore: [], registerId: null, signer: null, unsigned: false }

export const need = (db: Db, clientId: number): void => requirePack(db, clientId, 'nonprofit')
export const settingsOf = (db: Db, c: Pick<Client, 'id'>): NonprofitSettings => packSettings(db, c.id, 'nonprofit', fallback)
export const rate = (key: string, day: string): number => rateAt(pack.rates!, key, day)
export const isFoundation = (c: Pick<Client, 'legalForm'>): boolean => c.legalForm === 'stiftung'

export const noticeOf = (s: NonprofitSettings): Notice | null => (s.notice && s.purposes ? { ...s.notice, purposes: s.purposes } : null)
export const validUntil = (s: NonprofitSettings, day: string): string | null => (s.notice ? noticeUntil(s.notice, { notice: rate('noticeYears', day), statute: rate('statuteYears', day) }) : null)

export function activated(db: Db, c: Client): void {
  const stored = packSettings<Partial<NonprofitSettings>>(db, c.id, 'nonprofit', {})
  if (stored.sports !== undefined) return
  savePackSettings(db, c.id, 'nonprofit', { ...fallback, sports: /sport|turn|fu(ß|ss)ball|tennis|\b(tsv|sv|fc|tv|sc)\b/i.test(`${c.name} ${c.industry ?? ''}`), statutes: null })
}

const zText = (max: number) => z.string().trim().max(max)
export const settingsApi = {
  npSettings: client('rewe:read', {}, (c) => {
    need(c.db, c.clientId)
    return settingsOf(c.db, c.client)
  }),
  npSaveSettings: client(
    'rewe:write',
    {
      purposes: zText(400), statutes: zDate.nullable(), sports: z.boolean(), optOut: z.number().int().min(1990).max(2200).nullable(), flatAds: z.boolean(), feesDeductible: z.boolean(),
      notice: z.object({ kind: z.enum(['freistellung', 'anlage', 'satzung']), office: zText(80).min(2), taxNumber: zText(30).min(5), date: zDate, period: zText(20).nullable() }).nullable(),
      released: z.number().int().nonnegative(), freeBefore: z.array(z.object({ year: z.number().int().min(1990).max(2200), amount: z.number().int().nonnegative() })).max(2),
      registerId: zText(40).nullable(), signer: zText(120).nullable(), unsigned: z.boolean(),
    },
    (c, i) => {
      need(c.db, c.clientId)
      const { clientId: _, ...settings } = i as typeof i & { clientId?: number }
      savePackSettings(c.db, c.clientId, 'nonprofit', settings)
      c.audit('settings', 'industryPack', 'nonprofit', settings)
      return true
    },
  ),
}
