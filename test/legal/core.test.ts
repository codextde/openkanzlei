import { expect, test } from 'bun:test'
import { type ClaimEntry, claimStatement, paymentPlan } from '../../src/core/legal/claim.ts'
import { costRisk, type CostRiskInput, costShare } from '../../src/core/legal/costs.ts'
import { filingName } from '../../src/core/legal/filing.ts'
import { moneyState } from '../../src/core/legal/money.ts'
import { compareNames } from '../../src/core/legal/names.ts'
import { computePeriod, limitationEnd, periodRule, periodRules } from '../../src/core/legal/periods.ts'

const euro = (n: number) => Math.round(n * 100)
const due = (key: string, start: string, state: 'BW' | 'HH' = 'BW') => computePeriod(periodRule(key)!, start, state).due

test('periods of the ZPO: months, weeks and the end on a day off', () => {
  // Thursday, two weeks later Christmas Eve, which is a working day in law.
  expect(due('verteidigung', '2026-12-10')).toBe('2026-12-24')
  // 25 December is Friday, 26 Saturday: Monday.
  expect(due('verteidigung', '2026-12-11')).toBe('2026-12-28')
  // § 188 Abs. 3 BGB: 31 January has no counterpart; 28 February 2026 is Saturday.
  expect(due('berufung', '2026-01-31')).toBe('2026-03-02')
  // New Year is a holiday, 4 January Monday.
  expect(due('berufung', '2026-12-01')).toBe('2027-01-04')
  expect(due('berufungsbegruendung', '2026-03-10')).toBe('2026-05-11')
  // Epiphany is a holiday in Baden-Württemberg, not in Hamburg.
  expect([due('verteidigung', '2026-12-23'), due('verteidigung', '2026-12-23', 'HH')]).toEqual(['2027-01-07', '2027-01-06'])
  // Six months for the enforcement order, not moved.
  expect(due('antragVb', '2026-02-15')).toBe('2026-08-15')
})
test('Notfristen are the ones the law names, and each has an earlier Vorfrist', () => {
  for (const key of ['verteidigung', 'einspruchVu', 'einspruchVb', 'berufung', 'revision']) expect(periodRule(key)!.strict).toBe(true)
  for (const key of ['berufungsbegruendung', 'klageerwiderung']) expect(periodRule(key)!.strict).toBe(false)
  for (const rule of periodRules) {
    const p = computePeriod(rule, '2026-05-04', 'BW')
    expect(p.notice < p.due).toBe(true)
  }
})

test('limitation: end of the year, titles, suspension', () => {
  expect(limitationEnd('regular', '2026-03-20').end).toBe('2029-12-31')
  expect(limitationEnd('titled', '2025-06-24').end).toBe('2055-06-24')
  expect(limitationEnd('building', '2024-02-29').end).toBe('2029-02-28')
  expect(limitationEnd('rent', '2026-08-31').end).toBe('2027-02-28')
  // § 209 BGB: ten suspended days are added.
  expect(limitationEnd('regular', '2026-03-20', [{ from: '2027-05-01', to: '2027-05-10' }])).toEqual({ start: '2026-12-31', end: '2030-01-10', suspended: 10 })
  // Talks before the period begins do not move it.
  expect(limitationEnd('regular', '2026-03-20', [{ from: '2026-04-01', to: '2026-04-30' }]).end).toBe('2029-12-31')
  expect(limitationEnd('regular', '2026-03-20', [{ from: '2027-05-01', to: null }]).end).toBeNull()
})

let id = 0
const entry = (change: Partial<ClaimEntry> & Pick<ClaimEntry, 'kind' | 'amount'>): ClaimEntry => ({ id: ++id, date: '2026-01-01', text: 'x', interest: 'none', rate: null, interestFrom: null, credit: 'law', ...change })
// 73 days at 5 % of 10,000 euro are exactly 100 euro.
const claim = [entry({ kind: 'principal', amount: euro(10_000), interest: 'fixed', rate: 5 }), entry({ kind: 'cost', amount: euro(100) }), entry({ kind: 'payment', amount: euro(1_000), date: '2026-03-14' })]

test('§ 367 BGB: costs, then interest, then the debt', () => {
  const s = claimStatement(claim, '2026-03-14')
  expect(s.lines.at(-1)).toMatchObject({ costs: -euro(100), interest: -euro(100), principal: -euro(800), balance: euro(9_200) })
  expect([s.costs, s.interest, s.principal, s.total]).toEqual([0, 0, euro(9_200), euro(9_200)])
})
test('§ 497 Abs. 3 BGB and a payment on the debt', () => {
  expect(claimStatement(claim, '2026-03-14', 'loan').lines.at(-1)).toMatchObject({ costs: -euro(100), interest: 0, principal: -euro(900) })
  expect(claimStatement([claim[0]!, claim[1]!, { ...claim[2]!, credit: 'principal' }], '2026-03-14').lines.at(-1)).toMatchObject({ costs: 0, interest: 0, principal: -euro(1_000), balance: euro(9_200) })
})
test('§ 288 BGB: base rate 1.27 % in the first half of 2026', () => {
  const interest = (mode: 'consumer' | 'business') => claimStatement([entry({ kind: 'principal', amount: euro(10_000), interest: mode })], '2026-03-14').interest
  expect(interest('consumer')).toBe(euro(125.4))
  expect(interest('business')).toBe(euro(205.4))
  const over = claimStatement([entry({ kind: 'principal', amount: euro(100) }), entry({ kind: 'payment', amount: euro(130), date: '2026-02-01' })], '2026-03-01')
  expect([over.total, over.surplus]).toEqual([0, euro(30)])
})
test('payment plan ends with the rest and says when the rate is too low', () => {
  const plain = [entry({ kind: 'principal', amount: euro(1_000) })]
  const plan = paymentPlan(plain, '2026-01-31', euro(300), '2026-01-02')
  expect(plan.rates.map((r) => [r.date, r.amount / 100, r.rest / 100])).toEqual([['2026-01-31', 300, 700], ['2026-02-28', 300, 400], ['2026-03-31', 300, 100], ['2026-04-30', 100, 0]])
  expect(paymentPlan([entry({ kind: 'principal', amount: euro(100_000), interest: 'fixed', rate: 10 })], '2026-02-01', euro(100), '2026-01-02').endless).toBe(true)
})

const risk: CostRiskInput = { value: euro(10_000), preCourt: 0, settlement: false, vatOwn: 19, vatOther: 19, clients: 1, opponents: 1, evidence: 0, labour: false }
test('cost risk for 10,000 euro from the tables of RVG and GKG (from 1 June 2025)', () => {
  const [first, second, third] = costRisk(risk)
  // Fee 652: (1.3 + 1.2) × 652 + 20 = 1,650, with VAT 1,963.50; court 3 × 283 = 849
  expect([first!.own, first!.other, first!.court, first!.total]).toEqual([euro(1_963.5), euro(1_963.5), euro(849), euro(4_776)])
  // (1.6 + 1.2) × 652 + 20 = 1,845.60; court 4 × 283
  expect([second!.own, second!.court]).toEqual([euro(2_196.26), euro(1_132)])
  // Lawyer at the Bundesgerichtshof 2.3 (Nr. 3208) + 1.5; court 5 × 283
  expect([third!.own, third!.court]).toEqual([euro(2_972.14), euro(1_415)])
  expect(third!.running).toBe(first!.total + second!.total + third!.total)
  expect(costShare(first!, 75)).toBe(euro(1_194))
  // § 12a ArbGG
  expect(costRisk({ ...risk, labour: true })[0]!.other).toBe(0)
})

test('names for the conflict check', () => {
  expect(compareNames('Möbelhaus Winkler e.K.', 'Winkler Moebelhaus GmbH')).toBe('same')
  expect(compareNames('Thomas Kern', 'Kern, Thomas und Lena')).toBe('same')
  expect(compareNames('Meier Bau GmbH', 'Maier Bau GmbH')).toBe('similar')
  expect(compareNames('Sommer GmbH', 'Winter GmbH')).toBeNull()
})
test('file names for the courts, ERVB 2025', () => {
  expect(filingName(1, 'Klageschrift / 4 O 217/26', 'PDF')).toBe('01_Klageschrift_4_O_217_26.pdf')
  expect(filingName(2, 'Anlage K1: Rechnung „März“ & Maß', 'pdf')).toBe('02_Anlage_K1_Rechnung_März_Maß.pdf')
  expect(filingName(3, 'x'.repeat(200), 'pdf').length).toBe(90)
})
test('client money: oldest receipt first, taken back entries do not count', () => {
  const e = (n: number, date: string, direction: 'in' | 'out', amount: number, cancels: number | null = null) => ({ id: n, date, direction, amount, cancels })
  const list = [e(1, '2026-01-01', 'in', 500), e(2, '2026-01-10', 'in', 300), e(3, '2026-01-12', 'out', 500)]
  expect(moneyState(list, '2026-01-20')).toEqual({ balance: 300, since: '2026-01-10', days: 10 })
  expect(moneyState([...list, e(4, '2026-01-12', 'in', 500, 3)], '2026-01-20')).toEqual({ balance: 800, since: '2026-01-01', days: 19 })
})
