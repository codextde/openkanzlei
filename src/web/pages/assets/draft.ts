import { type BookPlan, lowValueOptions } from '~/core/assets/depreciation.ts'
import { fiscalCalendar, type FiscalPeriod } from '~/core/assets/years.ts'
import type { Detail } from './parts.tsx'

export type PlanDraft = Omit<BookPlan, 'takeover'> & { takeover?: { value: number; monthsLeft?: number }; model?: 'revaluation' }
/** What the form edits; the server fills in what is missing. */
export interface AssetDraft {
  number: string
  name: string
  account: string
  type: Detail['asset']['type']
  acquired: string
  cost: number
  takeoverDate: string | null
  cost1: string | null
  cost2: string | null
  costSplit: { cost1: string; share: number }[]
  location: string | null
  serial: string | null
  supplier: string | null
  documentNo: string | null
  documentId: number | null
  pictureId: number | null
  afaNo: string | null
  quantity: number
  insured: number | null
  condition: string | null
  notes: string | null
  plans: { hgb?: PlanDraft; tax?: PlanDraft; calc?: PlanDraft; ifrs?: PlanDraft; own1?: PlanDraft; own2?: PlanDraft }
}

export const emptyAsset = (main: 'hgb' | 'tax', date: string): AssetDraft => ({
  number: '', name: '', account: '', type: 'movable', acquired: date, cost: 0, takeoverDate: null, cost1: null, cost2: null, costSplit: [], location: null, serial: null, supplier: null, documentNo: null, documentId: null, pictureId: null, afaNo: null,
  quantity: 1, insured: null, condition: null, notes: null, plans: { [main]: { method: { kind: 'linear', months: 120 } } },
})
export function draftOf(asset: Detail['asset']): AssetDraft {
  const { number, name, account, type, acquired, cost, takeoverDate, cost1, cost2, costSplit, location, serial, supplier, documentNo, documentId, pictureId, afaNo, quantity, insured, condition, notes, plans } = asset
  return { number, name, account, type, acquired, cost, takeoverDate, cost1, cost2, costSplit, location, serial, supplier, documentNo, documentId, pictureId, afaNo, quantity, insured, condition, notes, plans }
}

/** Movable things up to 800 euro may be written off at once (§ 6 Abs. 2 EStG). */
export const lowValue = (asset: AssetDraft): boolean => asset.type === 'movable' && asset.cost > 0 && !asset.takeoverDate && lowValueOptions(asset.cost).some((o) => o === 'immediate' || o === 'expense')

/** The fiscal year a day falls into and the eleven after it, as many as § 7h and § 7i EStG run. */
export function yearsFrom(date: string, known: { start: string; end: string }[]): FiscalPeriod[] {
  const calendar = fiscalCalendar(known)
  return Array.from({ length: 12 }, (_, n) => calendar.shift(calendar.at(date), n))
}
