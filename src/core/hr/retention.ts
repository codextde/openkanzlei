import { type IsoDate, makeDate, today, year } from '../dates.ts'

export interface Rule {
  /** leaving: the period starts when the person leaves. date: with the paper itself. */
  from: 'leaving' | 'date'
  years: number
  /** Payroll papers (§ 8 Abs. 2 BVV) stay until the year after the audit of the pension insurance has ended (§ 28f SGB IV). */
  audit: boolean
}
/** Last audit of the pension insurance (§ 28p SGB IV): the day, and the last day it covered. */
export interface Audit {
  on: IsoDate
  until: IsoDate
}
export interface Kept {
  /** Last day of the period; null while its end is open. */
  until: IsoDate | null
  /** Why the end is open: still employed, or not audited yet. */
  open: 'employed' | 'audit' | null
}

/** How long a paper stays in a personnel file. Periods end with a calendar year (§ 147 Abs. 4 AO, § 199 BGB). */
export function keptUntil(rule: Rule, date: IsoDate, left: IsoDate | null, audit: Audit | null): Kept {
  if (rule.from === 'leaving' && !left) return { until: null, open: 'employed' }
  const start = rule.from === 'leaving' && left! > date ? left! : date
  const until = makeDate(year(start) + rule.years, 12, 31)
  if (!rule.audit) return { until, open: null }
  if (!audit || audit.until < start) return { until: null, open: 'audit' }
  const audited = makeDate(year(audit.on) + 1, 12, 31)
  return { until: audited > until ? audited : until, open: null }
}
export const isDue = (kept: Kept, day: IsoDate = today()): boolean => kept.until !== null && kept.until < day
