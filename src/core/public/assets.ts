import { type IsoDate, monthsBetween, startOfMonth } from '../dates.ts'
import { type Cents, round } from '../money.ts'

export interface Wear {
  cost: Cents
  /** First month of use. */
  start: IsoDate
  /** null: never wears out (land, art). */
  months: number | null
  disposedOn?: IsoDate | null
}
/** Depreciation from the start up to the end of a month, straight line, the month of acquisition counts (§ 36 Abs. 1 KomHVO NRW). */
export function wornBy(w: Wear, monthEnd: IsoDate): Cents {
  if (!w.months) return 0
  const last = w.disposedOn && w.disposedOn < monthEnd ? w.disposedOn : monthEnd
  const used = monthsBetween(startOfMonth(w.start), startOfMonth(last)) + 1
  return round((w.cost * Math.min(Math.max(used, 0), w.months)) / w.months)
}
export const bookValue = (w: Wear, monthEnd: IsoDate): Cents => (w.disposedOn && w.disposedOn <= monthEnd ? 0 : w.cost - wornBy(w, monthEnd))
