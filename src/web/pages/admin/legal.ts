import { taxDuties } from '~/core/tax/legalForms.ts'
import type { Client, LegalForm } from '~/server/module.ts'

export const legalForms: Record<LegalForm, string> = {
  einzelunternehmen: 'Einzelunternehmen', freiberufler: 'Freiberufler', gbr: 'GbR', ohg: 'OHG', kg: 'KG', gmbh_co_kg: 'GmbH & Co. KG', partg: 'Partnerschaftsgesellschaft', gmbh: 'GmbH', ug: 'UG (haftungsbeschränkt)', ag: 'AG', eg: 'eG', verein: 'Verein', stiftung: 'Stiftung', kommune: 'Kommune, öffentliche Körperschaft', bga: 'Betrieb gewerblicher Art', privat: 'Privatperson',
}
export const profitMethods = { bilanz: 'Bilanz', euer: 'Einnahmenüberschussrechnung' } as const
export const vatMethods = { soll: 'Soll, nach vereinbarten Entgelten', ist: 'Ist, nach vereinnahmten Entgelten', none: 'keine Umsatzsteuer' } as const
export const vatPeriods = { month: 'monatlich', quarter: 'vierteljährlich', year: 'nur Jahreserklärung', none: 'keine' } as const
export const charts = { skr03: 'SKR03', skr04: 'SKR04' } as const

type Basis = Pick<Client, 'profitMethod' | 'vatMethod' | 'vatPeriod'>

/** Merchants and corporations keep books (§§ 238, 241a HGB, § 5b EStG); the others usually write an EÜR (§ 4 Abs. 3 EStG). */
export function defaultsFor(form: LegalForm): Basis {
  if (form === 'privat') return { profitMethod: 'euer', vatMethod: 'none', vatPeriod: 'none' }
  if (form === 'kommune' || form === 'bga') return { profitMethod: 'bilanz', vatMethod: 'none', vatPeriod: 'none' }
  if (['gmbh', 'ug', 'ag', 'eg', 'ohg', 'kg', 'gmbh_co_kg'].includes(form)) return { profitMethod: 'bilanz', vatMethod: 'soll', vatPeriod: 'month' }
  return { profitMethod: 'euer', vatMethod: form === 'freiberufler' || form === 'partg' ? 'ist' : 'soll', vatPeriod: 'quarter' }
}

/** § 18 Abs. 2 UStG: monthly above 9,000 € of tax in the year before, none up to 2,000 €, otherwise by quarter. Cents. */
export const periodFor = (taxLastYear: number): Client['vatPeriod'] => (taxLastYear > 900_000 ? 'month' : taxLastYear > 200_000 ? 'quarter' : 'year')

export const paysTradeTax = (form: LegalForm) => taxDuties[form].trade !== 'never'
export const inRegister = (form: LegalForm) => !['freiberufler', 'privat', 'kommune'].includes(form)
