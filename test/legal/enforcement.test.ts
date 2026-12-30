import { expect, test } from 'bun:test'
import { type ClaimEntry, claimStatement } from '../../src/core/legal/claim.ts'
import { personOf } from '../../src/core/legal/forms/fields.ts'
import { attachmentFees, bailiffFees, titleStatement } from '../../src/core/legal/enforcement.ts'

const euro = (n: number) => Math.round(n * 100)
let id = 0
const entry = (e: Partial<ClaimEntry>): ClaimEntry => ({ id: ++id, date: '2026-01-01', kind: 'principal', text: 'Rechnung', amount: euro(3_650), interest: 'none', rate: null, interestFrom: null, credit: 'law', costKind: null, ...e })
// One euro of interest a day: 3,650 euro at 10 % in a year of 365 days.
const debt = entry({ interest: 'fixed', rate: 10 })
const cost = entry({ kind: 'cost', text: 'Mahnkosten', amount: euro(100), costKind: 'pre' })
const pay = (date: string, amount: number) => entry({ kind: 'payment', text: 'Zahlung', date, amount: euro(amount) })

test('interest that was not paid stands with its period, the rest runs on', () => {
  const entries = [debt, cost, pay('2026-01-31', 120), entry({ kind: 'cost', text: 'Gerichtsvollzieher', date: '2026-02-10', amount: euro(60), costKind: 'enforcement' })]
  // 31 days: 120 pay 100 costs and 20 of 31 interest.
  const t = titleStatement({ entries, creditOrder: 'law', titleKind: 'judgment' }, '2026-03-12')
  expect(t.main).toEqual([{ amount: euro(3_650), open: euro(3_650), fixedInterest: 0, closed: [{ points: false, rate: 10, base: euro(3_650), from: '2026-01-01', to: '2026-01-31', amount: euro(11) }], running: [{ points: false, rate: 10, base: euro(3_650), from: '2026-02-01' }] }])
  expect([t.pre, t.order, t.assessed, t.earlier]).toEqual([null, null, null, euro(60)])
  // Without the interest that runs on.
  expect(t.total).toBe(euro(3_721))
  // With it, 1 February to 12 March: 40 days.
  expect(claimStatement(entries, '2026-03-12').total).toBe(euro(3_761))
})
test('a payment on the debt leaves a rest; interest runs on the rest from the next day', () => {
  const t = titleStatement({ entries: [debt, cost, pay('2026-01-31', 500)], creditOrder: 'law', titleKind: 'judgment' }, '2026-03-12')
  expect(t.main[0]).toEqual({ amount: euro(3_650), open: euro(3_281), fixedInterest: 0, closed: [], running: [{ points: false, rate: 10, base: euro(3_281), from: '2026-02-01' }] })
  expect(t.total).toBe(euro(3_281))
})
test('periods in a row on the same amount become one', () => {
  // 31 + 28 days, 20 euro paid on them.
  const t = titleStatement({ entries: [debt, pay('2026-01-31', 10), pay('2026-02-28', 10)], creditOrder: 'law', titleKind: 'judgment' }, '2026-03-12')
  expect(t.main[0]!.closed).toEqual([{ points: false, rate: 10, base: euro(3_650), from: '2026-01-01', to: '2026-02-28', amount: euro(39) }])
})
test('costs stand in the part of the form their kind belongs to', () => {
  const entries = [entry({ interest: 'business' }), entry({ kind: 'cost', text: 'Mahnbescheid', amount: euro(38), costKind: 'order' }), entry({ kind: 'cost', text: 'Mahnung', amount: euro(5) }), entry({ kind: 'interest', text: 'Zinsen laut Titel', amount: euro(12) })]
  const t = titleStatement({ entries, creditOrder: 'law', titleKind: 'enforcementOrder' }, '2026-03-12')
  // Costs without a kind: in an enforcement order they are those of the order.
  expect([t.order?.open, t.pre, t.main[0]!.fixedInterest]).toEqual([euro(43), null, euro(12)])
  expect(t.main[0]!.running).toEqual([{ points: true, rate: 9, base: euro(3_650), from: '2026-01-01' }])
  // The debt of a cost order are assessed costs.
  const o = titleStatement({ entries: [entry({ interest: 'consumer', amount: euro(800) })], creditOrder: 'law', titleKind: 'costOrder' }, '2026-03-12')
  expect([o.main, o.assessed]).toEqual([[], { amount: euro(800), open: euro(800), fixedInterest: 0, closed: [], running: [{ points: true, rate: 5, base: euro(800), from: '2026-01-01' }] }])
})
test('fees of the enforcement: § 25 RVG, Nr. 3309 VV RVG, Nr. 2111 KV GKG', () => {
  // Up to 4,000 euro the full fee is 295.00: 0.3 = 88.50; 20 % for post = 17.70; 19 % VAT on 106.20 = 20.18
  // Disclosure of assets: at most 2,000 euro (§ 25 Abs. 1 Nr. 4 RVG), 176.00 × 0.3 = 52.80
  expect(bailiffFees(euro(3_761), ['seizure', 'disclosure'], 19)).toEqual([
    { label: 'Pfändung', value: euro(3_761), fee: euro(88.5), post: euro(17.7), vat: euro(20.18), total: euro(126.38) },
    { label: 'Vermögensauskunft', value: euro(2_000), fee: euro(52.8), post: euro(10.56), vat: euro(12.04), total: euro(75.4) },
  ])
  expect(attachmentFees(euro(3_761), 0)).toEqual({ court: euro(24), lawyer: { label: 'Forderungspfändung', value: euro(3_761), fee: euro(88.5), post: euro(17.7), vat: 0, total: euro(106.2) } })
  // § 13 Abs. 3 RVG: not less than 15 euro.
  expect(bailiffFees(euro(300), ['seizure'], 0)[0]!.fee).toBe(euro(15.45))
})

test('names and addresses become the parts the forms ask for', () => {
  expect(personOf({ name: 'Vera Muster', street: 'Hauptstraße 12 a', zip: '74523', city: 'Hall' })).toEqual({ kind: null, name: 'Muster', firstName: 'Vera', street: 'Hauptstraße', houseNumber: '12 a', zip: '74523', city: 'Hall' })
  expect(personOf({ name: 'Maschinenhandel Rieger GmbH', street: 'Straße des 17. Juni 135-137' })).toMatchObject({ kind: 'company', name: 'Maschinenhandel Rieger GmbH', firstName: '', street: 'Straße des 17. Juni', houseNumber: '135-137' })
  expect(personOf({ name: 'Bankhaus Muster', street: 'Postfach' })).toMatchObject({ street: 'Postfach', houseNumber: '' })
})
