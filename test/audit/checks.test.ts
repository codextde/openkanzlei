import { describe, expect, test } from 'bun:test'
import { bankMatches, belowLimits, type Book, cashCounts, duplicates, type Entry, largeCash, lateEntries, missingDocuments, mixedKeys, negativeCash, numberGaps, oddHours, rareUsers, roundAmounts, splitInvoices, sundayInvoices, unusualPairs, vatCheck, yearEndEntries } from '../../src/core/audit/checks.ts'

const kinds: Record<string, ReturnType<Book['kind']>> = { '10000': 'customer', '10001': 'customer', '70000': 'supplier', '70001': 'supplier', '1000': 'asset', '1200': 'asset', '8400': 'revenue', '4930': 'expense', '4210': 'expense', '2020': 'expense', '4830': 'expense', '1576': 'tax_in', '0970': 'liability' }
let id = 0
const entry = (e: Partial<Entry> & Pick<Entry, 'account' | 'contra' | 'amount'>): Entry => ({ id: ++id, date: '2026-03-11', side: 'S', taxKey: null, doc1: null, text: 'Text', documentId: null, origin: 'manual', phase: 'run', reversal: false, createdAt: `2026-03-12T09:${String(id % 60).padStart(2, '0')}:00.000Z`, createdBy: 1, ...e })
const book = (entries: Entry[], floor = 100_00): Book => ({ entries, floor, yearEnd: '2026-12-31', kind: (nr) => kinds[nr], name: (nr) => `Konto ${nr}`, isCash: (nr) => nr === '1000', isMoney: (nr) => ['1000', '1200'].includes(nr), userName: (u) => `Person ${u}` })
const bill = (amount: number, doc1: string | null, date = '2026-03-11', partner = '70000', cost = '4930') => entry({ account: cost, contra: partner, amount, doc1, date })
const sale = (amount: number, doc1: string, partner = '10000') => entry({ account: partner, contra: '8400', amount, doc1 })

describe('invoices', () => {
  test('same partner, number and amount is a duplicate, however the number is written', () => {
    const found = duplicates(book([bill(238_00, 'RE-4711'), bill(238_00, 're 4711', '2026-04-02'), bill(238_00, 'X1', '2026-03-11', '70001')]))
    expect(found).toMatchObject([{ severity: 'high', key: '70000:re4711:23800', amount: 238_00 }])
    expect(found[0]!.entryIds).toHaveLength(2)
  })
  test('a cancelled booking, lines of one invoice and monthly rent are none', () => {
    const cancelled = [bill(238_00, 'A1'), { ...bill(238_00, 'A1'), reversal: true }, bill(238_00, 'A1')]
    expect(duplicates(book(cancelled))).toEqual([])
    expect(duplicates(book([bill(50_00, 'B1'), bill(50_00, 'B1', '2026-03-11', '70000', '4210')]))).toEqual([])
    expect(duplicates(book(['01', '02', '03'].map((m) => bill(999_99, `M${m}`, `2026-${m}-01`))))).toEqual([])
  })
  test('two odd amounts within 14 days with other numbers are worth a look, not after two months', () => {
    expect(duplicates(book([bill(1_234_56, 'A', '2026-03-01'), bill(1_234_56, 'B', '2026-03-12')]))).toMatchObject([{ severity: 'medium' }])
    expect(duplicates(book([bill(1_234_56, 'A', '2026-03-01'), bill(1_234_56, 'B', '2026-05-12')]))).toEqual([])
  })
  test('§ 14 Abs. 4 Nr. 4 UStG: gaps and repeated numbers in the own series', () => {
    const numbers = [1, 2, 3, 4, 6, 7, 8, 9, 10, 13, 14]
    const found = numberGaps(book([...numbers.map((n) => sale(100_00, `2026-${String(n).padStart(3, '0')}`)), sale(50_00, '2026-014', '10001')]))
    expect(found.map((f) => [f.check, f.severity])).toEqual([['reused', 'high'], ['gap', 'medium']])
    expect(found[1]!.title).toBe('3 Rechnungsnummern fehlen in der Reihe 2026-001 bis 2026-014')
    expect(found[1]!.reason).toContain('2026-005, 2026-011 bis 2026-012')
  })
  test('many invoices just below a limit, few above', () => {
    const limit = [{ amount: 1_000_00, label: 'Freigabe' }]
    const below = [951_00, 960_00, 985_00, 999_00].map((a, i) => bill(a, `L${i}`))
    expect(belowLimits(book(below), limit)).toMatchObject([{ key: '100000', entryIds: below.map((e) => e.id) }])
    expect(belowLimits(book([...below, bill(1_010_00, 'O1'), bill(1_020_00, 'O2')]), limit)).toEqual([])
  })
  test('one order in two invoices of a day, each below the limit', () => {
    const found = splitInvoices(book([bill(700_00, 'S1'), bill(650_00, 'S2'), bill(300_00, 'S3', '2026-03-12')]), [{ amount: 1_000_00, label: 'Freigabe' }])
    expect(found).toMatchObject([{ amount: 1_350_00, key: '70000:2026-03-11' }])
  })
  test('invoices dated on a Sunday, unless the supplier always does that', () => {
    const week = ['02', '03', '04', '05', '08'].map((d, i) => bill(200_00, `W${i}`, `2026-03-${d}`))
    expect(sundayInvoices(book(week))).toMatchObject([{ entryIds: [week[4]!.id] }])
    expect(sundayInvoices(book(['01', '08', '15'].map((d, i) => bill(200_00, `W${i}`, `2026-03-${d}`))))).toEqual([])
  })
})

describe('who and when', () => {
  const day = (createdAt: string, createdBy = 1) => entry({ account: '4930', contra: '1200', amount: 10_00, createdAt, createdBy })
  test('late in the evening and on Saturdays in Berlin time, summer time included', () => {
    const normal = Array.from({ length: 20 }, (_, i) => day(`2026-07-${String(6 + (i % 5)).padStart(2, '0')}T08:${String(i).padStart(2, '0')}:00Z`))
    const night = day('2026-07-08T20:30:00Z')
    const saturday = day('2026-07-11T10:00:00Z')
    const evening = day('2026-01-08T20:30:00Z')
    expect(oddHours(book([...normal, night, saturday, evening]))).toMatchObject([{ entryIds: [night.id, saturday.id] }])
  })
  test('a run of the program at night is not a person', () => {
    expect(oddHours(book([...Array.from({ length: 40 }, () => day('2026-07-08T01:00:10Z')), day('2026-07-08T08:00:00Z')]))).toEqual([])
  })
  test('people who hardly book here, and accounts that are locked by now', () => {
    const rows = [...Array.from({ length: 200 }, () => day('2026-07-08T08:00:00Z', 1)), day('2026-07-08T08:00:00Z', 2), ...Array.from({ length: 20 }, () => day('2026-07-08T08:00:00Z', 3))]
    expect(rareUsers(book(rows), new Set([3])).map((f) => [f.key, f.severity])).toEqual([['2', 'low'], ['3', 'medium']])
  })
  test('typed at the end of the year, against profit, without money', () => {
    const wanted = entry({ date: '2026-12-31', account: '2020', contra: '0970', amount: 5_000_00 })
    const others = [entry({ date: '2026-12-31', account: '4930', contra: '1200', amount: 5_000_00 }), entry({ date: '2026-12-31', account: '4830', contra: '0970', amount: 5_000_00, origin: 'assets' }), entry({ date: '2026-11-30', account: '2020', contra: '0970', amount: 5_000_00 })]
    expect(yearEndEntries(book([wanted, ...others])).flatMap((f) => f.entryIds)).toEqual([wanted.id])
  })
  test('GoBD Rz. 45 ff.: entered more than 60 days after the date', () => {
    expect(lateEntries(book([entry({ account: '4930', contra: '1200', amount: 1, date: '2026-01-10', createdAt: '2026-05-01T08:00:00Z' }), entry({ account: '4930', contra: '1200', amount: 1, date: '2026-01-10', createdAt: '2026-02-01T08:00:00Z' })]))).toMatchObject([{ key: '2026-01' }])
  })
})

describe('accounts and documents', () => {
  test('cost against revenue (§ 246 Abs. 2 HGB); benefits in kind from the pay run are fine', () => {
    expect(unusualPairs(book([entry({ account: '4930', contra: '8400', amount: 500_00 })]))).toMatchObject([{ key: '4930|8400', severity: 'medium' }])
    expect(unusualPairs(book([entry({ account: '4930', contra: '8400', amount: 500_00, origin: 'payroll' })]))).toEqual([])
  })
  test('costs without number and file; a fixed monthly amount weighs less', () => {
    const rent = ['01', '02', '03'].map((m) => entry({ account: '4210', contra: '1200', amount: 3_000_00, date: `2026-${m}-01` }))
    const found = missingDocuments(book([...rent, entry({ account: '4930', contra: '1200', amount: 5_000_00 }), entry({ account: '4830', contra: '0970', amount: 9_000_00 }), entry({ account: '4930', contra: '1200', amount: 300_00, doc1: 'R1' }), entry({ account: '1200', contra: '8400', amount: 20_00, text: null })]), (nr) => nr === '4830')
    expect(found.map((f) => [f.check, f.key, f.severity])).toEqual([['noDocument', '4210', 'low'], ['noDocument', '4930', 'medium'], ['noText', 'all', 'low']])
  })
  test('round amounts, but not a contract that repeats', () => {
    const found = roundAmounts(book([bill(5_000_00, 'G1'), ...['01', '02', '03'].map((m) => bill(1_000_00, `G${m}`, `2026-${m}-01`))]))
    expect(found).toMatchObject([{ key: '4930', amount: 5_000_00 }])
  })
  test('§ 12 UStG: tax has to be 19 % of the base, two cents of rounding allowed', () => {
    const line = (tax: number) => ({ entryId: 1, account: '4930', code: 'VST19', rate: 19, base: 100_00, tax })
    expect(vatCheck(book([]), [line(19_00), line(19_02)], [], [])).toEqual([])
    expect(vatCheck(book([]), [line(7_00)], [{ entryId: 2, account: '1576', amount: 50_00 }], [{ entryId: 3, account: '8400', amount: 100_00 }]).map((f) => [f.key, f.severity])).toEqual([['VST19', 'high'], ['typed:1576', 'medium'], ['none:8400', 'high']])
  })
  test('the same cost with another tax key than usual', () => {
    const month = (m: number, taxKey: string | null) => entry({ account: '4930', contra: '1200', amount: 50_00, text: `Telefon 0${m}/2026`, taxKey })
    const rows = [1, 2, 3, 4, 5].map((m) => month(m, '9'))
    expect(mixedKeys(book([...rows, month(6, null)]))).toMatchObject([{ entryIds: [id] }])
    expect(mixedKeys(book(rows))).toEqual([])
  })
})

describe('money', () => {
  test('supplier paid to the account of an employee, spaces in the number do not matter', () => {
    const spent = () => ({ amount: 9, entryIds: [1] })
    const suppliers = [{ account: '70000', name: 'Blitz Service', iban: 'DE02 1203 0000 0000 2020 51' }, { account: '70001', name: 'A', iban: 'DE75512108001245126199' }, { account: '70002', name: 'B', iban: 'DE75512108001245126199' }]
    const found = bankMatches(suppliers, [{ name: 'Eva Kurz', iban: 'DE02120300000000202051' }], spent)
    expect(found.map((f) => [f.check, f.severity, f.key])).toEqual([['employeeBank', 'high', '70000'], ['sharedBank', 'medium', 'DE75512108001245126199']])
    expect(found[0]!.title).toContain('Eva Kurz')
  })
  test('§ 146 Abs. 1 AO: days with less than nothing in the till', () => {
    const [f] = negativeCash(book([]), '1000', [{ date: '2026-01-02', balance: 10_00, entryIds: [1] }, { date: '2026-01-03', balance: -5_00, entryIds: [2] }, { date: '2026-01-04', balance: -80_00, entryIds: [3] }])
    expect(f).toMatchObject({ severity: 'high', amount: 80_00, entryIds: [2, 3] })
    expect(f!.reason).toContain('03.01.2026')
  })
  test('counts that differ, and a till nobody counts', () => {
    const till = { account: '1000', name: 'Ladenkasse' }
    expect(cashCounts(till, [{ date: '2026-02-01', total: 90_00, expected: 120_00, by: 'Eva' }, { date: '2026-02-02', total: 100_05, expected: 100_00, by: 'Eva' }], 4)).toMatchObject([{ amount: 30_00, title: 'Ladenkasse: 30,00 € zu wenig am 01.02.2026' }])
    expect(cashCounts(till, [], 5)).toHaveLength(1)
    expect(cashCounts(till, [], 1)).toEqual([])
  })
  test('§ 10 Abs. 6a GwG: from 10,000 euros in cash; moving money to the bank is none', () => {
    const rows = [entry({ account: '1000', contra: '8400', amount: 10_000_00 }), entry({ account: '1000', contra: '8400', amount: 9_999_99 }), entry({ account: '1200', contra: '1000', amount: 15_000_00 })]
    expect(largeCash(book(rows), 10_000_00).flatMap((f) => f.entryIds)).toEqual([rows[0]!.id])
  })
  test('Art. 80 Abs. 1 VO (EU) 2024/1624: from 10 July 2027 money taken in and money paid out have their own text', () => {
    const day = { date: '2027-08-02', amount: 11_900_00 }
    const found = largeCash(book([entry({ account: '1000', contra: '8400', ...day }), entry({ account: '4980', contra: '1000', ...day }), entry({ account: '8400', contra: '1000', side: 'H', ...day }), entry({ account: '1000', contra: '8400', ...day, date: '2027-07-09' })]), 10_000_00)
    const [taken, spent, takenToo, before] = found.map((f) => f.reason)
    expect(taken).toContain('in bar annehmen')
    expect(taken).not.toContain('abziehbar')
    expect(spent).toContain('in bar zahlen')
    expect(spent).toContain('§ 4 Abs. 5 Satz 1 Nr. 14 EStG')
    expect(takenToo).toBe(taken!)
    expect(before).toContain('§ 10 Abs. 6a GwG')
  })
})
