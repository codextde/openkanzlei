import { z } from 'zod'
import { type RequestKindName, requestKinds } from '../../../core/payroll/requestKinds.ts'
import { getClient } from '../../access.ts'
import { AppError, client, zCents, zDate, zId, zMonth } from '../../module.ts'
import { removeRequest, requestsPage, saveRequest, submitRequests } from './requests.ts'
import { employee, recalcFrom } from './service.ts'

const zKind = z.enum([...(Object.keys(requestKinds) as RequestKindName[]), 'pension'])
const zAnswers = z.record(z.string().max(30), z.union([z.string().trim().max(200), z.number(), z.boolean(), z.null()])).refine((a) => Object.keys(a).length <= 40)

export const requestsApi = {
  /** Certificates in single cases: sick pay, maternity, several jobs, Elterngeld, A1. */
  requests: client('lohn:read', {}, (c) => requestsPage(c.db, getClient(c.db, c.clientId))),
  saveRequest: client('lohn:write', { id: zId.optional(), employeeId: zId, kind: zKind, start: zDate, end: zDate, data: zAnswers }, (c, i) => {
    const id = saveRequest(c.db, getClient(c.db, c.clientId), i, c.user.id)
    c.audit(i.id === undefined ? 'create' : 'update', 'payRequest', id, { kind: i.kind, employeeId: i.employeeId })
    return id
  }),
  removeRequest: client('lohn:write', { id: zId }, (c, i) => {
    removeRequest(c.db, getClient(c.db, c.clientId), i.id)
    c.audit('delete', 'payRequest', i.id)
  }),
  /** The pension insurance does not need the notice (reason 57) after all. */
  removeAsked: client('lohn:write', { noticeId: zId }, (c, i) => {
    const row = c.db.one<{ employeeId: number; end: string }>("SELECT employeeId, json_extract(data, '$.end') AS \"end\" FROM payNotices WHERE id = ? AND clientId = ? AND reason = '57' AND state = 'open'", [i.noticeId, c.clientId])
    if (!row) throw new AppError('Diese Meldung ist schon abgegeben.')
    c.db.run("DELETE FROM payRequests WHERE clientId = ? AND employeeId = ? AND kind = 'pension' AND \"end\" = ?", [c.clientId, row.employeeId, row.end])
    c.audit('delete', 'payRequest', i.noticeId, { kind: 'pension' })
  }),
  submitRequests: client('lohn:commit', { ids: z.array(zId).min(1).max(200), date: zDate, ticket: z.string().trim().max(60).nullable() }, (c, i) => {
    submitRequests(c.db, getClient(c.db, c.clientId), i.ids, { date: i.date, ticket: i.ticket, userId: c.user.id })
    for (const id of i.ids) c.audit('submit', 'payRequest', id, { date: i.date, ticket: i.ticket })
  }),
  /** Several jobs: totals the health insurer reported back for a month (§ 26 Abs. 4 SGB IV). */
  saveInsurerAnswer: client('lohn:write', { employeeId: zId, month: zMonth, totalKv: zCents.min(0).nullable(), totalRv: zCents.min(0).nullable(), onceKv: zCents.min(0).nullable(), onceRv: zCents.min(0).nullable(), otherOnce: zCents.min(0) }, (c, { employeeId, month, ...data }) => {
    employee(c.db, c.clientId, employeeId)
    const { totalKv, totalRv, onceKv, onceRv, otherOnce } = data
    const empty = totalKv === null && totalRv === null && onceKv === null && onceRv === null && otherOnce === 0
    if (empty) c.db.run('DELETE FROM payInsurerAnswers WHERE employeeId = ? AND month = ?', [employeeId, month])
    else c.db.run('INSERT INTO payInsurerAnswers (employeeId, clientId, month, data) VALUES (?, ?, ?, ?) ON CONFLICT (employeeId, month) DO UPDATE SET data = excluded.data', [employeeId, c.clientId, month, JSON.stringify({ totalKv, totalRv, onceKv, onceRv, otherOnce })])
    recalcFrom(c.db, c.clientId, employeeId, `${month}-01`, 'Rückmeldung der Krankenkasse')
    c.audit('update', 'payInsurerAnswer', employeeId, { month })
  }),
}
