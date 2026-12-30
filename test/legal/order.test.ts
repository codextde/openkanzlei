import { expect, test } from 'bun:test'
import { rvg } from '../../src/core/fees/rvg.ts'
import type { ClaimEntry } from '../../src/core/legal/claim.ts'
import { costRisk } from '../../src/core/legal/costs.ts'
import { type CourtOrder, courtOrderFile } from '../../src/core/legal/eda.ts'
import { enforcementOrderCosts, orderBasis, orderCosts } from '../../src/core/legal/order.ts'
import { rewriteText } from '../../src/server/modules/system/importRows.ts'
import { texts } from '../../src/server/modules/system/importRules.ts'

const euro = (n: number) => Math.round(n * 100)
let id = 0
const entry = (e: Partial<ClaimEntry>): ClaimEntry => ({ id: ++id, date: '2026-01-01', kind: 'principal', text: 'Rechnung 7', amount: euro(11_900), interest: 'none', rate: null, interestFrom: null, credit: 'law', costKind: null, ...e })
const pay = (amount: number, date = '2026-06-01') => entry({ kind: 'payment', text: 'Zahlung', date, amount: euro(amount) })

test('§ 43 GKG, § 23 RVG: the costs of the Mahnbescheid follow the rest of the debt, not the first sum', () => {
  const b = orderBasis([entry({}), pay(9_114.53)], 'law', '2026-12-29', 0)
  expect([b.value, b.main.map((m) => m.open)]).toEqual([euro(2_785.47), [euro(2_785.47)]])
  // Up to 3,000 euros: court 125.50 × 0.5; lawyer 235.50 + 20.00.
  const deducts = orderCosts(b, 0)
  expect([deducts.court.fee, deducts.lawyer.total]).toEqual([euro(62.75), euro(255.5)])
  // 19 % of 255.50 = 48.545, only for a client who cannot deduct it.
  expect(orderCosts(b, 19).lawyer.total).toBe(euro(304.05))
})
test('§ 367 BGB: the application asks for the rest of every part, interest of old periods as a sum', () => {
  // One euro a day for ten days; 104 euros pay 100 of costs and four of interest.
  const list = [entry({ amount: euro(3_650), interest: 'fixed', rate: 10 }), entry({ kind: 'cost', text: 'Mahnkosten', amount: euro(60) }), entry({ kind: 'cost', text: 'Registerauskunft', amount: euro(40), date: '2026-01-02' }), pay(104, '2026-01-10')]
  expect(orderBasis(list, 'law', '2026-02-01', 0)).toMatchObject({ value: euro(3_650), costs: [], interest: { from: '2026-01-01', to: '2026-01-10', amount: euro(6) }, main: [{ open: euro(3_650), running: [{ from: '2026-01-11', base: euro(3_650) }] }] })
  // 70 euros: the older costs are gone, 30 are left of the newer ones.
  expect(orderBasis([...list.slice(0, 3), pay(70, '2026-01-10')], 'law', '2026-02-01', 0).costs.map((c) => [c.text, c.amount])).toEqual([['Registerauskunft', euro(30)]])
})
test('Vorbemerkung 3 Abs. 4 VV RVG: half of the Geschäftsgebühr comes off Nr. 3305, at the rate that was charged', () => {
  // 1.3 × 652 + 20 = 867.60 on 10,000 euros.
  const fee = (amount: number) => [entry({ amount: euro(10_000) }), entry({ kind: 'cost', text: 'Geschäftsgebühr Nr. 2300 VV RVG', amount: euro(amount) })]
  const of = (list: ClaimEntry[], vat = 0) => orderCosts(orderBasis(list, 'law', '2026-12-29', vat), vat)
  // 652 − 0.65 × 652 = 228.20, and 20.00
  expect([of(fee(867.6)).credit, of(fee(867.6)).lawyer.net]).toEqual([euro(423.8), euro(248.2)])
  expect(of(fee(1_032.44), 19).credit).toBe(euro(423.8))
  // An undisputed claim at 0.9: 0.45 × 652.
  expect(of(fee(606.8)).credit).toBe(euro(293.4))
  // § 15a Abs. 3 RVG: paid by the debtor, it still counts. 867.60 for the costs, 5,000 on the debt: 0.65 × 354.50.
  const paid = orderBasis([...fee(867.6), pay(5_867.6)], 'law', '2026-12-29', 0)
  expect([paid.value, paid.costs, orderCosts(paid, 0).credit]).toEqual([euro(5_000), [], euro(230.43)])
})
test('Mahnbescheid and Vollstreckungsbescheid are one matter: Nr. 7002 counts once', () => {
  // 0.5 × 235.50 = 117.75; the 20 euros are used up by Nr. 3305.
  expect(enforcementOrderCosts(euro(2_785.47), euro(2_785.47), 0).map((l) => l.amount)).toEqual([euro(117.75)])
  // 300 euros: 51.50 and 25.75; 20 % of 77.25 = 15.45, of which 10.30 are charged already. VAT on 30.90.
  expect(enforcementOrderCosts(euro(300), euro(300), 19).map((l) => [l.no, l.amount])).toEqual([[3308, euro(25.75)], [7002, euro(5.15)], [7008, euro(5.87)]])
  // Payments after the Mahnbescheid lower the value of the second step only.
  expect(enforcementOrderCosts(euro(11_900), euro(2_000), 0).map((l) => l.amount)).toEqual([euro(88)])
})
test('the file for the Mahngericht asks for the same rest and the same credit', () => {
  const order: CourtOrder = {
    key: '12350001', fileId: 'mb0002', date: '2026-12-29', version: '1.0', ref: '1/26', court: { zip: '70190', city: 'Stuttgart' }, catalogue: 44, dependsOnService: true, contested: true, instructedOn: '2026-06-08', noInputTax: false,
    creditor: { kind: 'company', name: 'Muster GmbH', firstName: '', street: 'Weg 1', zip: '74523', city: 'Hall', representative: '' }, debtor: { kind: 'mr', name: 'Muster', firstName: 'Max', street: 'Weg 2', zip: '74613', city: 'Hall', representative: '' }, trial: { zip: '74072', city: 'Heilbronn' }, creditOrder: 'law',
    entries: [entry({ amount: euro(10_000) }), entry({ kind: 'cost', text: 'Geschäftsgebühr Nr. 2300 VV RVG', amount: euro(867.6) }), pay(5_867.6)],
  }
  const text = new TextDecoder('latin1').decode(courtOrderFile(order).bytes)
  expect(text.slice(text.indexOf('01ASPK')).slice(103, 113)).toBe('0000500000')
  // Records ASPVA: 9 + 35 + 6 + 8, then the credit.
  expect(text.slice(text.indexOf('01ASPVA')).slice(58, 68)).toBe('0000023043')
  // Up to 10,000 euros the Amtsgericht tries the case (§ 23 Nr. 1 GVG).
  expect(text.slice(text.indexOf('01AG   04')).slice(9, 10)).toBe('1')
  expect(() => courtOrderFile({ ...order, entries: [entry({ amount: euro(100) }), pay(100)] })).toThrow('keine Hauptforderung')
})
test('Nr. 3305 VV RVG is credited on the fee of the lawsuit; Nr. 7002 counts for each matter (§ 17 RVG)', () => {
  const r = rvg({ value: euro(10_000), positions: [{ no: 3100 }, { no: 3104 }, { no: 3305 }, { no: 7002 }], vatPercent: 0 })
  expect(r.lines.filter((l) => l.amount).map((l) => [l.no, l.amount])).toEqual([[3305, euro(652)], [3100, euro(847.6)], [3100, euro(-652)], [3104, euro(782.4)], [7002, euro(20)], [7002, euro(20)]])
  // First instance and appeal, then the bailiff: three times 20 % of the fees, at most 20 euros. 0.3 × 51.50 = 15.45.
  const all = rvg({ value: euro(500), positions: [{ no: 3100 }, { no: 3200 }, { no: 3309 }, { no: 7002 }], vatPercent: 0 })
  expect(all.lines.filter((l) => l.no === 7002).map((l) => l.amount)).toEqual([euro(13.39), euro(16.48), euro(3.09)])
})
test('labour courts have their own court fees: Nr. 8210, 8220, 8230 KV GKG, none after a settlement', () => {
  const risk = { value: euro(10_000), preCourt: 0, settlement: false, vatOwn: 19, vatOther: 19, clients: 1, opponents: 1, evidence: 0, labour: true }
  // 283 × 2.0, 3.2 and 4.0
  expect(costRisk(risk).map((i) => i.court)).toEqual([euro(566), euro(905.6), euro(1_132)])
  expect(costRisk({ ...risk, settlement: true })[0]!.court).toBe(0)
})

test('after a move the deadline still belongs to its claim, and the task to its message', () => {
  const find = (table: string, id: number) => id + ({ legalMatters: 100, legalClaims: 200, legalReceived: 300 }[table] ?? 0)
  expect(rewriteText(texts['deadlines.ref']!, 'legal:1:order:2', find)).toBe('legal:101:order:202')
  expect(rewriteText(texts['firmTasks.ref']!, 'legal:1:receipt:3', find)).toBe('legal:101:receipt:303')
})
