import { z } from 'zod'
import { zPension } from '../../../core/payroll/record.ts'
import { client, zDate, zId, zMonth } from '../../module.ts'
import { listPensionNotices, pensionRows, refreshPensionNotices, savePensionAnswer, submitPensionNotices } from './pensionNotices.ts'
import { payrollSettings } from './settings.ts'

const zAnswer = zPension.shape.list.element.shape.answer

export const pensionApi = {
  /** Brings the list up to date first, like the notices for employees. */
  pensions: client('lohn:read', { month: zMonth }, (c, i) => {
    c.db.tx(() => refreshPensionNotices(c.db, c.client))
    return { payerNumber: payrollSettings(c.client).payerNumber, notices: listPensionNotices(c.db, c.client), rows: pensionRows(c.db, c.client, i.month) }
  }),
  submitPensionNotices: client('lohn:commit', { ids: z.array(zId).min(1).max(500), ticket: z.string().trim().max(60).nullable().default(null), date: zDate }, (c, i) => {
    c.db.tx(() => submitPensionNotices(c.db, c.client, i.ids, { ticket: i.ticket, date: i.date, userId: c.user.id }))
    c.audit('submit', 'payPensionNotice', i.ids.join(','), { ticket: i.ticket })
  }),
  savePensionAnswer: client('lohn:write', { employeeId: zId, ref: z.string().max(20), from: zDate, answer: zAnswer }, (c, i) => {
    savePensionAnswer(c.db, c.client, i, c.user.id)
    c.audit('update', 'employee', i.employeeId, { pensionAnswer: i.ref, from: i.from })
  }),
}
