/** A civil servant beside an employee of a municipality: own accounts, two pension funds, the cash office, the certificate. */
import { beforeAll, expect, test } from 'bun:test'
import { makeSvNumber } from '../../src/core/payroll/checks.ts'
import { certificate } from '../../src/core/payroll/reports.ts'
import { newPlace } from '../../src/core/payroll/tariff.ts'
import { getClient } from '../../src/server/access.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { effective } from '../../src/server/modules/payroll/effective.ts'
import { payrollSettings } from '../../src/server/modules/payroll/settings.ts'
import { type World, world } from '../helpers.ts'
import { pensionFund } from './locked.ts'
import { type Town, town } from '../public/town.ts'

const IBAN = 'DE89370400440532013000'
let w: World
let t: Town
let runId: number
const at = (extra: object = {}) => ({ clientId: t.clientId, ...extra })
const sum = (account: string) => w.db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [t.clientId, account])!
const common = { birthDate: '1988-04-02', street: 'Weg 1', zip: '59999', city: 'Musterau', start: '2024-01-01', taxClass: 1, taxIdNumber: '40817264370', costs: [{ nr: '111', percent: 100 }] }

beforeAll(async () => {
  w = await world()
  t = await town(w, { opening: { 1891: 500_000_00, 2011: -500_000_00 } })
  w.db.run("UPDATE clients SET taxNumber = '303/5700/0016', taxOffice = '5303' WHERE id = ?", [t.clientId])
  const s = payrollSettings(getClient(w.db, t.clientId))
  saveClientSetting(w.db, t.clientId, 'payroll', {
    ...s, companyNumber: '99000014', since: '2026-01', insurers: { '15027365': { iban: IBAN, debit: false } }, taxAccount: { iban: IBAN, debit: false },
    publicPay: { ...s.publicPay, funds: [pensionFund({ member: '410 22 08', iban: IBAN })] }, officials: { fundName: 'Versorgungskasse Musterland', fundMember: '4711', fundIban: 'DE02120300000000202051', rates: [{ from: '2026-01', percent: 40 }] },
  })
  await w.call('payroll.createPerson', at({ record: { ...common, firstName: 'Eva', lastName: 'Kern', insurer: '15027365', svNumber: makeSvNumber('15', '1988-04-02', 'K', '01'), activityKey: '713022211', hazardClass: '310', iban: 'DE75512108001245126199', tariff: newPlace('tvoed-vka', 'E6', 3, '2025-03-01'), week: [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0] } }))
  await w.call('payroll.createPerson', at({ record: { ...common, firstName: 'Ole', lastName: 'Brink', kind: 'official', personGroup: '', contributionGroup: '0000', iban: 'DE02120300000000202051', taxIdNumber: '43928377114', privateHealth: 600_00, tariff: { ...newPlace('beamte-nw', 'A 10', 6, '2025-03-01'), fund: false }, week: [8.2, 8.2, 8.2, 8.2, 8.2, 0, 0], official: { career: 'g', partner: 'full', region: 3, aid: 280_00 } } }))
  runId = (await w.call('payroll.approve', at({ month: '2026-07' }))).id
  await w.call('payroll.lock', at({ id: runId }))
}, 60_000)

test('pay on 5011, the levy on 5121, the Beihilfe on 5041; the employee stays on 5012, 5022, 5032', async () => {
  const pay = 4_181_64 + 173_50 + 117_25
  expect([sum('5011'), sum('5121'), sum('5041')]).toEqual([pay, Math.round(pay * 0.4), 280_00])
  expect([sum('5012'), sum('5022'), sum('5032')].every((n) => n > 0)).toBe(true)
  const { checks } = await w.call('payroll.postings', at({ month: '2026-07', runId }))
  expect(checks.map((k: any) => k.run)).toEqual(checks.map((k: any) => k.ledger))
})

test('two funds get their own payment, and the cash office pays each from its own account', async () => {
  const list = await w.call<any[]>('payroll.payments', at({ runId }))
  const funds = list.filter((p) => p.ref.includes(':fund:'))
  expect(funds.map((p) => [p.name, p.problem])).toEqual([[expect.stringContaining('VBL'), null], ['Versorgungskasse Musterland', null]])
  await w.call('public.saveOfficer', at({ userId: w.db.value<number>("SELECT id FROM users WHERE email = 'admin@test.example'")!, role: 'order' }))
  await w.call('payroll.pay', at({ runId, refs: list.map((p) => p.ref) }))
  const items = w.db.all<{ account: string; amount: number; name: string }>("SELECT i.account, i.amount, p.name FROM publicItems i JOIN partners p ON p.id = i.partnerId WHERE i.clientId = ? AND i.text LIKE '%umlage%' OR i.clientId = ? AND i.text LIKE '%Zusatzversorgung%'", [t.clientId, t.clientId])
  const levy = funds.find((p) => p.name.startsWith('Versorgungskasse')).amount
  expect(items.filter((i) => i.name === 'Versorgungskasse Musterland').map((i) => [i.account, i.amount])).toEqual([['5121', levy]])
  expect(items.filter((i) => i.name.includes('VBL')).every((i) => i.account === '5022' || i.account === '5012')).toBe(true)
}, 60_000)

test('certificate: pay and tax, line 24 b for the Beihilfe, nothing in lines 22, 23 and 25 to 27', () => {
  const id = w.db.value<number>("SELECT id FROM employees WHERE clientId = ? AND lastName = 'Brink'", [t.clientId])!
  const slip = effective(w.db, t.clientId, '2026-01', '2026-12').get(id)!.get('2026-07')!
  expect(slip.grade).toBe('A 10, Stufe 6')
  const { lines } = certificate([slip])
  expect(lines).toEqual({ 3: slip.gross, 4: slip.tax.regular.wage, '24b': 280_00 })
  // A member of a statutory insurer: line 24 a.
  const other = { ...slip, lines: slip.lines.map((l) => (l.nr === '9035' ? { ...l, lstb: '24a' } : l)) }
  expect(certificate([other]).lines['24a']).toBe(280_00)
})

test('two accounts at the VBL: each payment takes the products of its own people', async () => {
  const clientId = t.clientId
  await w.call('payroll.savePensionFund', at({ fund: { ...pensionFund({ member: '410 22 09', iban: IBAN }), id: null } }))
  await w.call('payroll.createPerson', at({ record: { ...common, firstName: 'Ina', lastName: 'Lohse', start: '2026-08-01', insurer: '15027365', svNumber: makeSvNumber('15', '1988-04-02', 'L', '02'), activityKey: '713022211', hazardClass: '310', iban: 'DE75512108001245126199', costs: [{ nr: '211', percent: 100 }], tariff: { ...newPlace('tvoed-vka', 'E8', 3, '2026-08-01'), fund: 'k2' }, week: [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0] } }))
  const { id } = await w.call('payroll.approve', at({ month: '2026-08' }))
  await w.call('payroll.lock', at({ id }))
  const funds = (await w.call<any[]>('payroll.payments', at({ runId: id }))).filter((p) => p.text.includes('Zusatzversorgung'))
  expect(funds.map((p) => p.text.slice(0, 9)).sort()).toEqual(['410 22 08', '410 22 09'])
  await w.call('payroll.pay', at({ runId: id, refs: funds.map((p) => p.ref) }))
  const products = (member: string) => w.db.all<{ product: string; amount: number }>("SELECT product, SUM(amount) AS amount FROM publicItems WHERE clientId = ? AND text LIKE ? GROUP BY product", [clientId, `${member} Zusatzversorgung August%`]).map((i) => [i.product, i.amount])
  const paid = (member: string) => funds.find((p) => p.text.startsWith(member)).amount
  expect([products('410 22 08'), products('410 22 09')]).toEqual([[['111', paid('410 22 08')]], [['211', paid('410 22 09')]]])
}, 60_000)
