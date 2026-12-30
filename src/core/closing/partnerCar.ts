import { type IsoDate, monthsBetween } from '../dates.ts'
import type { Cents } from '../money.ts'
import { type CarResult, type Drive, privateCar } from './privateUse.ts'

/** Private use of a car in a partner's special book, as it is from a fiscal year on. */
export interface CarTerms {
  /** Start of the fiscal year these terms came with; they hold until the next ones. */
  from: IsoDate
  drive: Drive
  /** Zero: driven for the business only. */
  listPrice: Cents
  commuteKm: number
  /** Days per month when below 15 (BMF of 1.4.2011), otherwise null. */
  commuteDays: number | null
  /** Kilometres of this one year; without them the flat rate of the list price. */
  logbook: { total: number; private: number; commute: number } | null
}
/** Terms of a year. A logbook speaks for its own year only. */
export function carTermsAt(list: CarTerms[], start: IsoDate): CarTerms | null {
  const found = list.filter((t) => t.from <= start).sort((a, b) => a.from.localeCompare(b.from)).at(-1)
  return found ? (found.from === start ? found : { ...found, logbook: null }) : null
}

export function partnerCar(t: CarTerms, car: { acquired: IsoDate; left: IsoDate | null }, year: { start: IsoDate; end: IsoDate }, costs: { depreciation: Cents; other: Cents }): CarResult {
  const [first, last] = [car.acquired > year.start ? car.acquired : year.start, car.left && car.left < year.end ? car.left : year.end]
  return privateCar({
    listPrice: t.listPrice, drive: t.drive, months: first > last ? 0 : monthsBetween(first, last) + 1, commuteKm: t.commuteKm, commuteDays: t.commuteDays,
    method: t.logbook ? 'logbook' : 'percent', km: t.logbook ?? undefined, costs: costs.depreciation + costs.other, depreciation: costs.depreciation, costsWithVat: 0, vatRate: 0,
  }, car.acquired, Number(year.end.slice(0, 4)))
}
