/** Seafarers: examples of the BG Verkehr, Beitragsübersicht 2026, No. 2.2.3.4, and contributions of 2026 worked out by hand. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { averageOf, seaAverage, seaName } from '../../src/core/payroll/sea.ts'
import { slipPostings } from '../../src/core/payroll/posting.ts'
import { wageTaxReturnOf } from '../../src/server/modules/payroll/authorities.ts'
import { type World, world } from '../helpers.ts'
import { person } from './locked.ts'

test('average pay after Abschnitt G: middle of a step of 25 euro', () => {
  for (const [pay, average] of [[1_940_00, 1_938_00], [2_034_99, 2_037_00], [4_800_00, 4_788_00], [2_983_32, 2_988_00], [3_150_00, 3_138_00], [8_500_00, 8_487_00], [8_407_50, 8_412_00], [9_105_00, 9_114_00], [150_00, 189_00], [212_00, 213_00]] as const) expect(averageOf(pay)).toBe(average)
})
test('table of the positions', () => {
  expect([seaName('0011'), seaAverage('0011', 2026)]).toEqual(['Kapitän (Große Fahrt), über 3.500 BRZ', { amount: 8_412_00, year: 2026 }])
  expect(seaAverage('0011', 2027)!.year).toBe(2026)
  expect(seaName('9999')).toBeNull()
})

let w: World
beforeAll(async () => void (w = await world()))
const settings = { companyNumber: '99012340', since: '2026-01' }

describe('pay', () => {
  test('contributions follow the average pay, tax the real pay', () => {
    const p = person(w.db, { record: { salary: 5_200_00, sea: { job: '02', ship: '40', licence: '16', key: '0038' } }, settings })
    const { slip, line } = p.lock('2026-03')
    // 0038: watch officer, 1st to 2nd year, 5,751.00 with board.
    expect([slip.sv.regular, slip.taxable.regular, slip.person.personGroup]).toEqual([5_751_00, 5_200_00, '140'])
    expect(slip.sv.lines.find((l) => l.branch === 'rv')!.arbeitnehmer).toBe(534_84)
    // Seemannskasse: 2 percent each of 5,751.00.
    expect([line('8016')!.amount, line('5170')!.amount]).toEqual([115_02, 115_02])
    expect(slip.payout).toBe(slip.net - 115_02)
  })
  test('Abschnitt G: average of three months, with extra pay and board; half a month counts half', () => {
    const p = person(w.db, { record: { start: '2026-04-16', salary: 4_000_00, sea: { key: '6420' } }, settings })
    const april = p.lock('2026-04').slip
    // 11 of 22 working days = 2,000 and board of 174 for 15 days: 2,174 / 15 = 144.933 a day, 4,348 a month, step 4,325 to 4,350: 4,338; half of it.
    expect([april.sea!.pay, april.sea!.average, april.sv.regular]).toEqual([2_174_00, 4_338_00, 2_169_00])
    const may = p.lock('2026-05', [{ nr: '2000', amount: 500_00 }]).slip
    // 2,174 + 4,000 + 500 + 348 = 7,022 / 45 days = 156.044: 4,681 a month, step 4,675 to 4,700: 4,687.50 becomes 4,689.
    expect([may.sea!.average, may.sv.regular, may.sv.once.total]).toEqual([4_689_00, 4_689_00, 0])
  })
  test('home wages on a ship of the ISR: the real pay with board', () => {
    const p = person(w.db, { record: { salary: 1_800_00, nationality: 'PH', sea: { key: '', insurance: '30', board: 'full', fund: 'none' } }, settings })
    const { slip, line } = p.lock('2026-03')
    expect([slip.sv.regular, line('8016')]).toEqual([2_148_00, undefined])
  })
})

/** § 41a Abs. 4 EStG as amended on 19.06.2022, 72 months from June 2021 on (§ 52 Abs. 40a EStG): the last month is May 2027. */
describe('wage tax the shipping company keeps', () => {
  const crew = { salary: 5_200_00, sea: { job: '02', ship: '40', licence: '16', key: '0038', taxKept: true } }
  const seen = (since: string, months: string[], record = {}) => {
    const p = person(w.db, { record: { ...crew, start: `${since}-01`, ...record }, settings: { ...settings, since }, year: Number(since.slice(0, 4)) })
    return { ...p, slips: months.map((m) => p.lock(m).slip) }
  }
  test('all of the wage tax, but no Solidaritätszuschlag and no church tax; it is income of the company', () => {
    const { slips: [slip], client } = seen('2026-03', ['2026-03'], { church: 'ev' })
    const { wage, church } = slip!.tax.regular
    expect(wage).toBeGreaterThan(0)
    expect(slip!.sea!.taxKept).toBe(wage)
    const r = wageTaxReturnOf(w.db, client, '2026-03')
    expect([r.values['42'], r.values['33'], r.values['48'], r.total]).toEqual([wage, wage, 0, church])
    const tax = slipPostings(slip!, 'skr03').filter((i) => i.debit === '1741' || i.credit === '1741')
    expect(tax.map((i) => [i.debit, i.credit, i.amount])).toEqual([['1755', '1741', wage + church], ['1741', '8603', wage]])
  })
  test('tax class V counts as class I', () => {
    const [one, five] = [1, 5].map((taxClass) => seen('2026-03', ['2026-03'], { taxClass }).slips[0]!)
    expect(five!.tax.regular.wage).toBeGreaterThan(one!.tax.regular.wage)
    expect(five!.sea!.taxKept).toBe(one!.tax.regular.wage)
  })
  test('the BAV-Förderbetrag leaves the tax account the same way: 30 percent of 80.00 (§ 100 Abs. 2 EStG)', () => {
    const p = person(w.db, { record: { salary: 2_400_00 }, settings })
    const { slip } = p.lock('2026-03', [{ nr: '5131', amount: 80_00 }])
    expect(wageTaxReturnOf(w.db, p.client, '2026-03').values['45']).toBe(24_00)
    expect(slipPostings(slip, 'skr03').filter((i) => i.debit === '1741').map((i) => [i.credit, i.amount])).toEqual([['8603', 24_00]])
  })
  test('ends with May 2027, and only where it is ticked', () => {
    const { slips: [may, june] } = seen('2027-05', ['2027-05', '2027-06'])
    expect(may!.sea!.taxKept).toBe(may!.tax.regular.wage)
    expect(june!.sea!.taxKept).toBeUndefined()
    expect(june!.warnings.some((x) => x.includes('Mai 2027'))).toBe(true)
    expect(seen('2026-03', ['2026-03'], { sea: { ...crew.sea, taxKept: false } }).slips[0]!.sea!.taxKept).toBeUndefined()
  })
})

test('audit file and notice carry the data of the sea', async () => {
  const p = person(w.db, { record: { salary: 5_200_00, start: '2026-01-01', birthPlace: 'Kiel', birthCountry: 'DE', svNumber: '15070685C108', birthDate: '1985-06-07', activityKey: '523142113', hazardClass: '100', street: 'Kai 1', zip: '24103', city: 'Kiel', sea: { job: '02', ship: '40', licence: '16', key: '0038' } }, settings })
  p.lock('2026-01')
  const { wagesFiles } = await import('../../src/server/modules/payroll/eubp.ts')
  const { files } = wagesFiles(w.db, p.client, '2026-01', '2026-01')
  const text = files.map((f) => f.text).join('')
  expect(text).toContain('DBS302104016100380000575100')
  expect(text).toContain('DBS40')
  expect(files.flatMap((f) => f.findings ?? []).filter((x: { field?: string }) => /DBS|SMK|persgr/i.test(JSON.stringify(x)))).toEqual([])
})
