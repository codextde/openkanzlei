/** The way of a month: employees, movements, calculation, lock, ledger, payments, authorities. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { isCompanyNumber, isSvNumber, isTaxId, makeSvNumber } from '../../src/core/payroll/checks.ts'
import { readMovements } from '../../src/core/payroll/imports.ts'
import { contributionRows } from '../../src/core/payroll/reports.ts'
import type { Client } from '../../src/server/module.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { setAbsence } from '../../src/server/modules/payroll/service.ts'
import { testClient, type World, world } from '../helpers.ts'

const IBAN = 'DE89370400440532013000'
const TK = '15027365'
const AOK = '67450665'
let w: World
beforeAll(async () => void (w = await world()))

async function firm(settings: object = {}): Promise<{ client: Client; clientId: number }> {
  const client = testClient(w.db, { taxNumber: '84/081/50815', taxOffice: '2884' })
  saveClientSetting(w.db, client.id, 'payroll', { ...payrollSettings(client), companyNumber: '99000014', since: '2026-01', insurers: { [TK]: { iban: IBAN, debit: false }, [AOK]: { iban: IBAN, debit: false }, '98000006': { iban: IBAN, debit: false } }, taxAccount: { iban: IBAN, debit: false }, ...settings })
  return { client, clientId: client.id }
}
const person = (o: object = {}) => ({
  firstName: 'Kim', lastName: 'Muster', birthDate: '1988-04-02', street: 'Weg 1', zip: '74523', city: 'Schwäbisch Hall', start: '2024-01-01', salary: 3_500_00, taxClass: 1, taxIdNumber: '40817264370', insurer: AOK, svNumber: makeSvNumber('15', '1988-04-02', 'M', '01'), activityKey: '223422211', hazardClass: '310', iban: IBAN, ...o,
})
const add = async (clientId: number, o: object = {}) => (await w.call<{ id: number }>('payroll.createPerson', { clientId, record: person(o) })).id
async function lock(clientId: number, month: string): Promise<number> {
  const run = await w.call('payroll.approve', { clientId, month })
  await w.call('payroll.lock', { clientId, id: run.id })
  return run.id
}

describe('one month', () => {
  let clientId: number
  let runId: number
  let ids: number[]
  beforeAll(async () => {
    clientId = (await firm()).clientId
    ids = [
      await add(clientId, { church: 'rk', costs: [{ nr: '100', percent: 60 }, { nr: '200', percent: 40 }] }),
      await add(clientId, { firstName: 'Lea', lastName: 'Berg', salary: 5_200_00, taxClass: 3, insurer: TK, parent: true, taxIdNumber: '43928377114' }),
      await add(clientId, { firstName: 'Uwe', lastName: 'Klein', kind: 'minijob', salary: 450_00, personGroup: '109', contributionGroup: '6500', taxMode: 'flat2', taxClass: null, taxIdNumber: '47039488351' }),
    ]
    await w.call('payroll.savePlan', { clientId, row: { employeeId: ids[1], kind: 'insurance', provider: 'Testversicherung', employee: 150_00, employer: 22_50, iban: IBAN, start: '2025-01-01' } })
    await w.call('payroll.saveClaim', { clientId, row: { employeeId: ids[0], kind: 'normal', creditor: 'Gläubiger AG', served: '2025-12-01', total: 900_00, iban: IBAN, start: '2025-12-01' } })
    await w.call('payroll.setCell', { clientId, month: '2026-07', employeeId: ids[0], nr: '1100', value: 5 })
    runId = await lock(clientId, '2026-07')
  })

  test('run, ledger and payments agree', async () => {
    const { checks, items } = await w.call('payroll.postings', { clientId, month: '2026-07', runId })
    expect(checks.map((k: any) => k.run)).toEqual(checks.map((k: any) => k.ledger))
    // Everything that was put on a liability account leaves it with the payments.
    const list = await w.call<any[]>('payroll.payments', { clientId, runId })
    expect(list.filter((p) => p.problem)).toEqual([])
    const liabilities = ['1740', '1741', '1742', '1748'].map((nr) => w.db.value<number>('SELECT SUM(credit - debit) FROM postings WHERE clientId = ? AND account = ?', [clientId, nr])!)
    const paid = (group: string) => list.filter((p) => p.group === group).reduce((n, p) => n + p.amount, 0)
    expect(liabilities).toEqual([paid('net'), paid('tax'), paid('social'), paid('plan') + paid('claim')])
    expect(items.some((i: any) => i.cost === '200')).toBe(true)
    // Paid in the own online banking: out of the payment list, and back.
    const mark = (date: string | null) => w.call('payroll.markPaid', { clientId, month: '2026-07', runId, refs: [list[0].ref], date })
    await mark('2026-07-31')
    expect((await w.call<any[]>('payroll.payments', { clientId, runId }))[0]).toMatchObject({ done: true, paidOn: '2026-07-31' })
    await expect(w.call('payroll.pay', { clientId, runId, refs: [list[0].ref] })).rejects.toThrow('nichts mehr')
    await mark(null)
    const done = await w.call('payroll.pay', { clientId, runId, refs: list.map((p) => p.ref) })
    expect(done.total).toBe(list.reduce((n, p) => n + p.amount, 0))
    expect(w.db.value('SELECT SUM(amount) FROM bankPayments WHERE clientId = ?', [clientId])).toBe(done.total)
    await expect(w.call('payroll.pay', { clientId, runId, refs: list.map((p) => p.ref) })).rejects.toThrow('nichts mehr')
  })
  test('statements, wage tax return and journal show the same sums', async () => {
    const { list } = await w.call('payroll.statements', { clientId, month: '2026-07' })
    expect(list.map((s: any) => s.insurer).sort()).toEqual([TK, AOK, '98000006'].sort())
    const row = await w.call('payroll.month', { clientId, month: '2026-07' })
    expect(row.rows.length).toBe(3)
    const slips = w.db.all<{ data: string }>('SELECT data FROM payslips WHERE runId = ?', [runId]).map((r) => JSON.parse(r.data))
    const sv = slips.reduce((n, s) => n + s.sv.employee + s.sv.employer + s.sv.levies + s.sv.flatTax, 0)
    expect(list.reduce((n: number, s: any) => n + s.total, 0)).toBe(sv)
    const behind = contributionRows(slips.map((slip) => ({ slip, before: null })))
    for (const s of list) expect(behind.filter((r) => r.insurer === s.insurer).reduce((n, r) => n + r.total, 0)).toBe(s.total)
    for (const r of behind) expect([r.employee + r.employer, r.branches.reduce((n, v) => n + v, 0)]).toEqual([r.total, r.total])
    const tax = await w.call('payroll.wageTax', { clientId, month: '2026-07' })
    expect(tax.total).toBe(row.total.tax)
    expect(tax.values['42'] + tax.values['49'] + (tax.values['62'] ?? 0)).toBe(row.total.tax)
    // The 2 % for the Minijob goes to the Minijob-Zentrale, not to the tax office.
    expect(list.find((s: any) => s.insurer === '98000006').groups.find((g: any) => g.code === 'St').amount).toBe(9_00)
  })
  test('the return goes into the outbox once', async () => {
    const { id } = await w.call('payroll.fileWageTax', { clientId, month: '2026-07' })
    const filing = w.db.one<any>('SELECT * FROM filings WHERE id = ?', [id])!
    expect([filing.type, filing.period]).toEqual(['LStA', '2026-07'])
  })
  test('files open', async () => {
    const paths = [`slips?month=2026-07`, 'journal?from=2026-07&to=2026-07', 'account?year=2026', 'statements?month=2026-07', 'contributions?month=2026-07', `booking/${runId}`, 'certificates?year=2026', `income/${ids[0]}`, `employer/${ids[0]}`]
    for (const path of paths) {
      const response = await w.fetch(`payroll/${clientId}/${path}`)
      expect([path, response.status]).toEqual([path, 200])
      expect(new TextDecoder().decode((await response.arrayBuffer()).slice(0, 5))).toBe('%PDF-')
    }
    for (const path of ['journal?from=2026-07&to=2026-07&format=xlsx', 'account?year=2026&format=xlsx', 'levies?year=2026', 'accident?year=2026', 'people']) expect((await w.fetch(`payroll/${clientId}/${path}`)).status).toBe(200)
  })
  test('a locked month cannot be changed', async () => {
    await expect(w.call('payroll.approve', { clientId, month: '2026-07' })).rejects.toThrow('festgeschrieben')
    expect(() => w.db.run('UPDATE payslips SET net = 0 WHERE runId = ?', [runId])).toThrow('festgeschrieben')
    expect(() => w.db.run('DELETE FROM payRuns WHERE id = ?', [runId])).toThrow('festgeschrieben')
  })
})

describe('corrections', () => {
  test('a raise for past months is paid with the next run, contributions stay with their month', async () => {
    const { clientId } = await firm()
    const id = await add(clientId)
    await lock(clientId, '2026-05')
    await lock(clientId, '2026-06')
    await w.call('payroll.changePerson', { clientId, id, validFrom: '2026-05-01', patch: { salary: 3_700_00 } })
    const m = await w.call('payroll.month', { clientId, month: '2026-07' })
    expect(m.rows[0].corrections.map((c: any) => [c.month, c.gross])).toEqual([['2026-05', 200_00], ['2026-06', 200_00]])
    expect(m.total.gross).toBe(3_700_00 + 400_00)
    const runId = await lock(clientId, '2026-07')
    const checks = (await w.call('payroll.postings', { clientId, month: '2026-07', runId })).checks
    expect(checks.every((k: any) => k.run === k.ledger)).toBe(true)
    // Nothing is left to correct.
    expect((await w.call('payroll.month', { clientId, month: '2026-08' })).rows[0].corrections).toEqual([])
    const [certificate] = (await w.call('payroll.year', { clientId, year: 2026 })).certificates
    expect(certificate.lines['3']).toBe(3 * 3_700_00)
  })
  test('a correction run repeats the last locked month and books only the difference', async () => {
    const { clientId } = await firm()
    const id = await add(clientId)
    const first = await lock(clientId, '2026-05')
    await expect(w.call('payroll.approve', { clientId, month: '2026-05', correction: true })).rejects.toThrow('nichts zu korrigieren')
    await w.call('payroll.saveMovement', { clientId, month: '2026-05', row: { employeeId: id, nr: '2030', amount: 1_000_00 } })
    const run = await w.call('payroll.approve', { clientId, month: '2026-05', correction: true })
    await w.call('payroll.lock', { clientId, id: run.id })
    const sums = w.db.all<{ runId: number; gross: number }>('SELECT runId, SUM(gross) AS gross FROM payslips WHERE clientId = ? GROUP BY runId', [clientId])
    expect(sums).toEqual([{ runId: first, gross: 3_500_00 }, { runId: run.id, gross: 1_000_00 }])
    expect(w.db.value('SELECT SUM(debit - credit) FROM postings WHERE clientId = ? AND account = ?', [clientId, '4120'])).toBe(4_500_00)
    const person = await w.call('payroll.person', { clientId, id })
    expect(person.slips.map((s: any) => s.gross)).toEqual([1_000_00, 3_500_00])
    expect((await w.fetch(`payroll/${clientId}/slip/${person.slips[0].id}`)).status).toBe(200)
  })
  test('estimated contributions are settled with the next statement', async () => {
    const { clientId } = await firm()
    const id = await add(clientId)
    await lock(clientId, '2026-05')
    const before = (await w.call('payroll.statements', { clientId, month: '2026-06' })).list[0]
    expect(before.estimated).toBe(true)
    await w.call('payroll.submitStatement', { clientId, month: '2026-06', insurer: AOK, date: '2026-06-24', ticket: '4711' })
    await w.call('payroll.setCell', { clientId, month: '2026-06', employeeId: id, nr: '2030', value: 500_00 })
    await lock(clientId, '2026-06')
    const june = (await w.call('payroll.statements', { clientId, month: '2026-06' })).list[0]
    const july = (await w.call('payroll.statements', { clientId, month: '2026-07' })).list[0]
    expect(june.total).toBe(before.total)
    expect(june.open).toBeGreaterThan(0)
    expect(july.carried).toBe(june.open)
  })
})

describe('social security notifications', () => {
  test('start, change of insurer, end', async () => {
    const { clientId } = await firm()
    const id = await add(clientId, { start: '2026-03-16' })
    const open = async () => (await w.call<any[]>('payroll.notices', { clientId })).filter((n) => n.state === 'open').map((n) => `${n.reason} ${n.start}`)
    expect(await open()).toEqual(['10 2026-03-16'])
    for (const month of ['2026-03', '2026-04', '2026-05']) await lock(clientId, month)
    await w.call('payroll.changePerson', { clientId, id, validFrom: '2026-05-01', patch: { insurer: TK } })
    await w.call('payroll.changePerson', { clientId, id, validFrom: '2026-06-01', patch: { end: '2026-06-30', endReason: 'employee' } })
    await lock(clientId, '2026-06')
    // 92: the yearly notice for the accident insurance, due in February.
    expect((await open()).sort()).toEqual(['10 2026-03-16', '11 2026-05-01', '30 2026-05-01', '31 2026-03-16', '92 2026-01-01'])
    const list = await w.call<any[]>('payroll.notices', { clientId })
    const pay = (reason: string) => Object.fromEntries(list.find((n) => n.reason === reason).fields)['Beitragspflichtiges Bruttoentgelt']
    // March 12 of 22 working days: 1,909.09; plus April: 5,409.09. Then two whole months.
    expect([pay('31'), pay('30')]).toEqual(['5409 EUR', '7000 EUR'])
  })
  test('a change after submission leads to a cancellation and a new notice', async () => {
    const { clientId } = await firm()
    const id = await add(clientId, { start: '2026-03-01' })
    const [first] = await w.call<any[]>('payroll.notices', { clientId })
    await w.call('payroll.submitNotice', { clientId, ids: [first.id], date: '2026-03-02', ticket: 'A1' })
    await w.call('payroll.changePerson', { clientId, id, validFrom: '2026-03-01', patch: { contributionGroup: '3111' } })
    const list = await w.call<any[]>('payroll.notices', { clientId })
    expect(list.filter((n) => n.state === 'open').map((n) => [n.reason, n.cancels !== null])).toContainEqual(['10', true])
    expect(list.filter((n) => n.state === 'open').length).toBe(2)
  })
})

test('Jahresausgleich in December returns what was too much', async () => {
  const { clientId } = await firm({ yearSettlement: 'always' })
  const id = await add(clientId, { start: '2024-01-01', salary: 3_000_00, church: 'rk' })
  await w.call('payroll.changePerson', { clientId, id, validFrom: '2026-07-01', patch: { salary: 4_000_00 } })
  await w.call('payroll.saveMovement', { clientId, month: '2026-10', row: { employeeId: id, nr: '2030', amount: 3_500_00 } })
  for (let m = 1; m <= 12; m++) await lock(clientId, `2026-${String(m).padStart(2, '0')}`)
  const [certificate] = (await w.call('payroll.year', { clientId, year: 2026 })).certificates
  // 45,500 EUR, class I, childless, 2.99: 5,683.00 a year (bmf-steuerrechner.de, 2026).
  expect([certificate.lines['3'], certificate.lines['4']]).toEqual([45_500_00, 5_683_00])
}, 20_000)

test('employee refunds: U1 for sick days', async () => {
  const { clientId } = await firm()
  const id = await add(clientId)
  setAbsence(w.db, clientId, { employeeId: id, kind: 'sick', start: '2026-07-06', end: '2026-07-10' })
  await lock(clientId, '2026-07')
  const [claim] = await w.call<any[]>('payroll.levyClaims', { clientId, year: 2026 })
  // 5 of 23 working days of 3,500 = 760.87, 70 % back.
  expect([claim.kind, claim.days, claim.pay, claim.refund]).toEqual(['U1', 5, 760_87, 532_61])
})

describe('rights', () => {
  test('ids of another client are refused', async () => {
    const a = await firm()
    const b = await firm()
    const id = await add(a.clientId)
    const runId = await lock(a.clientId, '2026-07')
    const calls: [string, object][] = [
      ['person', { id }], ['changePerson', { id, validFrom: '2026-01-01', patch: { salary: 1 } }], ['removePerson', { id }], ['saveRecurring', { row: { employeeId: id, nr: '1300', amount: 100, start: '2026-01-01' } }], ['setCell', { month: '2026-08', employeeId: id, nr: '1100', value: 3 }],
      ['slip', { month: '2026-07', employeeId: id }], ['payments', { runId }], ['markPaid', { month: '2026-07', runId, refs: ['x'], date: '2026-07-31' }], ['postings', { month: '2026-07', runId }], ['reopen', { id: runId }], ['lock', { id: runId }],
    ]
    for (const [name, input] of calls) await expect(w.call(`payroll.${name}`, { clientId: b.clientId, ...input })).rejects.toThrow()
    for (const path of [`booking/${runId}`, `income/${id}`, `slip/${(await w.call('payroll.person', { clientId: a.clientId, id })).slips[0].id}`]) expect((await w.fetch(`payroll/${b.clientId}/${path}`)).status).toBe(404)
  })
  test('without a session nothing opens', async () => {
    const { clientId } = await firm()
    expect((await w.fetch(`payroll/${clientId}/people`, { headers: { cookie: '' } })).status).toBe(401)
  })
})

describe('checks and imports', () => {
  test('numbers with check digits', () => {
    // Examples of the pension insurance, the BZSt and the Bundesagentur.
    expect([isSvNumber('15070649C103'), isSvNumber('15070649C104')]).toEqual([true, false])
    expect([isTaxId('65929970489'), isTaxId('65929970488')]).toEqual([true, false])
    expect([isCompanyNumber('67450665'), isCompanyNumber('67450664')]).toEqual([true, false])
  })
  test('missing data stop the approval in plain words', async () => {
    const { clientId } = await firm()
    await add(clientId, { taxClass: null })
    await expect(w.call('payroll.approve', { clientId, month: '2026-07' })).rejects.toThrow('Die Steuerklasse fehlt')
  })
  test('LODAS file', () => {
    const file = readMovements('[Allgemein]\r\nZiel=LODAS\r\n[Satzbeschreibung]\r\n1;u_lod_bwd_buchung_standard;abrechnung_zeitraum#bwd;pnr#bwd;la_eigene#bwd;bs_nr#bwd;bs_wert_butab#bwd;kostenstelle#bwd;\r\n[Bewegungsdaten]\r\n1;01.07.2026;11;1000;1;151,50;"100";\r\n1;01.07.2026;12;1300;2;250,00;"200";\r\n', '2026-07')
    expect(file.rows.map((r) => [r.person, r.nr, r.quantity, r.amount, r.cost])).toEqual([['11', '1000', 151.5, null, '100'], ['12', '1300', null, 250_00, '200']])
    expect(() => readMovements('[Satzbeschreibung]\n1;u_lod_bwd_buchung_standard;abrechnung_zeitraum#bwd;pnr#bwd;\n[Bewegungsdaten]\n1;01.06.2026;11;', '2026-07')).toThrow('Juni 2026')
  })
  test('time file of Lohn und Gehalt', () => {
    const file = readMovements('1001;1;07/2026\r\n11;4;U;1600;7,50;1,00;;;;100;;\r\n11;5;1;1000;8,00;1,00;;;;100;;\r\n11;6;1;1000;7,50;1,00;;;;100;;\r\n12;;;1300;;;250,00;;;200;;Prämie', '2026-07')
    expect(file.rows.map((r) => [r.person, r.nr, r.quantity, r.value])).toEqual([['12', '1300', null, 250], ['11', '1000', 15.5, null]])
    expect(file.skipped.length).toBe(1)
  })
  test('employee list: what is exported can be read again', async () => {
    const a = await firm()
    const b = await firm()
    await add(a.clientId, { church: 'ev', costs: [{ nr: '100', percent: 100 }] })
    const csv = await (await w.fetch(`payroll/${a.clientId}/people`)).text()
    const form = new FormData()
    form.append('file', new File([csv], 'liste.csv'))
    form.append('commit', '1')
    const result = (await (await w.fetch(`payroll/${b.clientId}/import/people`, { method: 'POST', body: form })).json()) as any
    expect([result.stored, result.rows[0].problems]).toEqual([1, []])
    const [row] = await w.call<any[]>('payroll.people', { clientId: b.clientId })
    expect([row.name, row.salary, row.stops]).toEqual(['Muster, Kim', 3_500_00, 0])
  })
  test('employee list: no cell runs as a formula in Excel, and a phone number survives the way back', async () => {
    const a = await firm()
    const b = await firm()
    await add(a.clientId, { phone: '+49 791 123', jobTitle: '-2+3|cmd', department: '\t=1+1', notice: 'x' })
    const text = await (await w.fetch(`payroll/${a.clientId}/people`)).text()
    expect(text).toContain(`"'+49 791 123"`)
    expect(text).toContain(`"'-2+3|cmd"`)
    expect(text).not.toMatch(/"[=+\-@\t]/)
    const form = new FormData()
    form.append('file', new File([text], 'liste.csv'))
    form.append('commit', '1')
    await w.fetch(`payroll/${b.clientId}/import/people`, { method: 'POST', body: form })
    const [row] = await w.call<any[]>('payroll.people', { clientId: b.clientId })
    expect((await w.call<any>('payroll.person', { clientId: b.clientId, id: row.id })).record).toMatchObject({ phone: '+49 791 123', jobTitle: '-2+3|cmd' })
  })
})
