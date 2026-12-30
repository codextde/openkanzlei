import { addDays, addMonths, type IsoDate } from '../dates.ts'
import { nextWorkday, type Place } from '../tax/deadlines.ts'

export const arrestOffices = { office: 'Die Gemeinde ordnet selbst an', court: 'Das Amtsgericht ordnet auf Antrag an' } as const
export type ArrestOffice = keyof typeof arrestOffices
export interface ArrestRule {
  /** Who may order it in this state. */
  by: ArrestOffice[]
  /** Day the month for carrying it out runs from. */
  from: 'signed' | 'served' | 'received'
  /** It may be carried out before it is served, but then it has to be served within a week. */
  early: boolean
  /** The fee of a seizure is taken from the sum that has to be deposited. */
  feeFromDeposit?: boolean
}
/** § 324 AO. It stands in where a town types in the law of its state itself. */
export const usualArrest: ArrestRule = { by: ['office', 'court'], from: 'signed', early: true }

export interface ArrestDays {
  signedOn: IsoDate | null
  receivedOn: IsoDate | null
  servedOn: IsoDate | null
  /** First thing done under the arrest. */
  actedOn: IsoDate | null
}
/** Last day for carrying the arrest out, and last day for serving it. After them it can only be ordered again. */
export function arrestDeadlines(rule: ArrestRule, d: ArrestDays, place: Place): { actBy: IsoDate | null; serveBy: IsoDate | null; void: boolean } {
  const from = d[`${rule.from}On`]
  const actBy = from && nextWorkday(addMonths(from, 1), place)
  const week = rule.early && d.actedOn && (!d.servedOn || d.servedOn > d.actedOn) ? nextWorkday(addDays(d.actedOn, 7), place) : null
  const serveBy = rule.from === 'served' ? null : week && actBy && week < actBy ? week : actBy
  return { actBy, serveBy: d.servedOn ? null : serveBy, void: Boolean(week && serveBy && d.servedOn && d.servedOn > serveBy) }
}
