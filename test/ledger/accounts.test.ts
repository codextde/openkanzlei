import { expect, test } from 'bun:test'
import { registerAccounts, unregisterAccounts } from '../../src/server/modules/ledger/accounts.ts'
import { getChart } from '../../src/server/modules/ledger/chart.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { balances, post } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const { db, call } = await world()
const state = (id: number) => Object.fromEntries([...balances(db, id, fiscalYearAt(db, id, '2026-06-01')!)].flatMap(([k, v]) => (v.balance ? [[k, v.balance]] : [])))
const hotel = [
  { nr: '8305', name: 'Erlöse Logis', like: '8300' },
  { nr: '8405', name: 'Erlöse Frühstück Getränke', like: '8400', bwa: 'sonst_erloese' },
  { nr: '4765', name: 'Kommission Buchungsportale', kind: 'expense' as const, auto: 'RC13BEU19' as const, bwa: 'werbung_reise', hgb: 'guv.8', eur: 'aus.183' },
]

test('accounts of a pack work at once: automatic VAT, place in the BWA, one copy per client', () => {
  const c = testClient(db)
  const other = testClient(db)
  expect(registerAccounts(db, c, hotel, { source: 'pack:hotel' })).toEqual({ added: ['8305', '8405', '4765'], kept: [] })
  const chart = getChart(db, c)
  expect(chart.get('8305')).toMatchObject({ name: 'Erlöse Logis', kind: 'revenue', auto: 'UST7', bwa: 'umsatz', own: true, like: '8300' })
  expect(chart.get('8405')).toMatchObject({ auto: 'UST19', bwa: 'sonst_erloese' })
  expect(getChart(db, other).get('8305')).toBeUndefined()
  // 107.00 with 7 %: 100 + 7. 200.00 commission from another member state: 38 owed and deducted, § 13b UStG.
  post(db, c.id, [{ date: '2026-03-01', amount: 10700, side: 'S', account: '1200', contra: '8305' }, { date: '2026-03-02', amount: 20000, side: 'H', account: '1200', contra: '4765' }])
  expect(state(c.id)).toEqual({ '1200': -9300, '8305': -10000, '1771': -700, '4765': 20000, '1577': 3800, '1787': -3800 })
})

test('longer account numbers: four digits are filled up', () => {
  const c = testClient(db, { accountLength: 6 })
  expect(registerAccounts(db, c, [hotel[0]!, { nr: '830501', name: 'Logis Nebenhaus', like: '8305' }], { source: 'pack:hotel' }).added).toEqual(['830500', '830501'])
  expect(getChart(db, c).get('830501')).toMatchObject({ auto: 'UST7', name: 'Logis Nebenhaus' })
})

test('a second run updates the pack and leaves the own accounts of the firm alone', async () => {
  const c = testClient(db)
  await call('ledger.saveAccount', { clientId: c.id, nr: '8305', name: 'Vermietung Saal', basedOn: '8400' })
  expect(registerAccounts(db, c, hotel, { source: 'pack:hotel' })).toEqual({ added: ['8405', '4765'], kept: [{ nr: '8305', reason: 'Das Konto gibt es schon als „Vermietung Saal“.' }] })
  expect(registerAccounts(db, c, [{ ...hotel[1]!, name: 'Getränke Frühstück' }], { source: 'pack:hotel' }).added).toEqual(['8405'])
  expect(getChart(db, c).get('8405')!.name).toBe('Getränke Frühstück')
  // With postings the tax of an account must not change under them.
  post(db, c.id, [{ date: '2026-03-01', amount: 11900, side: 'S', account: '1200', contra: '8405' }])
  expect(registerAccounts(db, c, [{ ...hotel[1]!, auto: 'UST7' }], { source: 'pack:hotel' }).kept).toEqual([{ nr: '8405', reason: 'Auf dem Konto ist gebucht, Art und Steuer bleiben.' }])
  expect(getChart(db, c).get('8405')!.auto).toBe('UST19')
  expect(unregisterAccounts(db, c, 'pack:hotel')).toEqual({ removed: ['4765'], kept: ['8405'] })
  expect(getChart(db, c).get('4765')?.name).not.toBe('Kommission Buchungsportale')
})

test('nonsense is refused with the account it is about', () => {
  const c = testClient(db)
  const add = (account: object) => () => registerAccounts(db, c, [account as never], { source: 'pack:hotel' })
  expect(add({ nr: '49951', name: 'Zu lang', like: '4980' })).toThrow('49951')
  expect(add({ nr: '4765', name: 'Ohne Vorlage' })).toThrow('4765')
  expect(add({ nr: '4765', name: 'Falsche Vorlage', like: '4711' })).toThrow('4711')
  expect(add({ nr: '4765', name: 'Falsche Steuer', like: '4980', auto: 'UST23' })).toThrow('UST23')
  expect(add({ nr: '4765', name: 'Falsche Zeile', like: '4980', bwa: 'spass' })).toThrow('spass')
  expect(add({ nr: '4765', name: 'Falsche Position', like: '4980', hgb: 'guv.99' })).toThrow('guv.99')
  expect(getChart(db, c).get('4765')?.own).toBeUndefined()
})
