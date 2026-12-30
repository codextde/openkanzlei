import { z } from 'zod'
import type { LocalHoliday, Place } from '../../../core/tax/deadlines.ts'
import type { State } from '../../../core/tax/est.ts'
import type { Client } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'

export const zHrSettings = z.object({
  /** Public holidays that only apply in some places. */
  local: z.array(z.enum(['assumption', 'corpusChristi', 'augsburg'])).default([]),
  /** Share of a normal day worked on 24 and 31 December. */
  eve: z.union([z.literal(0), z.literal(0.5), z.literal(1)]).default(1),
  carry: z.enum(['none', 'march', 'always']).default('march'),
  proRata: z.boolean().default(true),
  /** Calendar days ill after which a certificate is due. */
  certificateDays: z.number().int().min(0).max(3).default(3),
  /** Employees see when colleagues are away, never why. */
  teamCalendar: z.boolean().default(true),
  /** Entries for past days by the employee need approval. */
  approveTimes: z.boolean().default(true),
  /** Takes the break of the working time model when nobody clocked one. */
  autoBreak: z.boolean().default(true),
  /** Overtime: into the account, or paid with the next pay run. */
  overtime: z.enum(['account', 'pay']).default('account'),
  /** Supplements for night, Sunday and holiday go to payroll. */
  supplements: z.boolean().default(false),
  /** Branch of § 2a SchwarzArbG, for the records after § 17 MiLoG. */
  branch: z.string().max(20).nullable().default(null),
  payTrips: z.enum(['payroll', 'bank']).default('payroll'),
})
export type HrSettings = z.output<typeof zHrSettings>

export const hrSettings = (client: Client): HrSettings => clientSetting<HrSettings>(client, 'hr', zHrSettings.parse({}))
export const placeOf = (client: Client, workState?: string | null): Place => ({ state: (workState ?? client.state) as State, local: hrSettings(client).local as LocalHoliday[] })
