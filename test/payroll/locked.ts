import { expect } from 'bun:test'
import type { RecordInput } from '../../src/core/payroll/record.ts'
import { getClient } from '../../src/server/access.ts'
import type { Db } from '../../src/server/db.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { reconcile } from '../../src/server/modules/payroll/booking.ts'
import { approveRun, lockRun, storedRun } from '../../src/server/modules/payroll/run.ts'
import { addMovement, createEmployee, type MovementInput } from '../../src/server/modules/payroll/service.ts'
import { type PayrollSettings, payrollSettings, type PensionFund } from '../../src/server/modules/payroll/settings.ts'
import { testClient } from '../helpers.ts'

const accounts = {
  skr03: { car: '8611', other: '8613', food: '8591', free: '8614', cost: '4152', people: '1530', claims: '1748', vat19: '1776', vat7: '1771' },
  skr04: { car: '4947', other: '4948', food: '4941', free: '4949', cost: '6072', people: '1340', claims: '3725', vat19: '3806', vat7: '3801' },
} as const
/** A pension fund of the public service, the VBL in the West unless said otherwise. */
export const pensionFund = (own: Partial<PensionFund> = {}): PensionFund => ({ id: 'k1', kind: 'vbl-west', name: '', member: '', iban: '', from: null, until: null, rates: [], flatMonth: 89_48, ...own })
type Entered = Pick<MovementInput, 'nr' | 'quantity' | 'amount' | 'rate'>[]

/** One employee with 4,000 a month. `lock` calculates, locks and posts a month: the slip, and what stands on the accounts afterwards (credit is positive). */
export function person(db: Db, { record = {}, settings, chart = 'skr03', year = 2026 }: { record?: Partial<RecordInput>; settings?: Partial<PayrollSettings>; chart?: 'skr03' | 'skr04'; year?: number } = {}) {
  const { id } = testClient(db, { state: 'BW', chart, fiscalYearStart: `${year}-01-01` })
  if (settings) saveClientSetting(db, id, 'payroll', { ...payrollSettings(getClient(db, id)), ...settings })
  const client = getClient(db, id)
  const employeeId = createEmployee(db, id, { firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', start: '2024-01-01', salary: 4_000_00, taxClass: 1, insurer: '67450665', sex: 'x', ...record })
  const lock = (month: string, entered: Entered = []) => {
    for (const m of entered) addMovement(db, id, { employeeId, month, ...m })
    // With the settings as they are now.
    const now = getClient(db, id)
    const run = lockRun(db, now, approveRun(db, now, month, { userId: 1 }).id, 1, true)
    for (const k of reconcile(db, now, run).checks) expect([k.label, k.ledger]).toEqual([k.label, k.run])
    const { slip } = storedRun(db, run)[0]!
    const on = Object.fromEntries(Object.entries(accounts[chart]).map(([key, nr]) => [key, db.value<number>('SELECT COALESCE(SUM(credit - debit), 0) FROM postings WHERE clientId = ? AND account = ?', [id, nr])!])) as Record<keyof (typeof accounts)['skr03'], number>
    return { slip, on, benefit: slip.gross - 4_000_00, line: (nr: string) => slip.lines.find((l) => l.nr === nr) }
  }
  return { client, employeeId, lock }
}
