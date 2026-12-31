import { endOfMonth, type IsoDate } from '../../../core/dates.ts'
import { isCasual } from '../../../core/payroll/casual.ts'
import type { MonthlyPay } from '../../../core/payroll/deuev.ts'
import { ownPay } from '../../../core/payroll/jobs.ts'
import { inBranch, type SvYear, svParams } from '../../../core/payroll/sv.ts'
import type { Case } from './compute.ts'

/** Pay of this job in the months an insurer has asked for, up to the ceilings but not shared with other jobs (GemRS Meldeverfahren, 1.1.5.1). */
export function monthlyPay(person: Case, from: IsoDate, to: IsoDate, asked: IsoDate): MonthlyPay[] {
  return [...person.known.keys()].filter((m) => m >= from.slice(0, 7) && m <= to.slice(0, 7)).sort().map((m) => {
    const year = Number(m.slice(0, 4))
    const slips = [...person.known].filter(([x]) => x.startsWith(`${year}-`) && x <= m).sort(([x], [y]) => x.localeCompare(y)).map(([, k]) => k.slip)
      // Unständig Beschäftigte have the ceiling of the whole month.
      .map((s) => (isCasual(s.person) ? { ...s, days: { ...s.days, sv: 30 } } : s))
    const own = ownPay(slips, person.year(year, '0000'), svParams(year as SvYear))
    const e = person.record(m)
    const insured = (at: number) => /[1-9]/.test(e.contributionGroup[at]!)
    const { days } = person.known.get(m)!.slip
    const [first, last] = isCasual(e) ? [days.from, days.to] : [`${m}-01`, endOfMonth(`${m}-01`)]
    return {
      from: e.start > first ? e.start : first, to: e.end && e.end < last ? e.end : last, asked, days: days.sv,
      health: insured(0) ? inBranch(own.regular, 'kv') : 0, pension: insured(1) ? inBranch(own.regular, 'rvAlv') : 0, unemployment: insured(2) ? inBranch(own.regular, 'alv') : 0, once: inBranch(own.once, 'rvAlv'),
    }
  })
}
