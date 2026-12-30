import type { IsoDate } from '../dates.ts'
import { weekHours } from './kinds.ts'
import { retirementPhase } from './partialRetirement.ts'
import type { EmployeeRecord } from './record.ts'

interface Entry {
  id: number
  validFrom: IsoDate
  patch: Partial<EmployeeRecord>
  note: string | null
}

/** What an agreement does to the master data on a day (circular of 02.11.2010, 3.3 and 5.4). */
function follows(e: EmployeeRecord, day: IsoDate, end: IsoDate | null): Partial<EmployeeRecord> {
  const p = e.partialRetirement
  const phase = retirementPhase(e, day.slice(0, 7))
  if (!p || !phase) return {}
  const hours = weekHours(e)
  return {
    personGroup: '103',
    // Without a claim to sick pay the reduced rate applies, unless another job follows.
    ...(phase === 'leave' && !p.further && e.contributionGroup.startsWith('1') ? { contributionGroup: `3${e.contributionGroup.slice(1)}` } : {}),
    // No work, no leave (BAG 24.09.2019, 9 AZR 481/18).
    ...(phase === 'leave' ? { week: e.week.map(() => 0), vacationDays: 0 } : phase === 'continuous' && hours > p.hours / 2 ? { week: e.week.map((h) => (h * p.hours) / 2 / hours) } : {}),
    // The employment ends with the agreement, unless somebody typed in another day.
    ...(end ? {} : { end: p.end, endReason: 'retirement' as const }),
  }
}

/** Master data with what follows from partial retirement: its start and the leave phase become changes of their own. */
export function withRetirement<C extends Entry>(list: C[]): (C & { derived?: true })[] {
  if (!list.some((c) => c.patch.partialRetirement)) return list
  const { end = null } = Object.assign({}, ...list.map((c) => c.patch)) as Partial<EmployeeRecord>
  const result: (C & { derived?: true })[] = []
  let stored = {} as EmployeeRecord
  let now = {} as EmployeeRecord
  list.forEach((c, n) => {
    stored = { ...stored, ...c.patch }
    const until = list[n + 1]?.validFrom ?? '9999-12-31'
    const p = stored.partialRetirement
    const switches = [p?.start, p?.leave].filter((d): d is IsoDate => Boolean(d) && d! > c.validFrom && d! < until).sort()
    for (const day of [c.validFrom, ...switches]) {
      const target = { ...stored, ...follows(stored, day, end) }
      const own = day === c.validFrom ? Object.keys(c.patch) : []
      const patch = Object.fromEntries(Object.entries(target).filter(([k, v]) => own.includes(k) || JSON.stringify(v) !== JSON.stringify(now[k as keyof EmployeeRecord])))
      now = target
      if (own.length) result.push({ ...c, patch })
      else if (Object.keys(patch).length) result.push({ ...c, id: 0, validFrom: day, patch, note: day === p!.leave ? 'Altersteilzeit: Beginn der Freistellung' : 'Altersteilzeit: Beginn', derived: true })
    }
  })
  return result
}
