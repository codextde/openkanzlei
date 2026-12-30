import { z } from 'zod'
import { AppError, zDate } from '../../../module.ts'
import { incomeKinds } from '../../../../core/closing/ebilanz/master.ts'
import { approvalFor } from '../../portal/service.ts'
import { previousYear } from '../../reports/data.ts'
import { type MasterExtras, masterExtras, saveMasterExtras } from '../ebilanz.ts'
import { bookOverdrawn, overdrawnBooking } from '../eur/booking.ts'
import { askForEur, eurApprovalRef, eurFilingState, recordEur } from '../eur/filing.ts'
import { eurInput, isSaved, saveEurInput, zEurPatch } from '../eur/input.ts'
import { overdrawnInterest } from '../eur/interest.ts'
import { partnerRows } from '../eur/partnerRows.ts'
import { eurPdf } from '../eur/pdf.ts'
import { eurReturn, interestFindings } from '../eur/return.ts'
import { inYear, openYear } from './kit.ts'

const zExtras = z.object({ business: z.string().trim().max(200), income: z.enum(Object.keys(incomeKinds) as [MasterExtras['income']]), businessId: z.string().trim().regex(/^(DE\d{9}(-\d{5})?)?$/, 'So sieht die Nummer aus: DE123456789-00001') })

export const eurApi = {
  eurReturn: inYear('abschluss:read', {}, ({ db, client: c, fy }) => {
    if (c.profitMethod !== 'euer') throw new AppError('Dieser Mandant bilanziert und gibt keine Anlage EÜR ab.')
    const r = eurReturn(db, c, fy)
    const { year, formYear, income, expenses, profit, taxable, annexes, findings } = r
    const approval = approvalFor(db, eurApprovalRef(fy))
    const extras = masterExtras(c, db)
    return {
      year, formYear, income, expenses, profit, taxable, annexes, findings, interest: r.interest !== null, head: r.input.head, extras: { business: extras.business, income: extras.income, businessId: extras.businessId }, incomeKinds, filing: eurFilingState(db, c, fy, r),
      approval: approval && { status: approval.status, answeredBy: approval.answeredBy, answeredAt: approval.answeredAt, comment: approval.comment },
    }
  }),
  /** The calculation of § 4 Abs. 4a EStG, also for clients with a balance sheet; null for corporations. */
  overdrawnInterest: inYear('abschluss:read', {}, ({ db, client: c, fy }) => {
    const r = overdrawnInterest(db, c, fy)
    if (!r) return null
    const before = previousYear(db, fy)
    return { ...r, input: eurInput(db, fy).interest, rows: partnerRows(r), previous: before && { name: before.name, saved: isSaved(db, before) }, findings: interestFindings(r, before !== null), booking: c.profitMethod === 'bilanz' ? overdrawnBooking(db, c, fy, r) : null }
  }),
  saveEur: openYear('abschluss:write', { ...zEurPatch, extras: zExtras.optional() }, ({ db, client: c, fy, user, audit }, i) => {
    saveEurInput(db, c, fy, { head: i.head, amounts: i.amounts, interest: i.interest, people: i.people }, user.id)
    if (i.extras) saveMasterExtras(db, c, { ...masterExtras(c, db), ...i.extras })
    audit('update', 'eurReturn', fy.id)
    return true
  }),
  bookOverdrawn: openYear('abschluss:write', {}, ({ db, client: c, fy, user }) => ({ changes: bookOverdrawn(db, c, fy, user.id) })),
  askEur: inYear('abschluss:write', { message: z.string().trim().max(2000).nullable() }, async ({ db, client: c, fy, user, audit }, i) => {
    const bytes = await eurPdf(db, c, fy)
    return db.tx(() => {
      const id = askForEur(db, c, fy, bytes, i.message, user.id)
      audit('requestApproval', 'eurReturn', fy.id, { approvalId: id })
      return id
    })
  }),
  /** Handed in through Mein ELSTER; this cannot be undone. */
  fileEur: inYear('abschluss:commit', { date: zDate, ticket: z.string().trim().max(60).nullable(), confirmed: z.boolean() }, ({ db, client: c, fy, user, audit }, i) => {
    const id = recordEur(db, c, fy, { date: i.date, ticket: i.ticket || null, confirmed: i.confirmed }, user.id)
    audit('file', 'eurReturn', fy.id, { filingId: id, date: i.date, ticket: i.ticket })
    return id
  }),
}
