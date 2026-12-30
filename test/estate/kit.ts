import { emptyBusiness } from '../../src/core/advisory/businessRelief.ts'
import type { TransferKind } from '../../src/core/advisory/giftTax.ts'
import { type Acquirer, type Asset, type AssetKind, type Debt, type DebtKind, emptyAcquirer, emptyAsset, emptyDebt, emptyEstate, type Estate, type Later, type LaterKind } from '../../src/core/tax/estate/types.ts'

export const euro = (n: number) => n * 100
let n = 0
const id = () => `k${++n}`
export const who = (over: Partial<Acquirer>): Acquirer => ({ ...emptyAcquirer(over.id ?? id()), ...over })
export const asset = (kind: AssetKind, value: number, over: Partial<Asset> = {}): Asset => ({ ...emptyAsset(over.id ?? id(), kind), value: euro(value), ...over })
export const debt = (kind: DebtKind, value: number, over: Partial<Debt> = {}): Debt => ({ ...emptyDebt(id(), kind), value: euro(value), ...over })
export const estate = (kind: TransferKind, date: string, over: Partial<Estate>): Estate => ({ ...emptyEstate(kind, date), ...over })
/** Business of which a part is young administrative property and so not favoured. */
export const partly = (bad: number, option: 'regular' | 'full' = 'regular') => ({ ...emptyBusiness, option, adminAssets: euro(bad), youngAdmin: euro(bad) })
export const later = (kind: LaterKind, date: string, over: Partial<Later> = {}): Later => ({ id: ++n, kind, who: 'e', asset: 'b', date, percent: 100, amount: 0, reinvested: false, notified: null, ...over })
