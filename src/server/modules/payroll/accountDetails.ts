import { formatDate, type IsoDate } from '../../../core/dates.ts'
import { payGaps } from '../../../core/payroll/gaps.ts'
import { absenceKinds, sickCauses } from '../../../core/payroll/kinds.ts'
import type { WageAccountRow } from '../../../core/payroll/reports.ts'
import type { Db } from '../../db.ts'
import type { Client } from '../../module.ts'
import { accidentProofs } from './accidentProof.ts'
import { absences, changes, employees, recordAt } from './service.ts'

export interface AccountDetails {
  /** Pay and hours for the accident insurance, for every carrier and class. */
  accident: WageAccountRow[]
  away: { label: string; from: IsoDate; to: IsoDate; unpaid: string }[]
}
/** What the Lohnkonto names beside the figures of the slips: the accident insurance and absences with their days (§ 8 Abs. 1 Nr. 11a and 16 BVV). */
export function accountDetails(db: Db, client: Client, year: number, employeeId: number | null = null): Map<number, AccountDetails> {
  const [first, last] = [`${year}-01-01`, `${year}-12-31`]
  const proofs = accidentProofs(db, client, year)
  const away = Map.groupBy(absences(db, client.id, employeeId ? { employeeId } : {}), (a) => a.employeeId)
  const people = employees(db, client.id, { who: 'active', date: last }).filter((e) => !employeeId || e.id === employeeId)
  return new Map(people.map((e) => {
    const accident = proofs.flatMap(({ account, people: insured }) => {
      const own = insured.flatMap((p) => p.months.filter((m) => m.id === e.id))
      return [...Map.groupBy(own, (m) => m.nr)].filter(([, list]) => list.some((m) => m.pay > 0)).flatMap(([nr, list]): WageAccountRow[] => {
        const row = (key: 'pay' | 'hours', label: string): WageAccountRow => {
          const sum = (month: string) => { const found = list.filter((m) => m.month === month); return found.length ? Math.round(found.reduce((n, m) => n + m[key], 0) * (key === 'hours' ? 100 : 1)) : null }
          const months = Array.from({ length: 12 }, (_, i) => sum(`${year}-${String(i + 1).padStart(2, '0')}`))
          return { key: `${key}${account.firm}${nr}`, label, months, total: months.reduce<number>((n, v) => n + (v ?? 0), sum('') ?? 0) }
        }
        const name = [nr || 'ohne Gefahrtarifstelle', account.classes.find((c) => c.nr === nr)?.name].filter(Boolean).join(' ')
        return [row('pay', `Unfallversicherung${account.name ? ` ${account.name}` : ''}, Entgelt ${name}`), row('hours', `Arbeitsstunden ${name}`)]
      })
    })
    const mine = away.get(e.id) ?? []
    const history = changes(db, e.id)
    const gaps = mine.length ? payGaps((day) => recordAt(history, day), mine) : []
    return [e.id, {
      accident,
      away: mine.filter((a) => a.start <= last && a.end >= first).sort((a, b) => a.start.localeCompare(b.start)).map((a) => {
        const gap = gaps.find((g) => g.from <= a.end && g.to >= a.start)
        const from = gap && (gap.from > a.start ? gap.from : a.start)
        const until = gap && gap.to < a.end ? ` bis ${formatDate(gap.to)}` : ''
        return { label: [absenceKinds[a.kind], a.kind === 'sick' && a.cause && a.cause !== 'illness' && sickCauses[a.cause]].filter(Boolean).join(', '), from: a.start, to: a.end, unpaid: from ? `ab ${formatDate(from)}${until}` : '' }
      }),
    }]
  }))
}
