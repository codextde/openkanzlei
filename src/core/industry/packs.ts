import { church } from './packs/church.ts'
import { construction } from './packs/construction.ts'
import { developer } from './packs/developer.ts'
import { estate } from './packs/estate.ts'
import { farming } from './packs/farming.ts'
import { health } from './packs/health.ts'
import { hotel } from './packs/hotel.ts'
import { nonprofit } from './packs/nonprofit.ts'
import { retail } from './packs/retail.ts'
import type { Pack, PackId } from './types.ts'

export const packs: Pack[] = [nonprofit, church, health, hotel, farming, construction, estate, retail, developer]
export const packOf = (id: PackId): Pack => packs.find((p) => p.id === id)!

/** Packs that fit the legal form or the words people wrote into the field for the industry. */
export const suggested = (c: { name: string; legalForm: string; industry: string | null }): PackId[] =>
  packs.filter((p) => p.legalForms?.includes(c.legalForm) || p.words?.test(`${c.industry ?? ''} ${c.name}`)).map((p) => p.id)
