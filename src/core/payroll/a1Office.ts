import { insurerName, MINIJOB_CENTER, receivingOffice } from './params.ts'
import type { EmployeeRecord } from './record.ts'
import { pensionReceiver } from './svBuild.ts'

/** Who takes the applications for work abroad (Gemeinsame Grundsätze A1, 2.1, 2.2 and 2.4). The numbers stand in the list of the certificates of the ITSG and in Anlage 5 of the Gemeinsame Grundsätze Technik. */
export const dvkaReceiver = '93121302'
export const fundReceiver = '17625773'
export const a1Offices: Record<string, string> = { [dvkaReceiver]: 'GKV-Spitzenverband, DVKA in Bonn', [fundReceiver]: 'Datenservice für berufsständische Versorgungseinrichtungen', [pensionReceiver]: 'Deutsche Rentenversicherung' }

/** Insured in the statutory health insurance, in whatever way: compulsory, voluntary, through the family, as a student. */
export function statutory(e: EmployeeRecord): boolean {
  if (e.healthCover) return e.healthCover === 'statutory'
  if (e.official) return e.official.health === 'voluntary'
  if (/^[1-9]/.test(e.contributionGroup) || e.voluntary?.selfPays) return true
  return ['106', '110'].includes(e.personGroup) && e.insurer !== null && !e.privateHealth
}
export const ownInsurer = (e: EmployeeRecord): string | null => (e.insurer && e.insurer !== MINIJOB_CENTER ? e.insurer : null)

/** Office for an A1 application other than those of the DVKA; `gap`: what decides about it and is missing. */
export function a1Office(e: EmployeeRecord): { receiver: string; name: string; gap: string | null } {
  if (statutory(e)) {
    const insurer = ownInsurer(e)
    return insurer ? { receiver: receivingOffice(insurer), name: insurerName(insurer), gap: null } : { receiver: '', name: '', gap: 'Krankenkasse des Mitarbeiters, die Minijob-Zentrale nimmt den Antrag nicht an' }
  }
  if (e.personGroup === '110' && !e.healthCover) return { receiver: '', name: '', gap: 'Gesetzlich oder privat krankenversichert' }
  const receiver = e.pensionFund > 0 ? fundReceiver : pensionReceiver
  return { receiver, name: a1Offices[receiver]!, gap: null }
}
