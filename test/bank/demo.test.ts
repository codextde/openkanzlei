import { expect, test } from 'bun:test'
import { createApp } from '../../src/server/app.ts'
import { addDays } from '../../src/core/dates.ts'
import { Db } from '../../src/server/db.ts'
import { demoClient, demoEnd, seedDemo } from '../../src/server/demo.ts'
import { modules } from '../../src/server/modules/index.ts'
import { bankAccounts, reconcile } from '../../src/server/modules/bank/accounts.ts'
import { checkChain } from '../../src/server/modules/bank/importer.ts'
import { proposalsFor, toTransaction } from '../../src/server/modules/bank/proposals.ts'

test('Demo: Auszüge und Buchführung unterscheiden sich nur um die offenen Umsätze', async () => {
  const db = new Db(':memory:')
  createApp({ db, modules })
  const start = performance.now()
  await seedDemo(db, { bank: modules.bank })
  expect(performance.now() - start).toBeLessThan(10_000)
  // The demo asks nobody for a rate; one counts for seven days, and holidays move payments to the front.
  for (const days of [5, 12]) db.run("INSERT INTO fxRates VALUES ('USD', ?, 1.06)", [addDays(demoEnd(), -days)])
  let open = 0
  let proposed = 0
  for (const key of ['brandt', 'linde', 'nordlicht', 'weber', 'petersen'] as const) {
    const client = demoClient(db, key)
    for (const a of bankAccounts(db, client.id)) {
      const state = reconcile(db, a, demoEnd())
      expect(state, key).toMatchObject({ start: 0, lone: { count: 0 }, shifted: 0 })
      expect(state.difference).toBe(state.open.amount)
      expect(checkChain(db, a.id).filter((s) => s.gap)).toEqual([])
      const rows = db.all<Parameters<typeof toTransaction>[0]>('SELECT * FROM bankTransactions t WHERE bankAccountId = ? AND archived = 0 AND NOT EXISTS (SELECT 1 FROM bankLinks l WHERE l.transactionId = t.id)', [a.id]).map(toTransaction)
      open += rows.length
      proposed += [...proposalsFor(db, client, a, rows).values()].filter((p) => p.confidence >= 0.75).length
    }
  }
  expect(db.value('SELECT COUNT(*) FROM bankReturns')).toBe(1)
  expect(db.value<number>('SELECT COUNT(*) FROM bankTransactions WHERE archived = 1')).toBeGreaterThan(3)
  expect(db.value<number>("SELECT COUNT(*) FROM bankAccounts WHERE currency = 'USD'")).toBe(1)
  expect(open).toBeGreaterThanOrEqual(12)
  expect(open - proposed).toBeLessThanOrEqual(1)
  expect(db.all('SELECT kind, currency FROM bankRuns WHERE documentId IS NOT NULL ORDER BY id')).toEqual([{ kind: 'transfer', currency: 'EUR' }, { kind: 'debit', currency: 'EUR' }])
  expect(db.value<number>("SELECT COUNT(*) FROM bankRecalls WHERE kind = 'recall'")).toBe(1)
  expect(db.value<number>("SELECT COUNT(*) FROM bankPayments WHERE currency = 'USD' AND abroad IS NOT NULL")).toBe(1)
  expect(db.one("SELECT format, lineCount > 3 AS lines FROM bankStatements WHERE format = 'pdf'")).toEqual({ format: 'pdf', lines: 1 })
})
