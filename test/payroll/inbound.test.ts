import { expect, test } from 'bun:test'
import { slipTax } from '../../src/core/payroll/slip.ts'
import { type Inbound, inboundCheck, newInbound } from '../../src/core/payroll/inbound.ts'
import { listNotices } from '../../src/server/modules/payroll/notices.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

const paper = { received: true, office: null, issued: null, from: null, until: null }
const sent = (more: Partial<Inbound> = {}): Inbound => ({ ...newInbound('ES', '2026-02-02', '2026-11-30'), employer: 'Muebles Norte S.L.', bears: 'host', establishment: 'no', proof: true, ...more })

// § 38 Abs. 1 Satz 2 EStG, Art. 14 Abs. 2 DBA-Spanien, BMF 12.12.2023 (BStBl I S. 2179).
test('may Germany tax the pay?', () => {
  expect(inboundCheck(sent()).result).toBe('taxed')
  expect(inboundCheck(sent({ bears: 'home' }))).toMatchObject({ result: 'taxed', days: 302 })
  expect(inboundCheck(sent({ bears: 'home', end: '2026-06-30' }))).toMatchObject({ result: 'exempt', days: 149 })
  expect(inboundCheck(sent({ bears: 'unknown', end: '2026-06-30' })).result).toBe('open')
  // Rn. 158: up to three months between firms of a group, the host is presumed not to be the employer.
  expect(inboundCheck(sent({ end: '2026-04-30', related: true })).reasons.join()).toContain('drei Monate')
  // No treaty: taxed from the first day.
  expect(inboundCheck(sent({ country: 'BR', bears: 'home', end: '2026-03-31' })).result).toBe('taxed')
})

test('the home employer pays: tax here, no contributions with the A1, and the host can bear the tax', async () => {
  const w = await world()
  const record = { salary: 0, start: '2026-02-02', end: '2026-11-30', inbound: sent() }
  const pay = [{ nr: '1655', amount: 5_000_00 }]
  const own = person(w.db, { record }).lock('2026-07', pay).slip
  expect([own.sv.employee, own.sv.employer, own.taxable.regular]).toEqual([0, 0, 5_000_00])
  expect(slipTax(own)).toBeGreaterThan(500_00)
  expect(own.payout).toBe(-slipTax(own))
  const borne = person(w.db, { record: { ...record, netPay: 'tax' } })
  const { slip } = borne.lock('2026-07', pay)
  expect([slip.payout, slip.gross]).toEqual([0, 5_000_00 + slipTax(slip)])
  expect(listNotices(w.db, borne.client)).toEqual([])
  // Without the A1 German law applies.
  expect(person(w.db, { record: { ...record, inbound: sent({ proof: false }) } }).lock('2026-07', pay).slip.sv.employee).toBeGreaterThan(900_00)
})

test('exempt under the treaty with the paper of the Finanzamt', async () => {
  const w = await world()
  const inbound = sent({ bears: 'home', end: '2026-06-30', tax: 'treaty', certificate: paper })
  const slip = person(w.db, { record: { salary: 4_000_00, start: '2026-02-02', end: '2026-06-30', inbound } }).lock('2026-04').slip
  expect([slipTax(slip), slip.abroad?.treaty.regular]).toEqual([0, 4_000_00])
})
