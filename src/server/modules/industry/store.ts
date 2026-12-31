import { packOf } from '../../../core/industry/packs.ts'
import type { PackId } from '../../../core/industry/types.ts'
import type { Db } from '../../db.ts'
import { json } from '../../db.ts'
import { AppError, type Client } from '../../module.ts'
import { readRow } from '../../rows.ts'
import { registerAccounts, unregisterAccounts } from '../ledger/accounts.ts'
import { getChart } from '../ledger/chart.ts'

export const activePacks = (db: Db, clientId: number): PackId[] => db.all<{ pack: PackId }>('SELECT pack FROM industryPacks WHERE clientId = ?', [clientId]).map((r) => r.pack)
export const hasPack = (db: Db, clientId: number, pack: PackId): boolean => db.value('SELECT 1 FROM industryPacks WHERE clientId = ? AND pack = ?', [clientId, pack]) !== null

export function requirePack(db: Db, clientId: number, pack: PackId): void {
  if (!hasPack(db, clientId, pack)) throw new AppError(`Das Branchenpaket „${packOf(pack).name}“ ist für diesen Mandanten nicht eingeschaltet.`)
}

export const packSettings = <T extends object>(db: Db, clientId: number, pack: PackId, fallback: T): T => ({
  ...fallback,
  ...readRow(`Einstellungen zu „${packOf(pack).name}“`, { settings: db.value<string>('SELECT settings FROM industryPacks WHERE clientId = ? AND pack = ?', [clientId, pack]) }, (r) => json<Partial<T>>(r.settings, {})),
})
export function savePackSettings(db: Db, clientId: number, pack: PackId, settings: object): void {
  requirePack(db, clientId, pack)
  db.run('UPDATE industryPacks SET settings = ? WHERE clientId = ? AND pack = ?', [JSON.stringify(settings), clientId, pack])
}

/** Number of a pack account in the length the client uses. */
export const packAccount = (client: Pick<Client, 'chart' | 'accountLength'>, nr: Record<Client['chart'], string>): string => nr[client.chart].padEnd(client.accountLength, '0')

export interface Registered {
  added: number
  /** Numbers that keep what they have, with the reason. */
  kept: { nr: string; reason: string }[]
}
const sourceOf = (pack: PackId) => `pack:${pack}`

/** Puts the accounts of a pack into the chart of the client. What the client made stays. */
export function addPackAccounts(db: Db, client: Client, pack: PackId): Registered {
  const accounts = packOf(pack).accounts?.[client.chart] ?? []
  const before = getChart(db, client)
  const missing = accounts.filter((a) => !before.get(a.nr)).length
  const { kept } = registerAccounts(db, client, accounts.map(({ props, ...a }) => ({ ...a, ...props })), { source: sourceOf(pack) })
  const after = getChart(db, client)
  return { added: missing - accounts.filter((a) => !after.get(a.nr)).length, kept }
}
export const removePackAccounts = (db: Db, client: Client, pack: PackId): number => unregisterAccounts(db, client, sourceOf(pack)).removed.length
