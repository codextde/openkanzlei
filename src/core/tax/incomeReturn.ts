import type { LegalForm } from '../../server/module.ts'
import { taxDuties } from './legalForms.ts'

/** The yearly return on the profit, by legal form. */
export const incomeReturn = (form: LegalForm): 'est' | 'kst' | 'fest' | null => taxDuties[form].income
