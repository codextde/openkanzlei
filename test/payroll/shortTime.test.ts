import { beforeAll, describe, expect, test } from 'bun:test'
import { newConstruction, noConstruction } from '../../src/core/payroll/constructionRates.ts'
import { kugRate } from '../../src/core/payroll/kug.ts'
import { certificate } from '../../src/core/payroll/reports.ts'
import { claimDeadline, durationOf, longestDuration } from '../../src/core/payroll/shortTime.ts'
import type { Db } from '../../src/server/db.ts'
import { agencyCheck, type CaseInput, claims, payClaim, removeCase, reopenClaim, saveCase, submitClaim } from '../../src/server/modules/payroll/shortTime.ts'
import { addMovement, setAbsence } from '../../src/server/modules/payroll/service.ts'
import { sickClaims } from '../../src/server/modules/payroll/sickClaims.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

let w: World
let db: Db
beforeAll(async () => {
  w = await world()
  db = w.db
})

describe('figures', () => {
  // Bundesagentur für Arbeit, Hinweise zum Antragsverfahren Kug, 12/2025, 13.0 and 14.0: tax class III, rate 1.
  test('Leistungssätze of the published example, 2025', () => {
    expect([2_336_00, 1_181_00].map((pay) => kugRate(pay, 2025, 3, true))).toEqual([1_254_24, 632_48])
  })
  test('the factor of spouses lowers the tax and raises the Leistungssatz (No. 12.2.4)', () => {
    expect(kugRate(4_000_00, 2026, 4, false, 0.9)).toBeGreaterThan(kugRate(4_000_00, 2026, 4, false))
    expect(kugRate(4_000_00, 2026, 1, false, 0.9)).toBe(kugRate(4_000_00, 2026, 1, false))
  })
})

describe('time limits', () => {
  test('three months after the month, a Sunday or holiday moves the last day (§ 325 Abs. 3 SGB III, § 26 Abs. 3 SGB X)', () => {
    expect(claimDeadline('2025-12', 'BW')).toBe('2026-03-31')
    expect(claimDeadline('2026-02', 'BW')).toBe('2026-06-01') // 31 May 2026 is a Sunday
  })
  test('duration: 24 months by regulation until the end of 2026, 12 by law from 2027 (§ 104 SGB III)', () => {
    expect(['2025-06', '2026-12', '2027-01'].map(longestDuration)).toEqual([24, 24, 12])
  })
  test('one or two months without short-time work add to the period, three begin a new one', () => {
    expect(durationOf(['2026-01', '2026-02', '2026-05'])).toEqual({ start: '2026-01', used: 3 })
    expect(durationOf(['2026-01', '2026-02', '2026-06'])).toEqual({ start: '2026-06', used: 1 })
    expect(durationOf([])).toBeNull()
  })
})

const approval = (own: Partial<CaseInput> = {}): CaseInput => ({ kind: 'normal', department: null, companyNumber: '99000014', kugNumber: 'K12345678', caseNumber: 'AA-1', agency: 'Agentur für Arbeit Musterstadt', council: false, start: '2026-02-01', end: '2026-04-30', note: null, ...own })

describe('claims', () => {
  test('a month from the wages to the money', () => {
    const p = person(db, { record: { salary: 2_500_00, taxClass: 3, childAllowance: 1 } })
    const id = saveCase(db, p.client.id, null, approval(), 1)
    const { slip } = p.lock('2026-02', [{ nr: '6000', quantity: 80 }]) // half of 160 hours
    const [c] = claims(db, p.client, '2026-01', '2026-12')
    const amount = slip.lines.find((l) => l.nr === '6000')!.amount
    // Kug table 2026, tax class III with a child: 1,340.00 less 675.36.
    expect(amount).toBe(664_64)
    expect(c).toMatchObject({ month: '2026-02', state: 'open', employed: 1, deadline: '2026-06-01', sums: { hours: 80, target: 2_500_00, actual: 1_250_00, benefit: 664_64, total: 664_64 }, people: [{ figures: { high: 1_340_00, low: 675_36, rate: 1, taxClass: 3 } }] })
    submitClaim(db, p.client, id, '2026-02', '2026-03-10', 1)
    expect(() => submitClaim(db, p.client, id, '2026-02', '2026-03-10', 1)).toThrow('schon abgegeben')
    expect(agencyCheck(db, p.client)).toEqual({ account: '1544', claimed: 664_64, posted: 664_64, open: 664_64, balance: 664_64 })
    payClaim(db, p.client, id, '2026-02', { date: '2026-03-30', amount: 664_64 })
    expect(claims(db, p.client, '2026-02', '2026-02')[0]).toMatchObject({ state: 'paid', paidAmount: 664_64 })
    expect(agencyCheck(db, p.client)).toMatchObject({ open: 0, balance: 664_64 }) // the money is not posted yet
    expect(() => reopenClaim(db, p.client, id, '2026-02')).toThrow('Zahlungseingang')
    expect(() => removeCase(db, p.client.id, id)).toThrow('Antrag vermerkt')
  })
  test('a later change of the wages asks for a corrected claim', () => {
    const p = person(db, { record: { salary: 2_500_00, taxClass: 3 } })
    const id = saveCase(db, p.client.id, null, approval(), 1)
    p.lock('2026-02', [{ nr: '6000', quantity: 80 }])
    const before = claims(db, p.client, '2026-02', '2026-02')[0]!.sums.total
    submitClaim(db, p.client, id, '2026-02', '2026-03-10', 1)
    addMovement(db, p.client.id, { employeeId: p.employeeId, month: '2026-02', nr: '1100', quantity: 4 }) // overtime lowers the claim
    p.lock('2026-03')
    const now = claims(db, p.client, '2026-02', '2026-02')[0]!
    expect(now.claimed).toBe(before)
    expect(now.sums.total).toBeLessThan(before)
    expect(now.warnings.join()).toContain('Korrekturantrag')
    submitClaim(db, p.client, id, '2026-02', '2026-04-02', 1)
    expect(claims(db, p.client, '2026-02', '2026-02')[0]).toMatchObject({ claimed: null, corrected: 1, state: 'submitted' })
  })
  test('months without approval are pointed out, and those of another department', () => {
    const p = person(db, { record: { department: 'Montage' } })
    saveCase(db, p.client.id, null, approval({ department: 'Werkstatt' }), 1)
    p.lock('2026-02', [{ nr: '6000', quantity: 40 }])
    expect(claims(db, p.client, '2026-02', '2026-02')[0]).toMatchObject({ case: null })
    expect(claims(db, p.client, '2026-02', '2026-02')[0]!.warnings[0]).toContain('keine Bewilligung')
    saveCase(db, p.client.id, null, approval(), 1)
    expect(claims(db, p.client, '2026-02', '2026-02')[0]!.case?.department).toBeNull()
    expect(() => saveCase(db, p.client.id, null, approval({ start: '2026-04-01' }), 1)).toThrow('schon eine Kurzarbeit')
    expect(() => saveCase(db, p.client.id, null, approval({ end: null }), 1)).toThrow('Ende der Bewilligung')
  })
  test('unpaid leave counts on both sides, so only the hours lost by short-time work are paid (No. 11.1)', () => {
    const p = person(db, { record: { salary: 3_200_00, start: '2026-02-09' } })
    p.lock('2026-02', [{ nr: '6000', quantity: 40 }])
    const { figures } = claims(db, p.client, '2026-02', '2026-02')[0]!.people[0]!
    expect(figures!.target).toBe(3_200_00)
    expect(figures!.target - figures!.actual).toBe(Math.round((2_400_00 * 40) / 120)) // 15 of 20 working days are paid
  })
})

describe('seasonal short-time work', () => {
  const bau = { ...noConstruction, fund: 'bau' as const, account: '0815' }
  // Merkblatt 8d: 80 % of 1,200 € lost pay × 39.3 % (health 14.6 with a supplement of 2.5, care 3.6, pension 18.6) = 377.28 €.
  test('the Agentur pays the contributions back, with the published example', () => {
    const p = person(db, { settings: { construction: bau }, record: { salary: 2_400_00, insurer: '15027365', construction: newConstruction() } })
    saveCase(db, p.client.id, null, approval({ kind: 'seasonal', end: null }), 1)
    const { slip } = p.lock('2026-02', [{ nr: '6001', quantity: 80 }, { nr: '1530', quantity: 80 }, { nr: '1531', quantity: 12.5 }])
    const lost = slip.lines.find((l) => l.nr === '5230')!.amount
    const supplement = 2.69
    const parts = [14.6, supplement, 3.6, 18.6].map((r) => 2 * Math.round((960_00 * r) / 200))
    expect(-lost).toBe(parts.reduce((n, x) => n + x, 0))
    expect(Math.round(960_00 * 0.393)).toBe(377_28)
    const [c] = claims(db, p.client, '2026-02', '2026-02')
    expect(c!.sums).toMatchObject({ extra: 80_00, bonus: 31_25, refund: -lost })
    expect(c!.sums.total).toBe(c!.sums.benefit + 80_00 + 31_25 - lost)
    expect(agencyCheck(db, p.client)).toMatchObject({ claimed: c!.sums.total, posted: c!.sums.total })
    expect(slip.sv.regular).toBe(1_200_00)
    // The employer bears neither Kurzarbeitergeld, Wintergeld nor these contributions.
    expect(slip.cost).toBe(1_200_00 + slip.sv.employer + slip.sv.levies + lost + slip.lines.filter((l) => /^52[01]/.test(l.nr)).reduce((n, l) => n + l.amount, 0))
  })
  test('Mehraufwands-Wintergeld: at most 90 hours in December, none in March (§ 102 Abs. 3 SGB III)', () => {
    const p = person(db, { year: 2025, settings: { construction: bau }, record: { construction: newConstruction() } })
    const { slip } = p.lock('2025-12', [{ nr: '1530', quantity: 100 }])
    expect(slip.lines.find((l) => l.nr === '1530')).toMatchObject({ quantity: 90, amount: 90_00 })
    const march = person(db, { settings: { construction: bau }, record: { construction: newConstruction() } }).lock('2026-03', [{ nr: '1530', quantity: 10 }, { nr: '1531', quantity: 10 }])
    expect([march.line('1530'), march.line('1531')!.amount]).toEqual([undefined, 25_00])
  })
})

test('over the API: list, PDF and Excel', async () => {
  const p = person(db, { settings: { companyNumber: approval().companyNumber, construction: { ...noConstruction, fund: 'bau' } }, record: { construction: newConstruction() } })
  await w.call('payroll.saveShortTime', { clientId: p.client.id, id: null, data: approval() })
  p.lock('2026-02', [{ nr: '6000', quantity: 40 }])
  const { claims: list } = await w.call('payroll.shortTime', { clientId: p.client.id, year: 2026 })
  expect(list).toHaveLength(1)
  for (const path of [`short-time?month=2026-02&key=${encodeURIComponent(list[0].key)}`, 'building-fund?month=2026-02', 'building-holiday?year=2026']) {
    for (const [format, magic] of [['pdf', '%PDF'], ['xlsx', 'PK']] as const) {
      const r = await w.fetch(`payroll/${p.client.id}/${path}&format=${format}`)
      expect([path, r.status, (await r.text()).slice(0, magic.length)]).toEqual([path, 200, magic])
    }
  }
})

// § 47b Abs. 4 SGB V: ill before the first month of short-time work. AOK, "Kurzarbeit bei Krankheit", example of 2026: short-time work from 2 February, ill from 28 January to 6 February, no work on 4 and 6 February.
describe('sick pay at the level of Kurzarbeitergeld', () => {
  const ill = (start: string) => {
    const p = person(db, { record: { salary: 3_000_00 } })
    saveCase(db, p.client.id, null, approval(), 1)
    setAbsence(db, p.client.id, { employeeId: p.employeeId, kind: 'sick', start, end: '2026-02-06' })
    return p
  }
  test('whole days with this benefit are no days of insurance (§ 224 Abs. 1 SGB V)', () => {
    // Ill until Friday 6 February: the 4th to the 6th, or from Friday the 30th on with a weekend.
    const lost = (hours: number) => ill('2026-01-28').lock('2026-02', [{ nr: '6000', quantity: 80 }, { nr: '6002', quantity: hours }]).slip.days.sv
    expect([lost(24), lost(20), lost(40)]).toEqual([25, 26, 23])
  })
  test('the insurer refunds the hours of the illness, the Agentur the others', () => {
    const p = ill('2026-01-28')
    const other = person(db, { record: { salary: 3_000_00 } }).lock('2026-02', [{ nr: '6000', quantity: 64 }])
    // Wednesday and Friday all month: 8 days, two of them ill.
    const { slip, line } = p.lock('2026-02', [{ nr: '6000', quantity: 48 }, { nr: '6002', quantity: 16 }])
    const all = other.line('6000')!.amount
    expect(line('6002')!.amount).toBe(Math.round(all / 4))
    expect(line('6000')!.amount + line('6002')!.amount).toBe(all)
    expect(slip.payout).toBe(other.slip.payout)
    // The insurer alone bears the contributions for its part: the employer's own only follow the hours of the Agentur.
    const extra = (s: typeof slip) => s.sv.lines.filter((z) => z.basisArbeitnehmer === 0).map((z) => z.basis)
    expect(extra(slip)).toEqual(extra(other.slip).map((n) => Math.round((n * 3) / 4)))
    expect(slip.warnings.join()).not.toContain('6002')
    // Wage tax certificate: only the Kurzarbeitergeld.
    expect(certificate([slip]).lines['15']).toBe(line('6000')!.amount)
    expect(claims(db, p.client, '2026-02', '2026-02')[0]!.sums).toMatchObject({ hours: 48, benefit: line('6000')!.amount })
    expect(sickClaims(db, p.client, 2026)).toEqual([{ month: '2026-02', insurer: '67450665', name: expect.any(String), total: line('6002')!.amount, people: [expect.objectContaining({ name: 'Muster, Kim', hours: 48, sickHours: 16, from: '2026-02-01', to: '2026-02-06', target: 3_000_00, amount: line('6002')!.amount })] }])
  })
  test('ill only after the month began: Kurzarbeitergeld', () => {
    const p = ill('2026-02-03')
    expect(p.lock('2026-02', [{ nr: '6002', quantity: 16 }]).slip.warnings.join()).toContain('Lohnart 6000')
  })
})
