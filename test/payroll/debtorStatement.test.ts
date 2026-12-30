import { expect, test } from 'bun:test'
import type { Claim } from '../../src/core/payroll/attach.ts'
import { debtorDue, payoffMonth } from '../../src/core/payroll/debtor.ts'
import { debtorStatement } from '../../src/server/modules/payroll/debtorStatement.ts'
import { createEmployee } from '../../src/server/modules/payroll/service.ts'
import { testClient, world } from '../helpers.ts'

const claim = (id: number, served: string, open: number | null, more: Partial<Claim> = {}): Claim => ({ id, kind: 'normal', creditor: `G${id}`, reference: null, served, dependants: 0, open, monthly: null, exempt: null, iban: null, bic: null, ...more })

// § 840 Abs. 1 ZPO: two weeks from service; § 222 ZPO moves the end off weekends and holidays.
test('two weeks after service', () => {
  expect(debtorDue('2026-08-18', 'BW')).toBe('2026-09-01')
  // Sat 5 December 2026 plus 14 days is a Saturday: Monday the 21st.
  expect(debtorDue('2026-12-05', 'BW')).toBe('2026-12-21')
  // Fri 11 December plus 14 is Christmas Day: Monday the 28th.
  expect(debtorDue('2026-12-11', 'BW')).toBe('2026-12-28')
})

// Net 2,500, nobody to support, limits from 01.07.2026: (2,500.00 − 1,587.40) × 7/10 = 638.82 a month.
// First creditor 1,000: August 638.82, September 361.18. Second 1,840: 277.64 in September, twice 638.82, the last 284.72 in December.
test('the month a claim is paid off, behind an earlier one', () => {
  const both = [claim(1, '2026-08-03', 1_000_00), claim(2, '2026-08-18', 1_840_00)]
  expect(payoffMonth(both, 2_500_00, 2_500_00, '2026-08', 1)).toBe('2026-09')
  expect(payoffMonth(both, 2_500_00, 2_500_00, '2026-08', 2)).toBe('2026-12')
  // Alone: 1,840 ÷ 638.82 = 2.9, so three months.
  expect(payoffMonth([both[1]!], 2_500_00, 2_500_00, '2026-08', 2)).toBe('2026-10')
  expect(payoffMonth([claim(1, '2026-08-03', null)], 2_500_00, 2_500_00, '2026-08', 1)).toBeNull()
  expect(payoffMonth([both[1]!], 1_500_00, 1_500_00, '2026-08', 2)).toBeNull()
})

test('from the garnishment to the letter that was sent', async () => {
  const w = await world()
  const { id: clientId } = testClient(w.db, { street: 'Weg 1', zip: '74523', city: 'Schwäbisch Hall' })
  const employeeId = createEmployee(w.db, clientId, { firstName: 'Lukas', lastName: 'Baum', birthDate: '1988-04-02', start: '2024-01-01', salary: 3_600_00, taxClass: 1, insurer: '67450665', parent: true })
  const row = { employeeId, exempt: null, monthly: null, dependants: 0, paidBefore: 0, iban: null, end: null, notes: null }
  const save = async (r: object) => (await w.call('payroll.saveClaim', { clientId, row: { ...row, ...r } })).id as number
  const first = await save({ kind: 'normal', creditor: 'Autohaus', reference: '1 M 1/26', served: '2027-03-01', start: '2027-03-01', total: 300_00 })
  const assigned = await save({ kind: 'assignment', creditor: 'Bank AG', reference: null, served: '2027-03-02', start: '2027-03-02', total: 200_00 })
  const second = await save({ kind: 'normal', creditor: 'Möbelhaus', reference: '2 M 2/26', served: '2027-03-10', start: '2027-03-10', total: 5_000_00 })
  expect(w.db.all('SELECT due, title, status FROM deadlines WHERE clientId = ? ORDER BY due', [clientId])).toEqual([
    { due: '2027-03-15', title: 'Drittschuldnererklärung Baum an Autohaus', status: 'open' }, { due: '2027-03-24', title: 'Drittschuldnererklärung Baum an Möbelhaus', status: 'open' }])

  const list = await w.call<any[]>('payroll.debtorStatements', { clientId, employeeId })
  expect(list.map((r) => [r.claimId, r.due, r.state])).toEqual([[first, '2027-03-15', 'open'], [second, '2027-03-24', 'open']])

  const s = await w.call('payroll.debtorStatement', { clientId, claimId: second, month: null })
  expect(s.figures.earlier.map((e: any) => [e.creditor, e.open])).toEqual([['Autohaus', 300_00]])
  expect(s.figures.assignments.map((e: any) => [e.creditor, e.open])).toEqual([['Bank AG', 200_00]])
  // What the table allows, less 300 for the car dealer and 200 for the bank.
  expect(s.figures.amount).toBe(s.figures.limit - 500_00)
  expect(s.gaps).toEqual(['Anschrift des Gläubigers'])
  expect(w.call('payroll.sendDebtorStatement', { clientId, claimId: second, date: '2026-12-20' })).rejects.toThrow('Anschrift')

  const data = { ...s.data, address: { name: 'Rechtsanwälte Kern', contact: 'für Möbelhaus', street: 'Ring 2', zip: '70173', city: 'Stuttgart' } }
  await w.call('payroll.saveDebtorStatement', { clientId, claimId: second, data })
  const pdf = await w.fetch(`payroll/${clientId}/debtor/${second}`)
  expect(new TextDecoder().decode(new Uint8Array(await pdf.arrayBuffer()).slice(0, 4))).toBe('%PDF')
  await w.call('payroll.sendDebtorStatement', { clientId, claimId: second, date: '2026-12-20' })
  const sent = debtorStatement(w.db, clientId, second, null)
  expect(sent).toMatchObject({ state: 'sent', sentAt: '2026-12-20' })
  expect(w.db.value<string>("SELECT status FROM deadlines WHERE ref = ?", [`debtor:${clientId}:${second}`])).toBe('done')
  // The letter as it was sent stays in the file of the employee, hidden from the self-service.
  expect(w.db.all('SELECT folder, visible FROM employeeDocuments WHERE employeeId = ?', [employeeId])).toEqual([{ folder: 'Lohn', visible: 0 }])
  expect(w.call('payroll.saveDebtorStatement', { clientId, claimId: second, data })).rejects.toThrow('schon verschickt')

  await w.call('payroll.waiveDebtorStatement', { clientId, claimId: first, waived: true })
  expect(w.db.value<string>("SELECT status FROM deadlines WHERE ref = ?", [`debtor:${clientId}:${first}`])).toBe('done')
  expect(w.call('payroll.debtorStatement', { clientId, claimId: assigned, month: null })).rejects.toThrow('Pfändung')

  const other = testClient(w.db)
  expect(w.call('payroll.debtorStatement', { clientId: other.id, claimId: second, month: null })).rejects.toThrow('Diese Pfändung gibt es nicht.')
  expect((await w.fetch(`payroll/${other.id}/debtor/${second}`)).status).toBe(404)
})

test('a person who has left: the claim is not recognised', async () => {
  const w = await world()
  const { id: clientId } = testClient(w.db)
  const employeeId = createEmployee(w.db, clientId, { firstName: 'Lukas', lastName: 'Baum', start: '2024-01-01', end: '2026-06-30', salary: 3_600_00, taxClass: 1, insurer: '67450665' })
  const { id } = await w.call('payroll.saveClaim', { clientId, row: { employeeId, kind: 'normal', creditor: 'Autohaus', reference: null, served: '2026-08-18', start: '2026-08-18', total: 300_00, exempt: null, monthly: null, dependants: 0, paidBefore: 0, iban: null, end: null, notes: null } })
  const s = await w.call('payroll.debtorStatement', { clientId, claimId: id, month: null })
  expect(s.data).toMatchObject({ recognized: false, reason: 'Das Arbeitsverhältnis ist seit dem 30.06.2026 beendet. Ansprüche auf Arbeitsentgelt bestehen nicht mehr.' })
})
