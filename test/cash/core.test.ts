import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { openDsfinvk } from '../../src/core/cash/dsfinvk.ts'
import { missingNumbers, ownerProblem } from '../../src/core/cash/export.ts'
import { countPieces, firstShortage, inOrder, takingsFromCount } from '../../src/core/cash/lines.ts'
import { accountFor, cashOf, reportDifference, reportSplits, salesCase } from '../../src/core/cash/report.ts'

const folder = join(import.meta.dir, '../../src/data/formats/samples/dsfinvk')
const sample = () => new Map(readdirSync(folder).filter((n) => /csv|xml$/.test(n)).map((n) => [n, readFileSync(join(folder, n), 'utf8')]))
const readDsfinvk = (files: Map<string, string>) => openDsfinvk(new Map([...files].map(([name, text]) => [name, () => Buffer.from(text)]))).closings
const line = (id: number, date: string, amount: number, number: number | null = null) => ({ id, date, amount, number })

describe('cash lines', () => {
  test('coins and notes add up', () => expect(countPieces({ 5000: 3, 2000: 2, 200: 4, 5: 3, 1: 2 })).toBe(150_00 + 40_00 + 8_00 + 15 + 2))
  test('within a day money in comes first, closed lines keep their number', () => {
    expect(inOrder([line(1, '2026-12-02', -500), line(2, '2026-12-02', 900), line(3, '2026-12-01', 100)]).map((l) => l.id)).toEqual([3, 2, 1])
    expect(inOrder([line(1, '2026-12-02', 900, 2), line(2, '2026-12-02', -500, 1)]).map((l) => l.id)).toEqual([2, 1])
  })
  test('finds the day on which more was spent than there was', () => {
    expect(firstShortage([line(1, '2026-12-01', 1000), line(2, '2026-12-02', -1500), line(3, '2026-12-03', 5000)], 200)).toEqual({ date: '2026-12-02', balance: -300 })
    expect(firstShortage([line(1, '2026-12-01', -1000), line(2, '2026-12-01', 800)], 200)).toBeNull()
  })
  // Kassenbericht of an open drawer: closing stock + expenses + withdrawals + deposits at the bank - opening stock - private money put in = takings.
  test('takings of an open drawer follow from the count', () => expect(takingsFromCount({ counted: 612_40, before: 150_00, paidOut: 48_90 + 300_00, paidIn: 50_00 })).toBe(761_30))
})

describe('DSFinV-K', () => {
  const [closing] = readDsfinvk(sample())
  test('reads the sample: total 130.05, cash 111.40, without problems', () => {
    expect(closing).toMatchObject({ register: 'KASSE-01', number: '17', date: '2026-11-20', total: 130_05, problems: [] })
    expect(cashOf(closing!.payments)).toBe(111_40)
    // 200.00 of it were in the drawer in the morning.
    expect(closing!.cash).toBe(-88_60)
    expect(closing!.cases.find((c) => c.rate === 7)).toMatchObject({ type: 'Umsatz', gross: 10_70, net: 10_00, tax: 70 })
    expect(reportDifference(closing!.cases, closing!.payments)).toBe(0)
  })
  test('every case goes to its account, card sales leave the drawer at once, the opening stock is not booked', () => {
    const splits = reportSplits(closing!.cases, closing!.payments, { of: (c) => ({ account: accountFor(c, 'skr03', false), taxKey: null }), cards: '1361' })
    expect(splits.map((s) => [s.account, s.amount])).toEqual([['8400', 17_85], ['8300', 10_70], ['1590', 2_00], ['1796', 50_00], ['1360', -150_00], ['2309', -50], ['1361', -18_65]])
    expect(splits.reduce((n, s) => n + s.amount, 0)).toBe(closing!.cash)
  })
  test('columns are found by name, amounts that do not add up are reported', () => {
    const files = sample()
    files.set('payment.csv', '"ZAHLART_TYP";"Z_ZAHLART_BETRAG";"NEU";"Z_NR";"Z_ERSTELLUNG";"Z_KASSE_ID"\r\n"Bar";100,40;"x";17;"2026-11-20T18:05:00+01:00";"KASSE-01"\r\n')
    const [bad] = readDsfinvk(files)
    expect(bad!.problems.join(' ')).toContain('gehen nicht auf')
  })
  test('rounding of five decimals lands on the largest line', () => {
    const files = sample()
    files.set('businesscases.csv', files.get('businesscases.csv')!.replace('17,85000;15,00000;2,85000', '17,84500;14,99580;2,84920'))
    const [c] = readDsfinvk(files)
    expect(c!.problems).toEqual([])
    expect(reportDifference(c!.cases, c!.payments)).toBe(0)
  })
  test('refuses a file that is something else', () => expect(() => readDsfinvk(new Map([['a.csv', 'x;y']]))).toThrow('fehlt die Datei'))
  test('asks when the export belongs to somebody else', () => {
    expect(ownerProblem(closing!, { taxNumber: null, vatId: 'DE 999 999 999' })).toBeNull()
    expect(ownerProblem(closing!, { taxNumber: null, vatId: 'DE811128135' })).toContain('Beispiel Handel GmbH')
  })
  test('gaps in the numbers', () => expect(missingNumbers(['17', '19', '18', '23', '21', 'A1'])).toEqual(['20', '22']))
})

test('a small business (§ 19 UStG) books takings without tax', () => {
  expect(accountFor(salesCase('Umsatz', 100_00, 0), 'skr04', true)).toBe('4185')
  expect(salesCase('Umsatz', 119_00, 19)).toMatchObject({ key: 1, net: 100_00, tax: 19_00 })
})
