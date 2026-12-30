import { z } from 'zod'
import { offices, groups, type Proof } from '../../../core/payroll/disabilityNotice.ts'
import { client, zDate, zId, zMonth } from '../../module.ts'
import { debtorStatement, debtorStatements, reopenDebtorStatement, saveDebtorStatement, sendDebtorStatement, waiveDebtorStatement, zStatement } from './debtorStatement.ts'
import { disabilityYear, saveProof, saveYear, submitYear } from './disabilityNotice.ts'
import { steps } from './disabilityNoticeFiles.ts'
import { payGapYear, payRequest, savePayGapSettings } from './payGap.ts'
import { legalState } from './payGapFiles.ts'
import { socialCertificates } from './service.ts'
import { saveSurveyMonth, saveSurveySettings, submitSurvey, surveyMonth } from './survey.ts'

const claimId = zId
const zYear = z.number().int().min(2020).max(2100)
const zCount = z.number().int().min(0).max(999_999)
const text = z.string().trim().max(50).nullable()
const zProof = z.object({
  group: z.enum(Object.keys(groups) as [keyof typeof groups]).nullable(), office: z.enum(Object.keys(offices) as [keyof typeof offices]).nullable(), place: text, reference: text, from: zDate.nullable(),
  hours: z.enum(['normal', 'approved', 'applied']), trainingStart: zDate.nullable(), trainingEnd: zDate.nullable(), replaced: z.object({ from: zDate, to: zDate.nullable() }).nullable(), except: z.enum(['no', 'none', 'counted']),
}) satisfies z.ZodType<Proof>

/** Certificates, statements and reports beside the monthly payroll. */
export const formsApi = {
  socialCertificates: client('lohn:read', { employeeId: zId.nullable().default(null) }, (c, i) => socialCertificates(c.db, c.clientId, i.employeeId)),

  debtorStatements: client('lohn:read', { employeeId: zId }, (c, i) => debtorStatements(c.db, c.clientId, i.employeeId)),
  debtorStatement: client('lohn:read', { claimId, month: zMonth.nullable() }, (c, i) => debtorStatement(c.db, c.clientId, i.claimId, i.month)),
  saveDebtorStatement: client('lohn:write', { claimId, data: zStatement }, (c, i) => {
    saveDebtorStatement(c.db, c.clientId, i.claimId, i.data)
    c.audit('update', 'payDebtorStatement', i.claimId)
  }),
  sendDebtorStatement: client('lohn:write', { claimId, date: zDate }, async (c, i) => {
    await sendDebtorStatement(c.db, c.clientId, i.claimId, { date: i.date, userId: c.user.id })
    c.audit('send', 'payDebtorStatement', i.claimId, { date: i.date })
  }),
  waiveDebtorStatement: client('lohn:write', { claimId, waived: z.boolean() }, (c, i) => {
    waiveDebtorStatement(c.db, c.clientId, i.claimId, i.waived)
    c.audit('waive', 'payDebtorStatement', i.claimId, { waived: i.waived })
  }),
  reopenDebtorStatement: client('lohn:write', { claimId }, (c, i) => {
    reopenDebtorStatement(c.db, c.clientId, i.claimId)
    c.audit('reopen', 'payDebtorStatement', i.claimId)
  }),

  disabilityYear: client('lohn:read', { year: zYear }, (c, i) => {
    const y = disabilityYear(c.db, c.client, i.year)
    return { ...y, steps: steps(y) }
  }),
  saveDisabilityProof: client('lohn:write', { employeeId: zId, proof: zProof }, (c, i) => {
    saveProof(c.db, c.clientId, i.employeeId, i.proof)
    c.audit('update', 'payDisabilityProof', i.employeeId)
  }),
  saveDisabilityYear: client('lohn:write', { year: zYear, months: z.record(zMonth, z.object({ all: zCount, training: zCount, except: zCount, filled: zCount })), reference: z.string().trim().max(30).nullable() }, (c, { year, ...input }) => {
    saveYear(c.db, c.clientId, year, input)
    c.audit('update', 'payDisabilityYear', year)
  }),
  submitDisabilityYear: client('lohn:commit', { year: zYear, sent: z.object({ date: zDate, ticket: z.string().trim().max(60).nullable() }).nullable() }, (c, i) => {
    submitYear(c.db, c.clientId, i.year, i.sent && { ...i.sent, userId: c.user.id })
    c.audit(i.sent ? 'submit' : 'reopen', 'payDisabilityYear', i.year)
  }),

  survey: client('lohn:read', { month: zMonth }, (c, i) => surveyMonth(c.db, c.client, i.month)),
  saveSurveySettings: client('lohn:write', { unit: z.string().trim().regex(/^(\d{9})?$/, 'Die Nummer hat neun Ziffern'), agreement: z.number().int().min(1).max(4).nullable() }, (c, { unit, agreement }) => {
    saveSurveySettings(c.db, c.clientId, { unit, agreement })
    c.audit('update', 'paySurvey', c.clientId)
  }),
  saveSurveyMonth: client('lohn:write', { month: zMonth, merger: z.boolean(), shortTime: z.boolean(), seasonal: z.boolean(), strike: z.boolean(), other: z.boolean(), note: z.string().trim().max(250).nullable() }, (c, { month, ...flags }) => {
    saveSurveyMonth(c.db, c.clientId, month, flags)
    c.audit('update', 'paySurveyMonth', month)
  }),
  submitSurvey: client('lohn:commit', { month: zMonth, date: zDate.nullable() }, (c, i) => {
    submitSurvey(c.db, c.clientId, i.month, i.date, c.user.id)
    c.audit(i.date ? 'submit' : 'reopen', 'paySurveyMonth', i.month)
  }),

  payGap: client('lohn:read', { year: zYear }, (c, i) => ({ ...payGapYear(c.db, c.client, i.year), legalState })),
  savePayGapSettings: client('lohn:write', { groups: z.record(z.string().max(120), z.string().trim().max(80)), fullWeek: z.number().min(10).max(48).nullable(), criteria: z.string().trim().max(1500).nullable() }, (c, i) => {
    savePayGapSettings(c.db, c.clientId, { groups: Object.fromEntries(Object.entries(i.groups).filter(([, g]) => g)), fullWeek: i.fullWeek, criteria: i.criteria || null })
    c.audit('update', 'payGap', c.clientId)
  }),
  payRequest: client('lohn:read', { employeeId: zId, year: zYear, received: zDate, parts: z.array(z.string().max(8)).max(2) }, (c, i) => payRequest(c.db, c.client, i)),
}
