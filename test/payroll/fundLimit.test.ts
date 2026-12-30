/** Pay above the limit of the pension funds of the public service (§ 82 VBLS) and its place in the yearly notice. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { payLimit, splitLevy } from '../../src/core/payroll/tariffFund.ts'
import { sumLines } from '../../src/core/payroll/slip.ts'
import type { Db } from '../../src/server/db.ts'
import { fundNotice } from '../../src/server/modules/payroll/fundNotice.ts'
import { world } from '../helpers.ts'
import { person } from './locked.ts'

let db: Db
beforeAll(async () => void (db = (await world()).db))
const place = (table: string, extraLevy = false) => ({ table, group: 'E15', step: 6, since: '2020-01-01', next: null, stopped: false, hours: null, guarantee: 0, fund: true, extraLevy })
// E 15 step 6 pays 8,204.11 from May 2026; with 2,000.00 more the pay is 10,204.11.
const high = (table: string, extraLevy = false) => {
  const p = person(db, { settings: { publicPay: { yearly: true, care: false, fund: 'vbl-west', fundName: '', fundMember: '', fundIban: 'DE02120300000000202051', rates: [], flatMonth: 89_48 } }, record: { salary: 8_204_11, week: [7.8, 7.8, 7.8, 7.8, 7.8, 0, 0], tariff: place(table, extraLevy) } })
  return { p, ...p.lock('2026-06', [{ nr: '1310', amount: 2_000_00 }]) }
}

test('limits as the VBL publishes them (Rechengrößen 2027, No. 2 and 3)', () => {
  expect([payLimit('voluntary', '2026-05', false), payLimit('voluntary', '2026-11', true)]).toEqual([9_225_23, 16_144_15])
  expect([payLimit('levy', '2026-05', false), payLimit('levy', '2026-11', true)]).toEqual([9_295_26, 17_196_22])
})

describe('Bund and states: 8 percent for the voluntary insurance (§ 82 Abs. 1 VBLS)', () => {
  test('8 % of 978.88 free of tax and contributions', () => {
    const { slip } = high('tvoed-bund')
    expect(slip.gross).toBe(10_204_11)
    const l = slip.lines.find((x) => x.nr === '5130')!
    expect([l.amount, l.tax, l.sv, l.payee?.pooled ?? false]).toEqual([78_31, 'frei', 'frei', false])
    expect(slip.lines.some((x) => x.nr === '5142')).toBe(false)
  })
  test('towns and districts do not pay it', () => {
    expect(high('tvoed-vka').slip.lines.some((x) => x.nr === '5130')).toBe(false)
  })
})

describe('additional levy for people from before 2002 (§ 82 Abs. 2 VBLS)', () => {
  test('9 % of 908.85 beside the levy; both share the tax-free part and the flat tax', () => {
    // Levy 5.49 % of 10,204.11 = 560.21, additional levy 81.80, together 642.01.
    // Free 338.00 (4 % of 101,400 ÷ 12), flat 92.03, the rest of 211.98 is taxed with the pay.
    expect(splitLevy({ base: 10_204_11, rates: { levy: 5.49, levyOwn: 1.81, flatMonth: 92_03 }, freeRoom: 338_00, first: true, extra: 81_80 })).toMatchObject({ levy: 642_01, free: 338_00, flat: 92_03, taxed: 211_98, socialUntaxed: 362_27 })
    const { slip } = high('tvoed-vka', true)
    const of = (nr: string, tax?: string) => sumLines(slip.lines, (l) => l.nr === nr && (!tax || l.tax === tax))
    expect([of('5140'), of('5142')]).toEqual([560_21, 81_80])
    expect([of('5140', 'frei'), of('5140', 'pauschal20'), of('5140', 'laufend'), of('5142', 'laufend')]).toEqual([338_00, 92_03, 130_18, 81_80])
    expect(slip.sv.regular).toBe(10_204_11 + 362_27 + 211_98)
  })
  test('the yearly notice gives it a section with Versicherungsmerkmal 17 and the pay above the limit', () => {
    const { p } = high('tvoed-vka', true)
    const [row] = fundNotice(db, p.client, 2026).rows
    expect(row!.sections.map((s) => [s.payer, s.feature, s.tax, s.pay, s.amount])).toContainEqual(['01', '17', '10', 908_85, 81_80])
    expect(row!.sections.filter((s) => s.feature === '10').reduce((n, s) => n + s.pay, 0)).toBe(10_204_11)
  })
})
