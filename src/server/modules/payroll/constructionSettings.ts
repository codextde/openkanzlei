import { z } from 'zod'
import { canSendToFund, type ConstructionSettings, funds, type Part, parts, regions, trades } from '../../../core/payroll/constructionRates.ts'
import { isFundAccount } from '../../../core/payroll/fundRecord.ts'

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
  filesFrom: month.optional(),
}).refine((s) => !s.filesFrom || canSendToFund(s), { error: 'Dateien gibt es nur für SOKA-BAU außerhalb Berlins.', path: ['filesFrom'] })
  .refine((s) => !s.filesFrom || s.filesFrom >= '2027-01', { error: 'Dateien gehen erst ab Januar 2027.', path: ['filesFrom'] })
  .refine((s) => !s.filesFrom || isFundAccount(s.account), { error: 'Für Dateien braucht die Betriebskontonummer acht Ziffern.', path: ['account'] })
