import { z } from 'zod'
import { stockKinds, type StockKind } from '../../../../core/industry/farming/accounts.ts'
import type { Db } from '../../../db.ts'
import { AppError, type Client, type ClientCtx, zCents } from '../../../module.ts'
import { type FiscalYear, fiscalYears } from '../../clients/index.ts'
import { balancesAt } from '../../reports/data.ts'
import { packAccount, packSettings, requirePack, savePackSettings } from '../store.ts'

export const zSettings = z.object({
  vat: z.enum(['flat', 'regular']),
  /** First calendar year of normal taxation by choice, § 24 Abs. 4 UStG. */
  optionYear: z.number().int().min(1980).max(2100).nullable(),
  /** Share of the sales to consumers, percent. */
  consumers: z.number().min(0).max(100),
  /** Input tax of a fiscal year typed by hand, by its id. */
  inputTax: z.record(z.string(), zCents.nonnegative()),
  fieldStock: z.enum(['waived', 'valued']),
  books: z.boolean(),
  optedOut: z.boolean(),
})
export type FarmSettings = z.infer<typeof zSettings>
const standard: FarmSettings = { vat: 'flat', optionYear: null, consumers: 50, inputTax: {}, fieldStock: 'waived', books: false, optedOut: false }

export const farmSettings = (db: Db, clientId: number): FarmSettings => packSettings(db, clientId, 'farming', standard)

/** The client of a call, once the pack is known to be on. */
export function farm(c: ClientCtx): { db: Db; client: Client } {
  requirePack(c.db, c.clientId, 'farming')
  return { db: c.db, client: c.client }
}

/** Balance of a stock account at the end of a year, the opening included. */
export function stockBalance(db: Db, client: Client, fy: FiscalYear, kind: StockKind): number {
  const nr = packAccount(client, stockKinds[kind].stock.nr)
  return balancesAt(db, client, fy, fy.end).list.find((l) => l.account.nr === nr)?.amount ?? 0
}

export function saveSettings(db: Db, client: Client, next: FarmSettings): void {
  const before = farmSettings(db, client.id)
  if (next.fieldStock === 'waived' && before.fieldStock === 'valued') {
    const used = fiscalYears(db, client.id).find((fy) => stockBalance(db, client, fy, 'field') !== 0)
    if (used) throw new AppError(`Das Feldinventar ist ${used.name} schon bewertet. Ein späterer Verzicht ist nicht möglich (R 14 Abs. 3 EStR).`, 'fieldStock')
  }
  savePackSettings(db, client.id, 'farming', next)
}
