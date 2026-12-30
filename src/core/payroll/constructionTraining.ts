import data from '../../data/lohn/bau.json' with { type: 'json' }
import { addMonths, type IsoDate } from '../dates.ts'
import { type Cents, percentOf } from '../money.ts'

/** What SOKA-BAU pays back of the training pay (§ 19 BBTV); not in Berlin, which has a fund of its own. */
const rule = data.ausbildung
export const refundPercent = rule.zuschlag

export interface TrainingPlace {
  year: number
  /** 1 to 12. */
  month: number
}
export function trainingPlace(from: IsoDate, month: string): TrainingPlace | null {
  const n = (Number(month.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(month.slice(5)) - Number(from.slice(5, 7))
  return n < 0 ? null : { year: Math.floor(n / 12) + 1, month: (n % 12) + 1 }
}
/** `office`: technical and commercial trainees. */
export const refundMonths = (year: number, office: boolean): number => (office ? rule.angestellt : rule.gewerblich)[year - 1] ?? 0
export const trainingRefund = (pay: Cents, at: TrainingPlace, office: boolean): Cents => (at.month <= refundMonths(at.year, office) ? pay + percentOf(pay, rule.zuschlag) : 0)

/** Last day to claim holiday pay back from the Urlaubskasse Bayern. */
export const refundDue = (month: string, end: IsoDate | null): IsoDate => {
  const year = `${Number(month.slice(0, 4)) + 1}-09-30`
  const left = end && `${addMonths(`${end.slice(0, 7)}-01`, 2).slice(0, 7)}-15`
  return left && left < year ? left : year
}
