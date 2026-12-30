import { describe, expect, test } from 'bun:test'
import { readTurnover } from '../../src/core/booking/line.ts'
import { readCents, readDate, readNumber } from '../../src/core/input.ts'
import { chosen, matchOptions } from '../../src/web/kit/options.ts'

describe('dates', () => {
  const at = (text: string) => readDate(text, '2026-11-05')
  test.each([
    ['7', '2026-11-07'], ['30.', '2026-11-30'], ['1503', '2026-03-15'], ['15.3.', '2026-03-15'], ['15.3', '2026-03-15'], ['15,3', '2026-03-15'], ['15 3 26', '2026-03-15'], ['150326', '2026-03-15'], ['15.03.2026', '2026-03-15'], ['15032026', '2026-03-15'], ['2026-03-15', '2026-03-15'], ['29.2.24', '2024-02-29'],
    // A date of birth: 2065 is further away than anybody plans.
    ['15.3.65', '1965-03-15'], ['31.12.45', '2045-12-31'],
  ])('%s is %s', (text, value) => expect(at(text)).toEqual({ value }))
  test.each([
    ['3111', 'Den 31.11. gibt es nicht.'], ['31.11.', 'Den 31.11. gibt es nicht.'], ['31.11.2026', 'Den 31.11. gibt es nicht.'], ['31', 'Den 31.11. gibt es nicht.'], ['15.13.', 'Den 15.13. gibt es nicht.'], ['0', 'Den 0.11. gibt es nicht.'],
    ['29.2.', 'Den 29.2.2026 gibt es nicht.'], ['290226', 'Den 29.2.2026 gibt es nicht.'],
    ['15o3', '„15o3“ ist kein Datum.'], ['morgen', '„morgen“ ist kein Datum.'], ['15.3.202', '„15.3.202“ ist kein Datum.'], ['15.3.6', '„15.3.6“ ist kein Datum.'], ['1.2.3.4', '„1.2.3.4“ ist kein Datum.'], ['1503202', '„1503202“ ist kein Datum.'], ['-15', '„-15“ ist kein Datum.'],
  ])('%s: %s', (text, problem) => expect(at(text)).toEqual({ problem }))
})

describe('amounts', () => {
  test.each([
    ['1190', 119000], ['1.190', 119000], ['1.190,5', 119050], ['1190.50', 119050], ['1190,', 119000], [',50', 50], ['1 190,50 €', 119050], ['-12', -1200], ['119+19,50', 13850], ['100-3', 9700], ['10*2,5', 2500], ['100*1,1905', 11905], ['100/3', 3333], ['1.234.567,89', 123456789],
  ])('%s', (text, value) => expect(readCents(text)).toEqual({ value }))
  test.each(['1190,5o', '1.190.5', '12,345,67', '1.19,50', '1,190.50', '119+', 'Arbeit', '100/0', '99999999999999999999'])('%s is refused', (text) => expect(readCents(text)).toEqual({ problem: `„${text}“ ist kein Betrag.` }))
  // 12,500 is twelve and a half here and twelve thousand on an English invoice.
  test.each(['1190,505', '12,500', '0.500', '1234.567'])('%s would be rounded or misread', (text) => expect(readCents(text)).toEqual({ problem: 'Höchstens zwei Stellen hinter dem Komma.' }))
  test('a long text is shortened in the sentence', () => expect(readCents('Arbeitsstunde Meister 238H Werkstatt')).toEqual({ problem: '„Arbeitsstunde Meister 23…“ ist kein Betrag.' }))
})

test('turnover: side and currency stay, a slip is refused', () => {
  expect(readTurnover('1.190,00 H')).toEqual({ value: { cents: 119000, side: 'H', currency: null } })
  expect(readTurnover('250,5 USD')).toEqual({ value: { cents: 25050, side: null, currency: 'USD' } })
  expect(readTurnover('119+38,50-')).toEqual({ value: { cents: 15750, side: 'H', currency: null } })
  expect(readTurnover('1190,5o')).toEqual({ problem: '„1190,5o“ ist kein Betrag.' })
  expect(readTurnover('1190,505 H')).toEqual({ problem: 'Höchstens zwei Stellen hinter dem Komma.' })
})

describe('numbers', () => {
  const read = (text: string, limits: Parameters<typeof readNumber>[1] = {}) => readNumber(text, limits)
  test('valid', () => {
    expect(read('3,625')).toEqual({ value: 3.625 })
    expect(read('1.250,5')).toEqual({ value: 1250.5 })
    expect(read('-2.5')).toEqual({ value: -2.5 })
    expect(read('0.125')).toEqual({ value: 0.125 })
    expect(read('31', { digits: 0, min: 1, max: 31 })).toEqual({ value: 31 })
  })
  test('refused, with the reason', () => {
    expect(read('1.19.5')).toEqual({ problem: '„1.19.5“ ist keine Zahl.' })
    expect(read('1,5,2')).toEqual({ problem: '„1,5,2“ ist keine Zahl.' })
    expect(read('12 Stück')).toEqual({ problem: '„12 Stück“ ist keine Zahl.' })
    expect(read('2,5', { digits: 0 })).toEqual({ problem: 'Bitte eine ganze Zahl eingeben.' })
    expect(read('2,55', { digits: 1 })).toEqual({ problem: 'Höchstens eine Stelle hinter dem Komma.' })
    expect(read('2,55555')).toEqual({ problem: 'Höchstens vier Stellen hinter dem Komma.' })
    expect(read('45', { digits: 0, min: 1, max: 31 })).toEqual({ problem: 'Höchstens 31.' })
    expect(read('0', { digits: 0, min: 1, max: 31 })).toEqual({ problem: 'Mindestens 1.' })
  })
})

describe('choosing from a list', () => {
  const accounts = [['1000', 'Kasse'], ['2891', 'Kalkulatorische Miete'], ['1200', 'Bank'], ['4210', 'Miete'], ['4211', 'Miete Lager'], ['8400', 'Erlöse 19 %'], ['10010', 'Holz Brandt'], ['12000', 'Tischlerei Ahrens']].map(([value, label]) => ({ value: value!, label: label! }))
  const personal = (text: string) => /^\d{5}$/.test(text)
  /** What Enter makes of the text, without an arrow key. */
  const enter = (text: string, free: (text: string) => boolean = personal, options = accounts) => {
    const { list, first } = matchOptions(options, text, free)
    return chosen(list, first, text, free)
  }
  test('a number, its beginning and a name are taken', () => {
    expect(enter('1200')).toBe('1200')
    expect(enter('42')).toBe('4210')
    expect(enter('miete')).toBe('4210')
    expect(enter('miet')).toBe('4210')
    expect(enter('brandt holz')).toBe('10010')
    expect(enter('')).toBe('')
  })
  test('a new customer number may be typed', () => expect(enter('10999')).toBe('10999'))
  test('an account that does not exist never becomes another one', () => {
    expect(enter('4444444')).toBeNull()
    // Customer 10010 starts like this, but four digits are a whole account.
    expect(enter('1001')).toBeNull()
    // 8400 only contains it.
    expect(enter('400')).toBeNull()
    expect(enter('Mitte')).toBeNull()
  })
  test('an arrow key still chooses from what the list offers', () => {
    const { list } = matchOptions(accounts, '1001', personal)
    expect(chosen(list, 0, '1001', personal)).toBe('10010')
  })
  test('free text stays as typed, also where the list has something longer', () => {
    const any = () => true
    expect(enter('1', (text) => /^\d{1,4}$/.test(text), [{ value: '10', label: 'EU-Lieferung' }, { value: '9', label: 'Vorsteuer 19 %' }])).toBe('1')
    expect(enter('Std', any, [{ value: 'Stück', label: 'Stück' }, { value: 'Stunden', label: 'Stunden' }])).toBe('Std')
    expect(enter('usd', any, [{ value: 'USD', label: 'US-Dollar' }])).toBe('USD')
    expect(enter('werkstatt', any, [{ value: '100', label: 'Werkstatt' }])).toBe('100')
  })
  test('the exact number comes first, however long the list is', () => {
    const many = [...Array.from({ length: 200 }, (_, i) => ({ value: `${10000 + i}`, label: `Kunde ${i}` })), { value: '100', label: 'Kasse' }]
    expect(enter('100', () => false, many)).toBe('100')
    expect(matchOptions(many, '100', () => false).list).toHaveLength(60)
  })
})
