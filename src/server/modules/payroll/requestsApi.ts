import { z } from 'zod'
import { type Answers, type RequestKindName, requestKinds } from '../../../core/payroll/requestKinds.ts'
import { getClient } from '../../access.ts'
import type { Db } from '../../db.ts'
import { AppError, client, zCents, zDate, zId, zMonth } from '../../module.ts'
import { cancelRequest } from './requestCancel.ts'
import { correctRequest, keepRequest } from './requestChanges.ts'
import { listRequests, removeRequest, requestsPage, saveInsurerAnswer, saveRequest, submitRequests } from './requests.ts'
import { employee } from './service.ts'

const zKind = z.enum([...(Object.keys(requestKinds) as RequestKindName[]), 'pension'])
const zAnswer = z.union([z.string().trim().max(1000), z.number(), z.boolean(), z.null()])
/** Lists in lists: the places of work of each employer. */
export const zAnswers: z.ZodType<Answers> = z.lazy(() => z.record(z.string().max(30), z.union([zAnswer, z.array(zAnswers).max(60)])).refine((a) => Object.keys(a).length <= 60))

const changesOf = (db: Db, clientId: number, id: number) => {
  const { changed } = listRequests(db, getClient(db, clientId)).find((r) => r.id === id) ?? {}
  if (!changed) throw new AppError('An dieser Bescheinigung hat sich nichts geändert.')
  return changed
}

export const requestsApi = {
  /** Certificates in single cases: sick pay, maternity, several jobs, Elterngeld, A1. */
  requests: client('lohn:read', {}, (c) => requestsPage(c.db, getClient(c.db, c.clientId))),
  saveRequest: client('lohn:write', { id: zId.optional(), employeeId: zId, kind: zKind, start: zDate, end: zDate, follows: zId.nullish(), data: zAnswers.refine((a) => JSON.stringify(a).length <= 60_000, 'Das sind zu viele Angaben für einen Antrag.') }, (c, i) => {
    const id = saveRequest(c.db, getClient(c.db, c.clientId), i, c.user.id)
    c.audit(i.id === undefined ? 'create' : 'update', 'payRequest', id, { kind: i.kind, employeeId: i.employeeId })
    return id
  }),
  /** Withdraws an application that is out; its record goes out with the next file. `elsewhere`: withdrawn where it was entered, only noted here. */
  cancelRequest: client('lohn:write', { id: zId, cause: z.string().max(4).nullable(), elsewhere: z.boolean().default(false) }, (c, i) => {
    const id = cancelRequest(c.db, getClient(c.db, c.clientId), i.id, i.cause, c.user.id, i.elsewhere)
    c.audit('cancel', 'payRequest', i.id, { cause: i.cause })
    return id
  }),
  /** What a certificate that is out would say today: cancellation and a new one, or it stays as it is. */
  correctRequest: client('lohn:write', { id: zId }, (c, i) => {
    const id = correctRequest(c.db, getClient(c.db, c.clientId), i.id, c.user.id, { start: changesOf(c.db, c.clientId, i.id).start })
    c.audit('correct', 'payRequest', i.id, { by: id })
    return id
  }),
  keepRequest: client('lohn:write', { id: zId }, (c, i) => {
    keepRequest(c.db, c.clientId, i.id, changesOf(c.db, c.clientId, i.id).facts)
    c.audit('update', 'payRequest', i.id, { kept: true })
  }),
  removeRequest: client('lohn:write', { id: zId }, (c, i) => {
    removeRequest(c.db, getClient(c.db, c.clientId), i.id)
    c.audit('delete', 'payRequest', i.id)
  }),
  /** The pension insurance does not need the notice (reason 57) after all. */
  removeAsked: client('lohn:write', { noticeId: zId }, (c, i) => {
    const row = c.db.one<{ employeeId: number; end: string; reason: string }>("SELECT employeeId, reason, json_extract(data, '$.end') AS \"end\" FROM payNotices WHERE id = ? AND clientId = ? AND reason IN ('57', '58') AND state = 'open'", [i.noticeId, c.clientId])
    if (!row) throw new AppError('Diese Meldung ist schon abgegeben.')
    const kind = row.reason === '58' ? 'multi' : 'pension'
    if (kind === 'multi' && c.db.value("SELECT 1 FROM payNotices n JOIN payRequests r ON r.employeeId = n.employeeId AND r.kind = 'multi' AND r.state = 'open' AND r.start <= ? AND r.\"end\" >= ? WHERE n.employeeId = ? AND n.reason = '58' AND n.state = 'submitted' AND n.start BETWEEN r.start AND r.\"end\"", [row.end, row.end, row.employeeId])) throw new AppError('Andere Monate dieser Anforderung sind schon abgegeben. Dann gehört auch dieser dazu.')
    c.db.run("DELETE FROM payRequests WHERE clientId = ? AND employeeId = ? AND kind = ? AND state = 'open' AND \"end\" >= ? AND (kind = 'multi' AND start <= ? OR \"end\" = ?)", [c.clientId, row.employeeId, kind, row.end, row.end, row.end])
    c.audit('delete', 'payRequest', i.noticeId, { kind })
  }),
  submitRequests: client('lohn:commit', { ids: z.array(zId).min(1).max(200), date: zDate, ticket: z.string().trim().max(60).nullable() }, (c, i) => {
    submitRequests(c.db, getClient(c.db, c.clientId), i.ids, { date: i.date, ticket: i.ticket, userId: c.user.id })
    for (const id of i.ids) c.audit('submit', 'payRequest', id, { date: i.date, ticket: i.ticket })
  }),
  /** Several jobs: totals the health insurer reported back for a month (§ 26 Abs. 4 SGB IV). */
  saveInsurerAnswer: client('lohn:write', { employeeId: zId, month: zMonth, totalKv: zCents.min(0).nullable(), totalRv: zCents.min(0).nullable(), onceKv: zCents.min(0).nullable(), onceRv: zCents.min(0).nullable(), otherOnce: zCents.min(0), days: z.number().int().min(1).max(30).nullable().optional() }, (c, { employeeId, month, ...data }) => {
    employee(c.db, c.clientId, employeeId)
    saveInsurerAnswer(c.db, c.clientId, employeeId, month, data)
    c.audit('update', 'payInsurerAnswer', employeeId, { month })
  }),
}
