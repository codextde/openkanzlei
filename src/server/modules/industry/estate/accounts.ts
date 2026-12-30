import type { Client } from '../../../module.ts'
import { packAccount } from '../store.ts'

/** Offsets in our block: income from 0, one account per kind of § 2 BetrKV from 20 (kind 1 is 21), costs of the owner from 40. */
const estateOffsets = { rent: 0, parking: 1, costs: 2, heating: 3, settlement: 4, ownerCosts: 6, ownerReserve: 7, administration: 40, repairs: 41, bankFees: 42, other: 43 } as const
export type EstateAccount = keyof typeof estateOffsets
type Chart = Pick<Client, 'chart' | 'accountLength'>
const at = (client: Chart, offset: number) => packAccount(client, { skr03: String(6550 + offset), skr04: String(8775 + offset) })
export const estateAccount = (client: Chart, key: EstateAccount): string => at(client, estateOffsets[key])
/** Account of a kind in § 2 BetrKV. */
export const costAccount = (client: Chart, kind: number): string => at(client, 20 + kind)
