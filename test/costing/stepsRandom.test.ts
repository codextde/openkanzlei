import { expect, test } from 'bun:test'
import { isSale } from '../../src/core/costing/stake.ts'
import type { Method } from '../../src/core/costing/methods.ts'
import { addDays } from '../../src/core/dates.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { percentOf, round, sum } from '../../src/core/money.ts'
import { getClient } from '../../src/server/access.ts'
import { booksAt } from '../../src/server/modules/costing/companyBooks.ts'
import { groupReportOf } from '../../src/server/modules/costing/groupReport.ts'
import { requireGroup } from '../../src/server/modules/costing/members.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const { db, call } = await world()
/** The same numbers every time; other seeds and more histories by hand: SEED=7 CASES=500 bun test … */
let seed = Number(process.env.SEED ?? 1)
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const int = (from: number, to: number) => from + Math.floor(random() * (to - from + 1))
const pick = <T>(list: readonly T[]): T => list[int(0, list.length - 1)]!
const influence: Record<Method, string> = { full: 'control', proportional: 'joint', equity: 'significant', cost: 'none' }
const rank: Record<Method, number> = { cost: 1, equity: 2, proportional: 3, full: 4 }
const entry = (date: string, amount: number, account: string, contra: string): EntryInput => ({ date, amount, side: 'S', account, contra })
const company = (name: string) => {
  const c = testClient(db, { name })
  for (const year of ['2025', '2027']) if (!fiscalYearAt(db, c.id, `${year}-06-30`)) addFiscalYear(db, c.id, `${year}-01-01`)
  return c
}
const book = (id: number, entries: EntryInput[]) => { for (const year of ['2025', '2026', '2027']) { const list = entries.filter((e) => e.amount > 0 && e.date.startsWith(year)); if (list.length) post(db, id, list) } }
const terms = () => ({ reserves: pick([0, int(100_000, 5_000_000)]), reserveYears: pick([3, 8, 10]), goodwillYears: pick([4, 5, 10]), reason: 'Grund' })

/** Any order of purchases and sales, methods, currencies and payouts: the statements of every year have to agree. */
test.each(Array.from({ length: Number(process.env.CASES ?? 40) }, (_, i) => i))('history %d: every year agrees', async (n) => {
  const [parent, other] = [company(`Mutter ${n} GmbH`), company(`Andere ${n} GmbH`)]
  const foreign = random() < 0.3
  const methods: Method[] = foreign ? ['full', 'proportional'] : ['full', 'proportional', 'equity', 'cost']
  const held = { share: int(5, 100), method: pick(methods) }
  const acquired = pick(['2025-01-01', '2025-01-01', '2025-04-01', '2025-07-01', '2025-06-16'])
  const phases = [{ day: acquired, ...held }]
  const own: EntryInput[] = [entry('2025-01-01', int(10_000_000, 40_000_000), '1200', '0800'), entry('2025-01-01', int(1_000_000, 9_000_000), '0400', '1200')]
  for (const year of [2025, 2026, 2027]) for (const month of ['02', '05', '08', '11']) {
    own.push(entry(`${year}-${month}-10`, int(100_000, 3_000_000), '1200', '8100'), entry(`${year}-${month}-12`, int(50_000, 1_500_000), '4120', '1200'), entry(`${year}-${month}-28`, int(1000, 90_000), '4830', '0400'))
    if (random() < 0.2) own.push(entry(`${year}-${month}-15`, int(10_000, 900_000), '0400', '1200'))
  }
  const payouts = [2026, 2027].filter(() => random() < 0.5).map((year) => ({ date: `${year}-06-20`, amount: int(100_000, 2_000_000) }))
  book(other.id, [...own, ...payouts.map((p) => entry(p.date, p.amount, '0860', '1200'))])

  const { id } = await call('costing.saveGroup', { name: `Gruppe ${n}`, parentId: parent.id, taxRate: pick([30, 28.075]), shareView: pick(['purchase', 'capital']) })
  const price = int(1_000_000, 30_000_000)
  const money = [entry('2025-01-01', 90_000_000, '1200', '0800'), entry(acquired, price, '0510', '1200')]
  const eve = booksAt(db, getClient(db, other.id), addDays(acquired, -1))?.positions ?? {}
  const equity = Object.keys(eve).length ? -sum(Object.entries(eve).filter(([p]) => /^(passiva\.A|guv)\./.test(p)).map(([, v]) => v)) : own[0]!.amount
  const rates = foreign ? [{ year: '2025-12-31', closing: 1.13, average: 1.07 }, { year: '2026-12-31', closing: 0.97, average: 1.01 }, { year: '2027-12-31', closing: 1.21, average: 1.09 }] : []
  await call('costing.saveMember', { groupId: id, clientId: other.id, ...held, acquired, price, equity: foreign ? round(equity / 1.1) : equity, ...terms(), influence: influence[held.method], currency: foreign ? 'CHF' : 'EUR', equityRate: foreign ? 1.1 : 1, rates })
  let cost = price
  const days = new Set(Array.from({ length: int(1, 4) }, () => `${pick(['2025', '2026', '2027'])}-${pick(['01-01', '03-15', '07-01', '08-20', '10-01', '12-31'])}`))
  for (const day of [...days].sort().filter((d) => d > acquired)) {
    const next = { share: pick([int(5, 100), int(1, 100), 0]), method: pick([...methods, held.method, held.method]) }
    if (next.share > 0 && held.share > 0 && Math.sign(rank[next.method] - rank[held.method]) * (next.share - held.share) < 0) next.share = held.share
    if ((next.share === held.share && next.method === held.method) || (next.share === 0 && held.share === 0)) continue
    const amount = next.share === held.share ? pick([0, 1_000_000]) : int(500_000, 20_000_000)
    await call('costing.saveStep', { groupId: id, clientId: other.id, day, ...next, price: amount, influence: influence[next.method], ...terms(), rate: foreign ? pick([1.05, 1.15, 0.99]) : null })
    if (held.share > 0 && (next.share === 0 || isSale(held, next))) {
      const left = round(cost * (next.share / held.share))
      const gain = amount >= cost - left
      money.push(entry(day, amount, '1200', gain ? '8838' : '8818'), entry(day, cost - left, gain ? '2317' : '2312', '0510'))
      cost = left
    } else {
      money.push(entry(day, amount, '0510', '1200'))
      cost += amount
    }
    Object.assign(held, next)
    phases.push({ day, ...next })
  }
  for (const p of payouts) {
    const share = phases.findLast((x) => x.day <= p.date)?.share ?? 0
    money.push(entry(p.date, round(percentOf(p.amount, share) / (foreign ? { 2026: 1.01, 2027: 1.09 }[p.date.slice(0, 4)]! : 1)), '1200', '2600'))
  }
  book(parent.id, money)
  for (const year of ['2025', '2026']) for (const [sellerId, buyerId] of [[parent.id, other.id], [other.id, parent.id]] as const) {
    const now = phases.findLast((x) => x.day <= `${year}-12-31`)!
    if (now.share && now.method !== 'cost' && random() < 0.4) await call('costing.saveStock', { groupId: id, year: `${year}-12-31`, sellerId, buyerId, position: 'aktiva.B.I.3', amount: int(10_000, 900_000), margin: pick([10, 22.5]) })
  }

  for (const year of [2025, 2026, 2027]) {
    const r = groupReportOf(db, requireGroup({ db, can: () => true }, id, 'read'), `${year}-12-31`)
    const about = JSON.stringify({ n, year, foreign, phases })
    expect([about, r.checks.filter((c) => !c.ok).map((c) => `${c.id}: ${c.detail}`), r.sheet.notes.filter((x) => !/^Der Konzern hat kein|übersteigen den Wert/.test(x))]).toEqual([about, [], []])
    // The owners of the parent neither paid in nor took out anything after its foundation.
    const parentOf = (row: string) => r.now.equity.rows.find((x) => x.id === row)!.values.parent!
    expect([about, parentOf('dividends'), parentOf('capital')]).toEqual([about, 0, year === 2025 ? 90_000_000 : 0])
  }
}, 60_000)
