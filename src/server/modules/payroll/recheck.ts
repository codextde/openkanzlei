import { z } from 'zod'
import pkg from '../../../../package.json' with { type: 'json' }
import { hasRates } from '../../../core/payroll/params.ts'
import type { Slip } from '../../../core/payroll/slip.ts'
import type { Db } from '../../db.ts'
import { AppError, type Client, client, zId, zMonth } from '../../module.ts'
import { clientSetting } from '../clients/index.ts'
import { shared } from './compute.ts'
import { ratesChanged } from './masterData.ts'
import { change, computeRun, keepProgram, lastLocked, nameOf, nextMonth, type Result } from './run.ts'
import { employees, recalcFrom } from './service.ts'

/** Has the program, or a rate of a closed month, changed since the closed months were last compared? */
export function isUpdated(db: Db, c: Client): boolean {
  const last = lastLocked(db, c.id)
  if (!last) return false
  const compared = clientSetting(c, 'payrollProgram', { version: '', at: '' })
  const rates = ratesChanged(db)
  return compared.version !== pkg.version || (rates !== null && rates.at > compared.at && rates.month <= last)
}

/** What each insurer gets. */
const dues = (s: Slip | null) => Map.groupBy(s?.sv.lines ?? [], (l) => l.insurer ?? s!.sv.insurer)
/** Does anybody get or pay another amount? Not when a cent only moves between two contributions of one insurer. */
const matters = (r: Result): boolean => {
  const [now, then] = [dues(r.slip), dues(r.before)]
  const sum = (list?: { gesamt: number }[]) => (list ?? []).reduce((n, l) => n + l.gesamt, 0)
  return Object.values(change(r)).some(Boolean) || [...now.keys(), ...then.keys()].some((id) => sum(now.get(id)) !== sum(then.get(id)))
}

/** Closed months that come out differently today. Those that are waiting for a correction anyway are left out. */
function differences(db: Db, c: Client, from: string) {
  const last = lastLocked(db, c.id)
  if (!last) return []
  const all = shared(db, c)
  const people = employees(db, c.id, { date: '9999-12-31', who: 'active' })
  const marks = new Map(people.map((e) => [e.id, [{ month: from, reason: '' }]]))
  const next = nextMonth(last)
  const results = hasRates(next) ? computeRun(db, c, next, false, { ...all, marks }) : computeRun(db, c, last, true, { ...all, marks })
  const waiting = (id: number) => all.marks.get(id)?.[0]?.month ?? '9999-12'
  return people.flatMap((e) => {
    const months = results.filter((r) => r.employeeId === e.id && r.month <= last && r.month < waiting(e.id) && matters(r)).map((r) => ({ month: r.month, ...change(r) }))
    return months.length ? [{ employeeId: e.id, name: nameOf(e), months }] : []
  })
}

export const recheckApi = {
  /** What a new calculation of the closed months would change. Nothing is stored. */
  recheck: client('lohn:read', { from: zMonth }, (c, i) => ({ people: differences(c.db, c.client, i.from), first: shared(c.db, c.client).lockedMonths[0] ?? null })),
  /** The chosen people are calculated again with the next run; an empty list leaves the closed months as they are. */
  finishRecheck: client('lohn:write', { from: zMonth, employeeIds: z.array(zId).max(5000) }, (c, i) => {
    const people = i.employeeIds.length ? differences(c.db, c.client, i.from) : []
    c.db.tx(() => {
      for (const id of i.employeeIds) {
        const person = people.find((p) => p.employeeId === id)
        if (!person) throw new AppError('Bei einer Person hat sich inzwischen etwas geändert. Bitte noch einmal prüfen.')
        recalcFrom(c.db, c.clientId, id, `${person.months[0]!.month}-01`, 'Nachrechnung nach einer Aktualisierung')
      }
      keepProgram(c.db, c.clientId)
    })
    c.audit('recheck', 'payRun', null, i)
  }),
}
