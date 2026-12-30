import { expect, test } from 'bun:test'
import { nextNumber, parseTurnover, readSecondField } from '../../src/core/booking/line.ts'
import { fillText, occurrences, spread, upcoming } from '../../src/core/booking/schedule.ts'
import { formatIban, isBic, isIban, isVatId } from '../../src/core/checks.ts'

test('turnover: the side is typed before or behind the amount', () => {
  const line = (cents: number, side: 'S' | 'H' | null, currency: string | null = null) => ({ cents, side, currency })
  expect(parseTurnover('1190')).toEqual(line(119000, null))
  expect(parseTurnover('1.190,00 H')).toEqual(line(119000, 'H'))
  expect(parseTurnover('1190s')).toEqual(line(119000, 'S'))
  expect(parseTurnover('H1190')).toEqual(line(119000, 'H'))
  expect(parseTurnover('-1190')).toEqual(line(119000, 'H'))
  expect(parseTurnover('1190-')).toEqual(line(119000, 'H'))
  expect(parseTurnover('+1190')).toEqual(line(119000, 'S'))
  expect(parseTurnover('1190+')).toEqual(line(119000, 'S'))
  expect(parseTurnover('119+38,50')).toEqual(line(15750, null))
  expect(parseTurnover('119+38,50-')).toEqual(line(15750, 'H'))
  expect(parseTurnover('250,5 USD')).toEqual(line(25050, null, 'USD'))
  expect(parseTurnover('250 USD H')).toEqual(line(25000, 'H', 'USD'))
  expect(parseTurnover('100 EUR')).toEqual(line(10000, null))
  expect(parseTurnover('100 €')).toEqual(line(10000, null))
  expect(parseTurnover('')).toBeNull()
  expect(parseTurnover('S')).toBeNull()
  expect(parseTurnover('12 Stück')).toBeNull()
})

test('document numbers count on and keep their zeros', () => {
  expect(nextNumber('2026-014')).toBe('2026-015')
  expect(nextNumber('RE0099')).toBe('RE0100')
  expect(nextNumber('999')).toBe('1000')
  expect(nextNumber('Vertrag')).toBe('Vertrag')
})

test('the second field is a due date when it reads like one', () => {
  expect(readSecondField('1504', '2026-03-20')).toEqual({ doc2: null, dueDate: '2026-04-15' })
  expect(readSecondField('15.04.26', '2026-03-20')).toEqual({ doc2: null, dueDate: '2026-04-15' })
  expect(readSecondField('1501', '2026-12-20')).toEqual({ doc2: null, dueDate: '2027-01-15' })
  expect(readSecondField('+30', '2026-03-20')).toEqual({ doc2: null, dueDate: '2026-04-19' })
  expect(readSecondField('4711', '2026-03-20')).toEqual({ doc2: '4711', dueDate: null })
  expect(readSecondField('LS 88', '2026-03-20')).toEqual({ doc2: 'LS 88', dueDate: null })
  expect(readSecondField(' ', '2026-03-20')).toEqual({ doc2: null, dueDate: null })
})

test('recurring dates: last day of short months, quarters, end', () => {
  expect(occurrences({ every: 'month', day: 31, start: '2026-01', end: null }, '2026-04-29').map((o) => o.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31'])
  expect(occurrences({ every: 'quarter', day: 15, start: '2025-11', end: '2026-05' }, '2026-12-31').map((o) => o.date)).toEqual(['2025-11-15', '2026-02-15', '2026-05-15'])
  expect(occurrences({ every: 'year', day: 29, start: '2024-02', end: null }, '2026-12-31').map((o) => o.date)).toEqual(['2024-02-29', '2025-02-28', '2026-02-28'])
  expect(upcoming({ every: 'month', day: 5, start: '2026-01', end: '2026-03' }, '2026-02-05', 5).map((o) => o.date)).toEqual(['2026-03-05'])
  expect(fillText('Miete {Monat} {Jahr}, Q{Quartal}/{MM}', '2026-05')).toBe('Miete Mai 2026, Q2/05')
})

test('§ 250 HGB: 1.200 € for October to September leave 900 € for the next year', () => {
  const parts = spread(120000, '2026-10-01', '2027-09-30', 'months')
  expect(parts).toHaveLength(12)
  expect(parts.filter((p) => p.month >= '2027').reduce((n, p) => n + p.amount, 0)).toBe(90000)
  const uneven = spread(100000, '2026-01-01', '2026-12-31', 'months').map((p) => p.amount)
  expect(uneven.reduce((a, b) => a + b, 0)).toBe(100000)
  expect(Math.max(...uneven) - Math.min(...uneven)).toBeLessThanOrEqual(1)
  // 365 € for 365 days from the middle of a month: one euro a day.
  expect(spread(36500, '2026-03-15', '2027-03-14', 'days')).toContainEqual({ month: '2026-03', amount: 1700 })
  expect(spread(36500, '2026-03-15', '2027-03-14', 'days').at(-1)).toEqual({ month: '2027-03', amount: 1400 })
})

test('IBAN: examples of the ISO 13616 registry', () => {
  for (const iban of ['DE89 3704 0044 0532 0130 00', 'GB29NWBK60161331926819', 'AT611904300234573201', 'CH9300762011623852957', 'FR1420041010050500013M02606', 'NL91ABNA0417164300']) expect(isIban(iban)).toBe(true)
  for (const iban of ['DE89370400440532013001', 'DE8937040044053201300', 'XX89370400440532013000', '', 'DE']) expect(isIban(iban)).toBe(false)
  expect(formatIban('de89370400440532013000')).toBe('DE89 3704 0044 0532 0130 00')
  expect(isBic('COBADEFFXXX')).toBe(true)
  expect(isBic('COBA')).toBe(false)
})

test('§ 27a UStG: VAT numbers by country, German check digit', () => {
  for (const id of ['DE136695976', 'DE 136 695 976', 'ATU13585627', 'NL123456789B13', 'FR40303265045', 'IE6388047V', 'EL123456789', 'PL1234567890']) expect(isVatId(id)).toBe(true)
  for (const id of ['DE136695977', 'DE12345678', '136695976', 'NL123456789', 'US123456789', '']) expect(isVatId(id)).toBe(false)
})
