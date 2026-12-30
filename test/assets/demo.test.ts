import { beforeAll, expect, test } from 'bun:test'
import { createApp } from '../../src/server/app.ts'
import { getClient } from '../../src/server/access.ts'
import { Db } from '../../src/server/db.ts'
import { demoYear, seedDemo } from '../../src/server/demo.ts'
import type { Client } from '../../src/server/module.ts'
import { reconcile } from '../../src/server/modules/assets/capture.ts'
import { buildReport } from '../../src/server/modules/assets/reports.ts'
import { loadReserves } from '../../src/server/modules/assets/reserves.ts'
import { loadAssets } from '../../src/server/modules/assets/store.ts'
import { fiscalYears } from '../../src/server/modules/clients/index.ts'
import { modules } from '../../src/server/modules/index.ts'

const db = new Db(':memory:')
let weiler: Client
beforeAll(async () => {
  createApp({ db, modules })
  await seedDemo(db, { assets: modules.assets })
  weiler = getClient(db, db.value<number>('SELECT id FROM clients WHERE number = 10040')!)
}, 60_000)

test('demo: register and ledger agree in every year of the mould maker', () => {
  for (const fy of fiscalYears(db, weiler.id)) expect(reconcile(db, weiler, fy, fy.end).filter((r) => r.rest || r.uncaptured || r.opening || r.unposted)).toEqual([])
})

test('demo: sale, reserve, hall and listed building tell one story', () => {
  const y = demoYear()
  const [reserve] = loadReserves(db, weiler)
  expect(reserve).toMatchObject({ amount: 24_405_000, end: `${y + 3}-12-31` })
  const assets = loadAssets(db, weiler.id)
  expect(assets.filter((a) => a.plans.ifrs?.components || a.plans.ifrs?.model).length).toBeGreaterThan(1)
  const fy = fiscalYears(db, weiler.id)[0]!
  for (const name of ['ruecklagen', 'wahlrechte', 'ifrs'] as const) expect(buildReport(db, weiler, name, fy.id, 'tax').rows.length).toBeGreaterThan(0)
  let balance = 0
  const days = db.all<{ total: number }>("SELECT SUM(debit - credit) AS total FROM postings WHERE clientId = ? AND account = '1200' GROUP BY date ORDER BY date", [weiler.id])
  expect(Math.min(...days.map((d) => (balance += d.total)))).toBeGreaterThan(0)
})
