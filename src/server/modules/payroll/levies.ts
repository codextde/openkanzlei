import { endOfMonth } from '../../../core/dates.ts'
import { percentOf, round } from '../../../core/money.ts'
import { monthDays } from '../../../core/payroll/month.ts'
import { insurerName, MINIJOB_CENTER } from '../../../core/payroll/params.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { effective } from './effective.ts'
import { nameOf } from './run.ts'
import { absences, employees } from './service.ts'
import { levyRates, payrollSettings, ratesFor } from './settings.ts'

/** Refund claim against the insurer under the AAG. */
export interface LevyClaim {
  employeeId: number
  name: string
  insurer: string
  insurerId: string
  month: string
  kind: 'U1' | 'U2'
  reason: string
  from: string
  to: string
  days: number
  pay: number
  percent: number
  refund: number
  /** The employer's contributions in the pay. */
  shares: number
}

/** Continued pay during sickness (U1) and costs of maternity (U2) of a year, month by month. */
export function levyClaims(db: Db, client: Client, year: number): LevyClaim[] {
  const settings = payrollSettings(client)
  const slips = effective(db, client.id, `${year}-01`, `${year}-12`)
  const list: LevyClaim[] = []
  for (const e of employees(db, client.id, { who: 'active', date: `${year}-12-31` })) {
    const own = absences(db, client.id, { employeeId: e.id })
    for (const [month, s] of slips.get(e.id) ?? []) {
      const insurer = ratesFor(s.person, month)
      if (!insurer) continue
      const base = { employeeId: e.id, name: nameOf(e), insurer: s.person.personGroup === '109' ? 'Minijob-Zentrale' : insurerName(insurer.id || MINIJOB_CENTER), insurerId: insurer.id || MINIJOB_CENTER, month, shares: 0 }
      const days = monthDays({ start: s.person.start, end: s.person.end, week: e.week }, month, own)
      const rate = levyRates(settings, insurer)
      if (rate && days.sick.workdays && days.paidWorkdays) {
        // Continued pay: regular pay without one-time pay, for the sick working days.
        const pay = round((Math.min(s.sv.regular, s.sv.counted.rvAlv) * days.sick.workdays) / days.paidWorkdays)
        list.push({ ...base, kind: 'U1', reason: 'Entgeltfortzahlung bei Krankheit', from: days.sick.from!, to: days.sick.to!, days: days.sick.workdays, pay, percent: rate.erstattung, refund: percentOf(pay, rate.erstattung) })
      }
      for (const l of s.lines) {
        if (l.nr !== '6020' && l.nr !== '1083') continue
        // For pay during a ban on work the insurer also refunds the employer's contributions.
        const share = l.nr === '1083' && s.sv.regular ? round((s.sv.employer * l.amount) / Math.max(1, s.sv.regular + s.sv.once.total)) : 0
        const from = l.nr === '6020' ? days.maternity.from : `${month}-01`
        const to = l.nr === '6020' ? days.maternity.to : endOfMonth(`${month}-01`)
        list.push({ ...base, kind: 'U2', reason: l.nr === '6020' ? 'Zuschuss zum Mutterschaftsgeld' : 'Mutterschutzlohn bei Beschäftigungsverbot', from: from ?? `${month}-01`, to: to ?? endOfMonth(`${month}-01`), days: l.nr === '6020' ? days.maternity.calendar : days.workdays, pay: l.amount + share, percent: 100, refund: l.amount + share, shares: share })
      }
    }
  }
  return list.sort((a, b) => b.month.localeCompare(a.month) || a.name.localeCompare(b.name, 'de'))
}
