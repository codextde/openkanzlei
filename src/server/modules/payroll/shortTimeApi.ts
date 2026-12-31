import { z } from 'zod'
import { shortTimeKinds, type ShortTimeKind } from '../../../core/payroll/shortTime.ts'
import { AppError, client, zDate, zId, zMonth } from '../../module.ts'
import { employerNumbers } from './reportNumbers.ts'
import { employees } from './service.ts'
import { payrollSettings } from './settings.ts'
import { sickClaims } from './sickClaims.ts'
import { agencyCheck, cases, claims, payClaim, removeCase, reopenClaim, saveCase, submitClaim, transferUnits } from './shortTime.ts'

const text = (max: number) => z.string().trim().max(max).nullable().transform((t) => t || null)
const zCase = z.object({
  kind: z.enum(Object.keys(shortTimeKinds) as [ShortTimeKind]),
  department: text(80),
  companyNumber: z.string().trim().regex(/^\d{8}$/, 'Die Betriebsnummer hat acht Ziffern'),
  kugNumber: text(20),
  caseNumber: text(30),
  agency: text(300),
  council: z.boolean(),
  start: zDate,
  end: zDate.nullable(),
  note: text(500),
  conditions: z.object({ agreed: zDate.nullable(), advised: zDate.nullable(), reported: zDate.nullable(), licensedUntil: zDate.nullable(), quality: z.boolean(), finished: zDate.nullable().default(null) }).nullable().default(null),
})
const claim = { caseId: zId, month: zMonth }

export const shortTimeApi = {
  shortTime: client('lohn:read', { year: z.number().int().min(2020).max(2100) }, (c, i) => ({
    cases: cases(c.db, c.clientId), claims: claims(c.db, c.client, `${i.year}-01`, `${i.year}-12`).map(({ list: _, ...claim }) => claim), check: agencyCheck(c.db, c.client), sick: sickClaims(c.db, c.client, i.year), units: transferUnits(c.db, c.clientId),
    companyNumber: payrollSettings(c.client).companyNumber, seasonal: payrollSettings(c.client).construction.fund !== 'none', iban: c.client.iban,
    departments: [...new Set(employees(c.db, c.clientId, { who: 'active' }).flatMap((e) => (e.department ? [e.department] : [])))].sort((a, b) => a.localeCompare(b, 'de')),
  })),
  saveShortTime: client('lohn:write', { id: zId.nullable(), data: zCase }, (c, i) => {
    if (!employerNumbers(c.client).includes(i.data.companyNumber)) throw new AppError(`${i.data.companyNumber} ist keine Betriebsnummer dieses Mandanten. Bitte zuerst in den Lohn-Einstellungen eintragen.`, 'companyNumber')
    const id = c.db.tx(() => saveCase(c.db, c.clientId, i.id, i.data, c.user.id))
    c.audit(i.id ? 'update' : 'create', 'payShortTime', id)
    return { id }
  }),
  removeShortTime: client('lohn:write', { id: zId }, (c, i) => {
    removeCase(c.db, c.clientId, i.id)
    c.audit('delete', 'payShortTime', i.id)
  }),
  submitShortTime: client('lohn:commit', { ...claim, date: zDate }, (c, i) => {
    c.db.tx(() => submitClaim(c.db, c.client, i.caseId, i.month, i.date, c.user.id))
    c.audit('submit', 'payShortTimeClaim', `${i.caseId}:${i.month}`)
  }),
  payShortTime: client('lohn:commit', { ...claim, paid: z.object({ date: zDate, amount: z.number().int().min(0) }).nullable() }, (c, i) => {
    payClaim(c.db, c.client, i.caseId, i.month, i.paid)
    c.audit('pay', 'payShortTimeClaim', `${i.caseId}:${i.month}`, i.paid)
  }),
  reopenShortTime: client('lohn:commit', claim, (c, i) => {
    reopenClaim(c.db, c.client, i.caseId, i.month)
    c.audit('reopen', 'payShortTimeClaim', `${i.caseId}:${i.month}`)
  }),
}
