import type { Cents } from '../../../../core/money.ts'
import { type FormAnnex, forms, rowOf } from './form.ts'
import type { OverdrawnInterest } from './interest.ts'

/** The annex SZ. Only sole traders with cash accounting hand it in; partnerships use the annexes FE. */
export function interestAnnex(r: OverdrawnInterest, year: string, formYear: string): FormAnnex {
  const { profit } = r
  const p = r.people[0]!.result
  const amounts: Record<string, Cents> = {
    'sz.5': profit.income, 'sz.6': profit.expenses, 'sz.7': profit.taxFree, 'sz.8': profit.refused, 'sz.9': profit.shares, 'sz.10': profit.change, 'sz.11': p.profit,
    'sz.12': p.withdrawals, 'sz.13': p.profit, 'sz.14': p.deposits, 'sz.15': p.year, 'sz.16': p.carried.overdrawing, 'sz.17': p.cumulated,
    'sz.18': p.withdrawals, 'sz.19': p.carried.withdrawals, 'sz.20': p.next.withdrawals, 'sz.21': p.deposits, 'sz.22': p.carried.deposits, 'sz.23': p.next.deposits, 'sz.24': p.surplus,
    'sz.25': p.flat, 'sz.26': r.open + r.correction, 'sz.27': r.correction, 'sz.28': p.allowance, 'sz.29': p.cap, 'sz.30': p.added,
  }
  return { id: 'sz', title: 'Anlage SZ', sections: forms.sz.map((s) => ({ title: s.title, rows: s.rows.map((raw) => rowOf(raw, year, formYear, amounts[raw.id] ?? 0)) })) }
}
