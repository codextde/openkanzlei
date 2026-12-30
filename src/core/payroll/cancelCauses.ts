import type { RequestKindName } from './requestKinds.ts'

/** Why an application that is out is withdrawn. Only the DVKA asks for a reason (Stornogrund in the schemas); `again`: a new application with the right data has to follow. */
export interface CancelCause {
  text: string
  again: boolean
}
const cause = (text: string, again = true): CancelCause => ({ text, again })
const shorter = 'Der Zeitraum verkürzt sich:'
const common = { '5': cause('Es ist eine Entsendung, dieser Antrag ist nicht nötig', false), '6': cause('Die Angaben waren fehlerhaft'), '8': cause('Eine weitere Erwerbstätigkeit ist dazugekommen'), '9': cause('Der Einsatz findet nicht statt', false) }
const several = { '1': cause(`${shorter} nicht mehr im Ausland tätig`), '3': cause(`${shorter} nicht mehr bei diesem Arbeitgeber beschäftigt`), '7': cause('Der Lebensmittelpunkt liegt nicht länger in Deutschland'), ...common }
/** Without an entry an application is withdrawn without a reason. */
export const cancelCauses: Partial<Record<RequestKindName, Record<string, CancelCause>>> = {
  exception: { '1': cause(`${shorter} nicht mehr im Ausland tätig`), '2': cause(`${shorter} weiter im Ausland tätig, die Vereinbarung ist aber nicht mehr gewünscht`), '4': cause('Tätig in mehreren Staaten, eine Ausnahmevereinbarung ist nicht nötig', false), ...common },
  a1Several: several, a1Global: several,
  a1Crew: { '1': several['1'], '3': several['3'], ...common },
  svaException: { '1': cause(`${shorter} nicht mehr im Ausland tätig`), '2': cause(`${shorter} weiter im Ausland tätig, die Vereinbarung ist aber nicht mehr gewünscht`), ...common },
}
