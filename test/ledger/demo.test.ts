import { beforeAll, expect, test } from 'bun:test'
import { createApp } from '../../src/server/app.ts'
import { Db } from '../../src/server/db.ts'
import { demoClient, demoYear, seedDemo } from '../../src/server/demo.ts'
import { modules } from '../../src/server/modules/index.ts'

let db: Db
beforeAll(async () => {
  db = new Db(':memory:')
  createApp({ db, modules })
  await seedDemo(db, { assets: modules.assets, vat: modules.vat, cash: modules.cash })
}, 60_000)
const y = demoYear()

test('§ 12 Abs. 2 Nr. 15 UStG: food in the café has 19 % until 31.12.2025 and 7 % from 1.1.2026', () => {
  const linde = demoClient(db, 'linde').id
  const food = (code: string, when: string) => db.value<number>(`SELECT COUNT(*) FROM postings p JOIN entries e ON e.id = p.entryId WHERE p.clientId = ? AND p.vatRole = 'base' AND p.vatCode = ? AND p.date ${when} '2026-01-01' AND e.text LIKE '%Speisen%'`, [linde, code])!
  expect(food('UST7', '<')).toBe(0)
  expect(food('UST19', '>=')).toBe(0)
  expect(food('UST19', '<')).toBeGreaterThan(40)
  if (y > 2025) expect(food('UST7', '>=')).toBeGreaterThan(4)
})

test('the VAT of the year before the first one is paid by 10 February', () => {
  const brandt = demoClient(db, 'brandt').id
  const paid = db.all<{ amount: number; contra: string }>("SELECT amount, contra FROM entries WHERE clientId = ? AND account = '1790' AND side = 'S' AND phase = 'run' AND date BETWEEN ? AND ?", [brandt, `${y - 1}-01-01`, `${y - 1}-02-12`])
  expect(paid).toEqual([{ amount: 2_370_000, contra: '1200' }])
})

test('opening balances add up, the difference of the assets is the capital of the owner', () => {
  const open = (key: 'linde' | 'weber' | 'petersen' | 'brandt' | 'nordlicht', like: string) =>
    db.value<number>("SELECT SUM(p.debit - p.credit) FROM postings p JOIN fiscalYears f ON f.id = p.fiscalYearId WHERE p.clientId = ? AND p.phase = 'open' AND f.start = ? AND p.account LIKE ?", [demoClient(db, key).id, `${y - 1}-01-01`, like]) ?? 0
  for (const key of ['linde', 'weber', 'petersen', 'brandt', 'nordlicht'] as const) expect([key, open(key, '9%')]).toEqual([key, 0])
  expect([open('linde', '2010'), open('weber', '0880'), open('petersen', '0880')]).toEqual([-2_611_000, -8_530_000, -650_000])
})

test('§ 14 Abs. 4 Nr. 4 UStG: invoice numbers run through without gaps and in the order of the days', () => {
  for (const [key, accounts, from] of [['brandt', "'8400','8125'", 5], ['nordlicht', "'4400','4336','4338'", 4]] as const) {
    for (const year of [y - 1, y]) {
      const list = db.all<{ doc1: string }>(`SELECT doc1 FROM entries WHERE clientId = ? AND side = 'S' AND contra IN (${accounts}) AND doc1 IS NOT NULL AND date LIKE ? ORDER BY date, CAST(substr(doc1, ${from + 1}) AS INTEGER)`, [demoClient(db, key).id, `${year}-%`])
      expect(list.length).toBeGreaterThan(10)
      expect(list.map((e) => Number(e.doc1.slice(from)))).toEqual(list.map((_, i) => i + 1))
    }
  }
})

test('nobody overdraws the bank or the cash box', () => {
  for (const [key, accounts] of [['brandt', ['1200', '1000']], ['linde', ['1800', '1600']], ['nordlicht', ['1800']], ['weber', ['1200']], ['petersen', ['1200', '1000']]] as const) {
    for (const account of accounts) {
      const days = db.all<{ date: string; total: number }>('SELECT date, SUM(debit - credit) AS total FROM postings WHERE clientId = ? AND account = ? GROUP BY date ORDER BY date', [demoClient(db, key).id, account])
      let balance = 0
      const lowest = Math.min(...days.map((d) => (balance += d.total)))
      expect([key, account, lowest >= 0, lowest]).toEqual([key, account, true, lowest])
    }
  }
})

test('a module that fails is named with its reason', async () => {
  const other = new Db(':memory:')
  createApp({ db: other, modules })
  await expect(seedDemo(other, { broken: { api: {}, demo: async () => { throw new Error('Kein Platz') } } })).rejects.toThrow('Demodaten von „broken“: Kein Platz')
})
