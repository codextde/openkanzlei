import { z } from 'zod'
import { type ConstructionSettings, funds, type Part, parts, regions, trades } from '../../../core/payroll/constructionRates.ts'

const month = z.string().regex(/^(\d{4}-(0[1-9]|1[0-2]))?$/, 'Der Monat hat die Form 2026-07')
export const zConstructionSettings: z.ZodType<ConstructionSettings, ConstructionSettings> = z.object({
  fund: z.enum(Object.keys(funds) as [ConstructionSettings['fund']]),
  region: z.enum(Object.keys(regions) as [ConstructionSettings['region']]),
  account: z.string().trim().max(20),
  from: month,
  levy: z.boolean(),
  levyByEmployer: z.boolean(),
  rates: z.array(z.object({ from: month.refine((m) => m !== '', 'Der Monat fehlt'), part: z.enum(Object.keys(parts) as [Part]), percent: z.number().min(0).max(50) })).max(40),
  iban: z.string().trim().max(34),
  levyIban: z.string().trim().max(34),
  debit: z.boolean(),
  trade: z.string().refine((t) => t === '' || t in trades, 'Diese Branche gibt es nicht'),
})
