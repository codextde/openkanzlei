import { today, year as yearOf } from '~/core/dates.ts'
import type { ChargeKind } from '~/server/modules/charges/kinds.ts'
import type { ChargeInput } from '~/server/modules/charges/report.ts'
import type { Paid } from './Rows.tsx'

/** What is typed so far: every field may still be empty. */
export interface Draft {
  kind: ChargeKind
  taxYear: number
  farming: boolean
  advised: boolean
  cash: boolean
  of: 'annual' | 'base' | 'income' | 'event' | 'periodic'
  amount: number | null
  tax: number | null
  credited: number | null
  income: number | null
  prepayments: number | null
  /** Start: due day, day of the evasion, objection or lawsuit. */
  due: string | null
  start: string | null
  end: string | null
  filed: string | null
  effective: string | null
  ordered: string | null
  extended: string | null
  requested: string | null
  payments: Paid[]
  steps: { effective: string | null; target: number | null; special: { amount: number | null; arose: number | null }[] }[]
}

export const emptyDraft = (kind: ChargeKind): Draft => ({
  kind, taxYear: yearOf(today()) - 2, farming: false, advised: true, cash: false, of: 'annual', amount: null, tax: null, credited: null, income: null, prepayments: null, due: null, start: null, end: null, filed: null, effective: null, ordered: null, extended: null, requested: null,
  payments: kind === 'full' || kind === 'latePayment' ? [] : [{ date: null, amount: null }], steps: [{ effective: null, target: null, special: [] }],
})

export function draftOf(i: ChargeInput): Draft {
  const base = emptyDraft(i.kind)
  switch (i.kind) {
    case 'latePayment': return { ...base, amount: i.amount, due: i.due, filed: i.filed, payments: i.payments, cash: i.cash }
    case 'full': return { ...base, taxYear: i.taxYear, farming: i.farming, prepayments: i.prepayments, payments: i.payments, steps: i.steps }
    case 'lateFee': return { ...base, ...i }
    case 'deferral': return { ...base, due: i.due, payments: i.instalments, credited: i.credited }
    case 'evasion': return { ...base, start: i.start, payments: i.instalments, credited: i.credited }
    case 'litigation': return { ...base, start: i.pending, end: i.refunded, payments: i.payments, credited: i.credited }
    case 'suspension': return { ...base, amount: i.amount, start: i.objection, due: i.due, effective: i.effectiveFrom, end: i.end, credited: i.credited }
  }
}

/** null while something needed is missing; rows without date and amount are left out. */
export function inputOf(d: Draft): ChargeInput | null {
  const filled = d.payments.filter((p) => p.date || p.amount)
  if (filled.some((p) => !p.date || !p.amount)) return null
  const payments = filled.map((p) => ({ date: p.date!, amount: p.amount! }))
  const credited = d.credited ?? 0
  switch (d.kind) {
    case 'latePayment': return d.amount && d.due ? { kind: d.kind, amount: d.amount, due: d.due, filed: d.filed, payments, asOf: payments.map((p) => p.date).concat(today()).sort().at(-1)!, cash: d.cash } : null
    case 'full': {
      if (d.steps.some((s) => !s.effective || s.target === null || s.special.some((x) => x.amount === null || !x.arose))) return null
      const steps = d.steps.map((s) => ({ effective: s.effective!, target: s.target!, special: s.special.map((x) => ({ amount: x.amount!, arose: x.arose! })) }))
      return { kind: d.kind, taxYear: d.taxYear, farming: d.farming, prepayments: d.prepayments ?? 0, payments, steps: steps.sort((a, b) => a.effective.localeCompare(b.effective)) }
    }
    case 'lateFee': {
      const yearly = d.of === 'annual' || d.of === 'base' || d.of === 'income'
      if ((!d.filed && !d.effective) || (!yearly && !d.due)) return null
      return { kind: d.kind, of: d.of, taxYear: d.taxYear, advised: d.advised, farming: d.farming, due: d.due, ordered: d.ordered, extended: d.extended, requested: d.requested, filed: d.filed, effective: d.effective, tax: d.tax ?? 0, credited, income: d.income ?? 0 }
    }
    case 'deferral': return d.due && payments.length ? { kind: d.kind, due: d.due, instalments: payments, credited } : null
    case 'evasion': return d.start && payments.length ? { kind: d.kind, start: d.start, instalments: payments, credited } : null
    case 'litigation': return d.start && d.end && payments.length ? { kind: d.kind, pending: d.start, refunded: d.end, payments, credited } : null
    case 'suspension': return d.amount && d.start && d.due && d.end ? { kind: d.kind, amount: d.amount, objection: d.start, due: d.due, effectiveFrom: d.effective, end: d.end, credited } : null
  }
}
