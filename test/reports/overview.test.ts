import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { explainBwa } from '../../src/core/reports/explain.ts'
import { addFiscalYear, fiscalYearAt, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { demoClient, demoNumbers, seedDemo } from '../../src/server/demo.ts'
import { modules } from '../../src/server/modules/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { liquidity } from '../../src/server/modules/bank/liquidity.ts'
import { overview as accounts } from '../../src/server/modules/opos/accounts.ts'
import { clientOverview, vatStatus } from '../../src/server/modules/reports/overview.ts'
import { bwa, bwaRow, cashflow, eur, hgbStatement, lastMonth } from '../../src/server/modules/reports/service.ts'
import { trialBalance } from '../../src/server/modules/reports/tables.ts'
import { testClient, world } from '../helpers.ts'

const { db } = await world()
const at = (date: string, account: string, contra: string, amount: number, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: amount * 100, side: 'S', account, contra, ...extra })

test('demo firm: every balance sheet balances or names the accounts, trial balances agree, one result everywhere', async () => {
  const demo = await world()
  await seedDemo(demo.db, { ledger: modules.ledger, reports: modules.reports })
  for (const key of Object.keys(demoNumbers) as (keyof typeof demoNumbers)[]) {
    const c = demoClient(demo.db, key)
    for (const fy of fiscalYears(demo.db, c.id)) {
      const where = `${key} ${fy.name}`
      const s = hgbStatement(demo.db, c.id, fy)
      expect([where, s.difference + s.unassigned.reduce((n, a) => n + a.amount, 0)]).toEqual([where, 0])
      if (c.profitMethod === 'bilanz') expect([where, s.difference]).toEqual([where, 0])
      const t = trialBalance(demo.db, c, fy, null)
      expect([where, t.agrees, t.sums.ledger.yearDebit]).toEqual([where, true, t.sums.ledger.yearCredit])
      const flow = cashflow(demo.db, c.id, fy)
      const row = (id: string) => flow.rows.find((r) => r.id === id)!.amount
      expect([where, row('opening') + row('change')]).toEqual([where, row('closing')])
      if (c.profitMethod === 'bilanz') expect([where, bwaRow(bwa(demo.db, c.id, fy, { month: fy.end.slice(0, 7) }), 'vorl_ergebnis').cumulated]).toEqual([where, s.profit])
      else expect(eur(demo.db, c.id, fy).profit).toBe(eur(demo.db, c.id, fy).income - eur(demo.db, c.id, fy).expenses)
    }
  }
})

test('trial balance: opening, month, year, balance; customers appear as one sum', () => {
  const c = testClient(db)
  post(db, c.id, [at('2026-01-01', '1200', '9000', 1_000, { phase: 'open' }), at('2026-01-10', '10001', '8400', 1_190), at('2026-02-10', '1200', '10001', 500)])
  const t = trialBalance(db, c, fiscalYearAt(db, c.id, '2026-01-01')!, '2026-02')
  expect(t.ledger.find((r) => r.nr === '1200')).toMatchObject({ opening: 100_000, debit: 50_000, credit: 0, yearDebit: 50_000, balance: 150_000 })
  expect(t.ledger.find((r) => r.nr === '1400')).toMatchObject({ kind: 'collective', debit: 0, credit: 50_000, yearDebit: 119_000, balance: 69_000 })
  expect(t.customers.map((r) => [r.nr, r.balance])).toEqual([['10001', 69_000]])
  expect(t.agrees).toBe(true)
})

test('the explanation names the account behind the change and what is still missing', () => {
  const c = testClient(db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, c.id, '2026-01-01')
  const months = ['01', '02', '03']
  post(db, c.id, [
    ...months.flatMap((m) => [at(`2025-${m}-05`, '1200', '8200', 10_000, { taxKey: '40' }), at(`2025-${m}-06`, '4120', '1200', 3_000), at(`2025-${m}-07`, '4210', '1200', 1_000)]),
    ...months.map((m) => at(`2026-${m}-05`, '1200', '8200', 12_000, { taxKey: '40' })), ...months.slice(0, 2).map((m) => at(`2026-${m}-07`, '4210', '1200', 1_000)), at('2026-03-20', '4600', '1200', 2_500),
  ])
  const { title, points } = explainBwa(bwa(db, c.id, fiscalYearAt(db, c.id, '2026-01-01')!, { month: '2026-03' }))
  // 12,000 - 2,500 = 9,500 this March. The rent is missing, so nothing is compared with last March.
  expect(title).toBe('Im März 2026 blieben bisher 9.500 € übrig, der Monat ist noch nicht vollständig gebucht.')
  const text = points.map((p) => p.text).join('\n')
  expect(text).toContain('Der Umsatz ist um 20 % gestiegen, auf 12.000 €.')
  expect(text).toMatch(/Werbe-\/Reisekosten: 2\.500 € mehr/)
  expect(text).toContain('Raumkosten fehlen in diesem Monat, sonst sind es im Schnitt 1.000 €.')
  expect(text).toContain('Personalkosten sind in diesem Jahr noch nicht gebucht. Im Vorjahr waren es bis hierher 9.000 €.')
})

test('depreciation that is not booked yet is no saving', () => {
  const c = testClient(db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, c.id, '2026-01-01')
  post(db, c.id, [
    at('2025-11-05', '1200', '8200', 9_000, { taxKey: '40' }), at('2025-12-05', '1200', '8200', 10_000, { taxKey: '40' }), at('2025-12-31', '4830', '0210', 3_600), at('2025-12-20', '4600', '1200', 700), at('2025-12-28', '2110', '1200', 900),
    at('2026-11-05', '1200', '8200', 9_000, { taxKey: '40' }), at('2026-12-05', '1200', '8200', 10_000, { taxKey: '40' }), at('2026-12-20', '4600', '1200', 200),
  ])
  const explain = (month: string) => explainBwa(bwa(db, c.id, fiscalYearAt(db, c.id, '2026-01-01')!, { month }))
  const december = explain('2026-12')
  expect(december.title).toBe('Im Dezember 2026 blieben bisher 9.800 € übrig, der Monat ist noch nicht vollständig gebucht.')
  expect(december.points.filter((p) => p.tone === 'good')).toEqual([])
  const text = december.points.map((p) => `${p.tone}: ${p.text}`).join('\n')
  expect(text).toContain('warn: Abschreibungen sind noch nicht gebucht. Im ganzen Vorjahr waren es 3.600 €.')
  expect(text).toMatch(/plain: Werbe-\/Reisekosten: 500 € weniger/)
  // Without a single entry a line is left out.
  expect(text).not.toContain('Zinsaufwand')
  expect(explain('2026-11').title).toBe('Im November 2026 blieben 9.000 € übrig, so viel wie 2025.')
  // Booked every month last year and not in January: one warning, not two.
  const monthly = testClient(db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, monthly.id, '2026-01-01')
  post(db, monthly.id, [...Array.from({ length: 12 }, (_, m) => at(`2025-${String(m + 1).padStart(2, '0')}-28`, '4830', '0210', 300)), at('2026-01-05', '1200', '8200', 9_000, { taxKey: '40' })])
  const january = explainBwa(bwa(db, monthly.id, fiscalYearAt(db, monthly.id, '2026-01-01')!, { month: '2026-01' }))
  expect(january.points.filter((p) => p.text.includes('Abschreibungen'))).toEqual([{ tone: 'warn', text: 'Abschreibungen fehlen in diesem Monat, sonst sind es im Schnitt 300 €. Das Ergebnis ist um diesen Betrag zu gut.' }])
})

test('overview of a client: month against last year, bank, open items', () => {
  const c = testClient(db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, c.id, '2026-01-01')
  post(db, c.id, [at('2025-03-05', '1200', '8200', 1_000, { taxKey: '40' }), at('2026-03-05', '1200', '8200', 1_500, { taxKey: '40' }), at('2026-03-06', '10001', '8200', 300, { taxKey: '40', doc1: 'R1' })])
  const fy = fiscalYearAt(db, c.id, '2026-01-01')!
  expect(lastMonth(db, fy)).toBe('2026-03')
  expect(clientOverview(db, c, fy)).toMatchObject({ month: '2026-03', turnover: { value: 180_000, previous: 100_000 }, bank: { value: 250_000 }, receivables: { open: 30_000 }, payables: { open: 0 } })
})

test('one figure, one source: the overview says what the bank and the open items say, with the day', () => {
  const c = testClient(db)
  const overdue = (kind: 'customer' | 'supplier', day: string) => accounts(db, c.id, kind, day).reduce((n, r) => n + r.overdue, 0)
  post(db, c.id, [at('2026-01-05', '1200', '8200', 1_000, { taxKey: '40' }), at('2026-01-06', '10001', '8200', 500, { taxKey: '40', doc1: 'R1' }), at('2026-01-07', '8200', '10001', 200, { taxKey: '40', doc1: 'G1' })])
  const fy = fiscalYearAt(db, c.id, '2026-01-01')!
  // Without a statement the books know best.
  expect(clientOverview(db, c, fy, '2026-01')).toMatchObject({ day: '2026-01-31', bank: { value: 100_000, from: '2026-01-31', to: '2026-01-31' } })
  const account = db.insert('bankAccounts', { clientId: c.id, name: 'Girokonto', account: '1200', createdAt: '2026-01-01' })
  const statement = (toDate: string, closing: number) => db.insert('bankStatements', { clientId: c.id, bankAccountId: account, format: 'camt', toDate, closing, lineSum: 0, lineCount: 0, createdAt: toDate })
  statement('2026-01-29', 90_000)
  statement('2026-03-27', 40_000)
  expect(clientOverview(db, c, fy, '2026-01').bank).toEqual({ value: 90_000, from: '2026-01-29', to: '2026-01-29' })
  // A credit note that is due does not make the late invoice smaller; the list of open items counts the same way.
  const march = clientOverview(db, c, fy, '2026-03')
  expect(march).toMatchObject({ day: '2026-03-31', bank: { value: 40_000, from: '2026-03-27' }, receivables: { open: 30_000, overdue: 50_000 } })
  expect(march.receivables.overdue).toBe(overdue('customer', '2026-03-31'))
  expect(liquidity(db, c)).toMatchObject({ balance: 40_000, incoming: 30_000, outgoing: 0 })
  // On 5 January nothing was late yet, whatever the day is today.
  expect(overdue('customer', '2026-01-31')).toBe(clientOverview(db, c, fy, '2026-01').receivables.overdue)
})

test('VAT return: § 18 UStG, tenth day, one month more with a permanent extension, weekends move on', () => {
  const day = '2026-11-15'
  // October is due on 10 November, with the extension on 10 December.
  expect(vatStatus(db, testClient(db), day)).toMatchObject({ state: 'missing', period: '2026-10', due: '2026-11-10', overdue: true })
  expect(vatStatus(db, testClient(db, { vatExtension: true }), day)).toMatchObject({ due: '2026-12-10', overdue: false })
  // 10 October 2026 is a Saturday.
  expect(vatStatus(db, testClient(db, { vatPeriod: 'quarter' }), day)).toMatchObject({ period: '2026-Q3', label: '3. Quartal 2026', due: '2026-10-12', overdue: true })
  expect(vatStatus(db, testClient(db, { vatPeriod: 'quarter' }), '2026-02-01')).toMatchObject({ period: '2025-Q4' })
  expect(vatStatus(db, testClient(db, { vatMethod: 'none', vatPeriod: 'none' }), day).state).toBe('none')
})
