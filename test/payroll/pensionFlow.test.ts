/** Company pension from the record to notices, statement, payment and postings. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { newPensionAnswer, newPensionPart } from '../../src/core/payroll/pensionKinds.ts'
import { employee } from '../../src/server/modules/payroll/service.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
beforeAll(async () => void (w = await world()))

const list = [{ ...newPensionPart('2026-01-01', 'BR-1'), amount: 500_00, firstMonth: 500_00 }]
const pensioner = () => person(w.db, { record: { kind: 'companyPension', start: '2026-01-01', birthDate: '1960-02-11', salary: 0, parent: true, svNumber: null, birthPlace: 'Ulm', street: 'Weg 1', zip: '89073', city: 'Ulm', pension: { cover: 'compulsory', list } }, settings: { payerNumber: '10700001' } })

describe('company pension', () => {
  test('pay, postings, statement of the Zahlstelle and its notices', async () => {
    const p = pensioner()
    const clientId = p.client.id
    const { slip } = p.lock('2026-01')
    expect(slip.lines.map((l) => l.nr)).toEqual(['1600'])
    expect(slip.sv.employer + slip.sv.levies).toBe(0)
    const balance = (nr: string) => w.db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [clientId, nr])
    expect([balance('4165'), balance('4120'), balance('4130')]).toEqual([500_00, 0, 0])

    const { list: statements } = await w.call('payroll.statements', { clientId, month: '2026-01' })
    // Due on the 15th of the next month, a Sunday in February 2026.
    expect(statements).toMatchObject([{ insurer: '67450665Z', payer: true, total: slip.sv.employee, dates: { pay: '2026-02-13' } }])

    const first = await w.call('payroll.pensions', { clientId, month: '2026-02' })
    expect(first.notices.map((n: any) => [n.title, n.gaps])).toEqual([['Beginn des Versorgungsbezugs', []]])
    expect(Object.fromEntries(first.notices[0].fields)).toMatchObject({ Abgabegrund: '1 Beginn des Versorgungsbezugs', Zahlstellennummer: '10700001', 'Aktenzeichen der Zahlstelle': 'BR-1', 'Höhe des laufenden Versorgungsbezugs': '500,00 € im vollen Monat' })
    await w.call('payroll.submitPensionNotices', { clientId, ids: [first.notices[0].id], date: '2026-01-05' })

    // The amount was wrong: the notice is withdrawn and made again.
    await w.call('payroll.changePerson', { clientId, id: p.employeeId, validFrom: '2026-01-01', patch: { pension: { cover: 'compulsory', list: [{ ...list[0], amount: 510_00, firstMonth: 510_00 }] } } })
    const second = await w.call('payroll.pensions', { clientId, month: '2026-02' })
    expect(second.notices.map((n: any) => `${n.state} ${n.title}`).sort()).toEqual(['open Beginn des Versorgungsbezugs', 'open Stornierung, Beginn des Versorgungsbezugs', 'replaced Beginn des Versorgungsbezugs'])
    expect((await w.fetch(`payroll/${clientId}/pension-notices?ids=${second.notices[0].id}`)).status).toBe(200)
  })
  test("the insurer's answer reaches amounts already entered for later", async () => {
    const p = pensioner()
    const clientId = p.client.id
    await w.call('payroll.changePerson', { clientId, id: p.employeeId, validFrom: '2026-07-01', patch: { pension: { cover: 'compulsory', list: [{ ...list[0], amount: 520_00 }] } } })
    const answer = { ...newPensionAnswer(), multiple: 'above', allowance: 'no', ref: 'K-77' }
    await w.call('payroll.savePensionAnswer', { clientId, employeeId: p.employeeId, ref: 'BR-1', from: '2026-01-01', answer })
    for (const [day, amount] of [['2026-03-01', 500_00], ['2026-08-01', 520_00]] as const) expect(employee(w.db, clientId, p.employeeId, day).pension!.list[0]).toMatchObject({ amount, answer: { allowance: 'no', ref: 'K-77' } })
    // Without the allowance: 14.6 % and the additional rate from the whole pension.
    expect(p.lock('2026-01').slip.sv.lines.find((l) => l.branch === 'kv')!.basis).toBe(500_00)
    const other = person(w.db).client.id
    await expect(w.call('payroll.savePensionAnswer', { clientId: other, employeeId: p.employeeId, ref: 'BR-1', from: '2026-01-01', answer: null })).rejects.toThrow('gibt es nicht')
    expect((await w.fetch(`payroll/${other}/pension-notices?ids=${(await w.call('payroll.pensions', { clientId, month: '2026-01' })).notices[0].id}`)).status).toBe(400)
  })
})
