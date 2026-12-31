import { z } from 'zod'
import { rvg, type RvgInput, type RvgResult } from '../../../core/fees/rvg.ts'
import type { FeeSource } from '../../../core/legal/assessment.ts'
import type { CostRiskInput } from '../../../core/legal/costs.ts'
import { frameAreas, frameFees, type FrameInput, frameStages } from '../../../core/legal/frameFees.ts'
import { zCents } from '../../module.ts'
import { readRow } from '../../rows.ts'

export interface FeeRow {
  id: number
  matterId: number
  kind: 'rvg' | 'risk' | 'frame'
  title: string
  input: string
  invoiceId: number | null
  createdAt: string
}
const value = zCents.positive('Wert fehlt').max(3_000_000_000)
const amount = zCents.nonnegative().max(1e12)
const expenses = { pages: z.number().int().min(0).max(100_000).optional(), colourPages: z.number().int().min(0).max(100_000).optional(), files: z.number().int().min(0).max(1000).optional(), km: z.number().min(0).max(100_000).optional(), hours: z.number().min(0).max(24).optional(), abroad: z.boolean().optional(), amount: amount.optional() }
export const zRvg = z.object({
  value, clients: z.number().int().min(1).max(50).optional(), vatPercent: z.number().min(0).max(30).optional(), earlier: z.object({ rate: z.number().min(0).max(10), value: value.optional() }).optional(),
  positions: z.array(z.object({ no: z.number().int().min(1000).max(7999), rate: z.number().min(0).max(10).optional(), value: value.optional(), plan: z.boolean().optional(), ...expenses })).min(1, 'Bitte mindestens eine Gebühr wählen').max(40),
}) satisfies z.ZodType<RvgInput>
export const zFrame = z.object({
  area: z.enum(Object.keys(frameAreas) as [keyof typeof frameAreas]), appointed: z.boolean(), clients: z.number().int().min(1).max(50), vatPercent: z.number().min(0).max(30), earlier: amount.optional(),
  positions: z.array(z.object({ no: z.number().int().min(1000).max(7999), stage: z.enum(Object.keys(frameStages) as [string]).optional(), extra: z.boolean().optional(), days: z.number().int().min(1).max(500).optional(), of: z.number().int().optional(), written: z.boolean().optional(), value: value.optional(), ...expenses })).min(1, 'Bitte mindestens eine Gebühr wählen').max(60),
}) satisfies z.ZodType<FrameInput>
export const zRisk = z.object({
  value, value2: value.nullable().optional(), value3: value.nullable().optional(), preCourt: z.number().min(0).max(2.5), settlement: z.boolean(), vatOwn: z.number().min(0).max(30), vatOther: z.number().min(0).max(30), clients: z.number().int().min(1).max(50), opponents: z.number().int().min(1).max(50), evidence: amount, labour: z.boolean(),
}) satisfies z.ZodType<CostRiskInput>
/** The calculation behind a row; none for the cost risk. */
export const sourceOf = (row: Pick<FeeRow, 'kind' | 'input'>): FeeSource | null => (row.kind === 'risk' ? null : ({ kind: row.kind, input: readRow('Gebührenrechnung', row, (r) => JSON.parse(r.input)) } as FeeSource))
export const feesOf = (s: FeeSource, vatPercent = s.input.vatPercent): RvgResult => (s.kind === 'rvg' ? rvg({ ...s.input, vatPercent }) : frameFees({ ...s.input, vatPercent: vatPercent ?? 0 }))
