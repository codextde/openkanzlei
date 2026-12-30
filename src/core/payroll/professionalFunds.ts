import seed from '../../data/lohn/versorgungswerke.json' with { type: 'json' }
import type { EmployeeRecord } from './record.ts'

/** Berufsständische Versorgungseinrichtungen: doctors, lawyers, tax advisers and others who are free from the pension insurance (§ 6 Abs. 1 Satz 1 Nr. 1 SGB VI). */
export interface ProfessionalFund {
  /** Betriebsnummer. */
  id: string
  /** Its number at the ABV, part of every membership number. */
  nr: string
  name: string
  /** Stands for a membership number that is not known yet. */
  dummy: string
  /** Reasons of notices it does not want. */
  without?: string[]
  /** Takes no files. */
  off?: true
}
const seeds = seed.funds as ProfessionalFund[]
let byId = new Map<string, ProfessionalFund>()
/** Takes over the list of a newer Stammdatendatei; without one that the program came with. */
export function useFunds(list: ProfessionalFund[] = []): void {
  byId = new Map((list.length ? list : seeds).map((f) => [f.id, f]))
}
useFunds()
export const fundList = (): ProfessionalFund[] => [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'))
export const fundOf = (id: string | null | undefined): ProfessionalFund | null => (id ? (byId.get(id) ?? null) : null)

/** Membership number without blanks. */
export const memberNumber = (e: Pick<EmployeeRecord, 'pensionFundNumber'>): string => (e.pensionFundNumber ?? '').replace(/\s/g, '').toUpperCase()
/** Five to seventeen signs; the last four are the number of the fund and a check digit (ABV-Rundschreiben Meldeverfahren, 1.2). */
export const isMemberNumber = (fund: ProfessionalFund, number: string): boolean => /^.{1,13}\d{4}$/.test(number) && number.length > 4 && number.slice(-4, -1) === fund.nr
/** Free from the pension insurance for a professional fund: it gets the notices and the monthly report as well (§ 28a Abs. 10 and 11 SGB IV). */
export const inProfessionalFund = (e: Pick<EmployeeRecord, 'pensionFund' | 'pensionFundOffice' | 'personGroup' | 'contributionGroup'>): boolean => (e.pensionFund > 0 || Boolean(e.pensionFundOffice)) && !['', '110'].includes(e.personGroup) && e.contributionGroup[1] === '0'
