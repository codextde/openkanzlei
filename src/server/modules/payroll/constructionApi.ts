import { z } from 'zod'
import { fundSources, ratesRead } from '../../../core/payroll/constructionRates.ts'
import { client, zDate, zId, zMonth } from '../../module.ts'
import { fundReport, holidayAccounts, saveHolidayCarry, submitFundReport } from './construction.ts'
import { trainingRefunds } from './constructionTraining.ts'
import { payrollSettings } from './settings.ts'

const zYear = z.number().int().min(2020).max(2100)
const cents = z.number().int().min(0).max(100_000_000)
const days = z.number().min(0).max(366)

export const constructionApi = {
  fundReport: client('lohn:read', { month: zMonth }, (c, i) => ({ settings: payrollSettings(c.client).construction, state: c.client.state, report: fundReport(c.db, c.client, i.month), sources: fundSources, read: ratesRead })),
  submitFundReport: client('lohn:commit', { month: zMonth, ticket: z.string().trim().max(60).nullable().default(null), date: zDate }, (c, i) => {
    submitFundReport(c.db, c.client, i.month, { ticket: i.ticket, date: i.date, userId: c.user.id })
    c.audit('submit', 'payFundReport', i.month, { ticket: i.ticket })
  }),
  trainingRefunds: client('lohn:read', { year: zYear }, (c, i) => trainingRefunds(c.db, c.client, i.year)),
  holidayAccounts: client('lohn:read', { year: zYear }, (c, i) => holidayAccounts(c.db, c.client, i.year)),
  saveHolidayCarry: client('lohn:write', { employeeId: zId, year: zYear, data: z.object({ lastDays: days, lastPay: cents, days, gross: cents, minimum: cents, takenDays: days, takenPay: cents }).nullable() }, (c, i) => {
    c.db.tx(() => saveHolidayCarry(c.db, c.client, i.employeeId, i.year, i.data))
    c.audit('update', 'payHolidayCarry', `${i.employeeId}:${i.year}`, i.data)
  }),
}
