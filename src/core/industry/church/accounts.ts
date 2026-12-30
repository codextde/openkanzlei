import type { ChartName } from '../../ledger/types.ts'
import type { PackAccount } from '../types.ts'

interface Own {
  /** Place inside the block of the pack: 5400 + n in SKR03, 8200 + n in SKR04. */
  n: number
  name: string
  like: Record<ChartName, string>
  props?: PackAccount['props']
}
const pair = (skr03: string, skr04: string): Record<ChartName, string> => ({ skr03, skr04 })
const reserve = pair('0855', '2960')
const spending = pair('4900', '6300')
const income = pair('8200', '4200')
/** Income of the public side, no turnover of a business. */
const nonBusiness: Own['props'] = { eur: 'ein.103' }

/** Places of the accounts the calculations look at. */
export const at = { founding: 0, additions: 1, allotted: 2, consumable: 3, shifts: 5, preservation: 6, shiftGain: 10, shiftLoss: 11, toShifts: 12, fromShifts: 13, toPreservation: 14, consumed: 15, toCapital: 16 } as const

const own: Own[] = [
  { n: at.founding, name: 'Errichtungskapital der Stiftung', like: pair('0800', '2900') },
  { n: at.additions, name: 'Zustiftungskapital', like: pair('0800', '2900') },
  { n: at.allotted, name: 'Zuführungen zum Grundstock aus eigenen Mitteln', like: pair('0800', '2900') },
  { n: at.consumable, name: 'Verbrauchsvermögen', like: pair('0840', '2920') },
  { n: at.shifts, name: 'Umschichtungsergebnisse', like: reserve },
  { n: at.preservation, name: 'Kapitalerhaltungsrücklage', like: reserve },
  { n: at.shiftGain, name: 'Gewinne aus der Umschichtung von Grundstockvermögen', like: pair('2720', '4900') },
  { n: at.shiftLoss, name: 'Verluste aus der Umschichtung von Grundstockvermögen', like: pair('2320', '6900') },
  { n: at.toShifts, name: 'Einstellung in die Umschichtungsergebnisse', like: pair('2499', '7780') },
  { n: at.fromShifts, name: 'Entnahme aus den Umschichtungsergebnissen', like: pair('2799', '7750') },
  { n: at.toPreservation, name: 'Einstellung in die Kapitalerhaltungsrücklage', like: pair('2499', '7780') },
  { n: at.toCapital, name: 'Einstellung in das Grundstockvermögen', like: pair('2499', '7780') },
  { n: at.consumed, name: 'Entnahme aus Grundstock und Verbrauchsvermögen', like: pair('2799', '7750') },
  { n: 20, name: 'Wertpapiererträge aus dem Stiftungsvermögen', like: pair('2620', '7010') },
  { n: 21, name: 'Zinsen aus dem Stiftungsvermögen', like: pair('2650', '7100') },
  { n: 22, name: 'Mieten und Pachten aus dem Stiftungsvermögen', like: pair('8105', '4105') },
  { n: 25, name: 'Förderleistungen an Einrichtungen', like: spending },
  { n: 26, name: 'Förderleistungen an Personen', like: spending },
  { n: 27, name: 'Verwaltung der Stiftung', like: spending },
  { n: 28, name: 'Kosten der Vermögensanlage', like: pair('4970', '6855') },
  { n: 30, name: 'Kirchensteuerzuweisungen', like: income, props: nonBusiness },
  { n: 31, name: 'Kollekten und Opfer', like: income, props: nonBusiness },
  { n: 32, name: 'Zuschüsse der Landeskirche oder Diözese', like: income, props: nonBusiness },
  { n: 33, name: 'Kirchgeld', like: income, props: nonBusiness },
  { n: 34, name: 'Friedhofsgebühren, hoheitlich', like: income, props: nonBusiness },
  { n: 40, name: 'Weiterleitung von Kollekten', like: spending },
  { n: 41, name: 'Zuweisungen an Gemeinden und Einrichtungen', like: spending },
]
const first: Record<ChartName, number> = { skr03: 5400, skr04: 8200 }
export const churchNr = (chart: ChartName, n: number): string => String(first[chart] + n)
export const churchAccounts = (chart: ChartName): PackAccount[] => own.map((a) => ({ nr: churchNr(chart, a.n), name: a.name, like: a.like[chart], ...(a.props ? { props: a.props } : {}) }))
