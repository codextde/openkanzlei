import { z } from 'zod'
import { endReasons } from '../../../core/payroll/kinds.ts'
import { retirementPhases } from '../../../core/payroll/partialRetirementKinds.ts'
import { client, zCents, zDate, zId, zMonth } from '../../module.ts'
import { earlyEnd, endEarly, retirementCases } from './partialRetirement.ts'

const zEnd = { employeeId: zId, end: zDate }

export const partialRetirementApi = {
  retirements: client('lohn:read', { month: zMonth }, (c, i) =>
    retirementCases(c.db, c.client, i.month).map(({ steps, phase, ...r }) => ({ ...r, months: steps.length, last: steps.at(-1)?.month ?? null, phase: phase ? retirementPhases[phase] : 'beendet' }))),
  retirementEnd: client('lohn:read', zEnd, (c, i) => earlyEnd(c.db, c.client, i)),
  endRetirement: client('lohn:write', { ...zEnd, reason: z.enum(Object.keys(endReasons) as [keyof typeof endReasons]), amount: zCents.positive().nullable().default(null) }, (c, i) => {
    const result = endEarly(c.db, c.client, i, c.user.id)
    c.audit('endRetirement', 'employee', i.employeeId, { end: i.end, amount: result.amount })
    return result
  }),
}
