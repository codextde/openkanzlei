import { z } from 'zod'
import { client, zId } from '../../module.ts'
import { answerViews, assignAnswer, decideAnswer } from './answers.ts'

export const answersApi = {
  /** What insurers and offices sent back, each with what could be taken over. */
  answers: client('lohn:read', {}, (c) => answerViews(c.db, c.client)),
  decideAnswer: client('lohn:write', { id: zId, option: z.string().max(20).nullable() }, (c, i) => decideAnswer(c.db, c.client, i.id, i.option, c.user.id)),
  assignAnswer: client('lohn:write', { id: zId, employeeId: zId }, (c, i) => {
    assignAnswer(c.db, c.client, i.id, i.employeeId, c.user.id)
    c.audit('update', 'payAnswer', i.id, { employeeId: i.employeeId })
  }),
}
