import { describe, expect, test } from 'bun:test'
import { bzstImport, type BzstRow } from '../../src/core/tax/deductions/bzstCsv.ts'
import { buildingDue, buildingTax, type BuildingPayment } from '../../src/core/tax/deductions/construction.ts'
import { foreignDue, foreignTax, type ForeignPayment, licenceFree, licenceLimit, orderDue, orderRate, orderTax, showLimit } from '../../src/core/tax/deductions/foreign.ts'

const euro = (n: number) => Math.round(n * 100)

describe('§ 50a EStG', () => {
  const pay = (p: Partial<ForeignPayment>): ForeignPayment => ({ kind: 'rights', paidOn: '2026-05-04', form: 'company', amount: 0, costs: 0, expenses: 0, net: false, shows: 1, members: 1, relief: null, ...p })
  const tax = (p: Partial<ForeignPayment>) => {
    const r = foreignTax(pay(p))
    return [r.tax, r.soli, r.payout]
  }

  test('rates of § 50a Abs. 2 EStG with 5.5 % solidarity surcharge; example of the BZSt for a licence of 4,000 euro', () => {
    expect(tax({ amount: euro(4_000) })).toEqual([euro(600), euro(33), euro(3_367)])
    expect(tax({ kind: 'exploitation', amount: euro(4_000) })).toEqual([euro(600), euro(33), euro(3_367)])
    expect(tax({ kind: 'board', form: 'person', amount: euro(10_000) })).toEqual([euro(3_000), euro(165), euro(6_835)])
  })
  test('a treaty rate takes the solidarity surcharge first (§ 5 SolzG); same example with 10 %', () => {
    expect(tax({ amount: euro(4_000), relief: { rate: 1_000, by: 'certificate' } })).toEqual([euro(400), 0, euro(3_600)])
    expect(tax({ amount: euro(4_000), relief: { rate: 0, by: 'certificate' } })).toEqual([0, 0, euro(4_000)])
  })
  test('net agreement: factors of the BZSt on the paid amount and the costs taken over', () => {
    // 17.82 % and 0.98 %
    expect(tax({ kind: 'performance', amount: euro(4_500), costs: euro(500), net: true })).toEqual([euro(891), euro(49), euro(4_500)])
    // 43.89 % and 2.41 %
    expect(tax({ kind: 'board', form: 'person', amount: euro(10_000), net: true })).toEqual([euro(4_389), euro(241), euro(10_000)])
    // 10 % of the whole when 90 % are paid out: 3,600 / 0.9 = 4,000
    expect(tax({ amount: euro(3_600), net: true, relief: { rate: 1_000, by: 'certificate' } })).toEqual([euro(400), 0, euro(3_600)])
  })
  test('expenses: 30 % for persons and partnerships, 15 % for corporations of what is left (§ 50a Abs. 3 Satz 4 EStG)', () => {
    const show = { kind: 'performance', amount: euro(5_000), expenses: euro(2_000) } as const
    expect(tax({ ...show, form: 'person' })).toEqual([euro(900), euro(49.5), euro(4_050.5)])
    expect(tax({ ...show, form: 'transparent' })).toEqual([euro(900), euro(49.5), euro(4_050.5)])
    expect(tax({ ...show, form: 'company' })).toEqual([euro(450), euro(24.75), euro(4_525.25)])
    expect(tax({ ...show, form: 'person', net: true })).toEqual([euro(1_316.7), euro(72.3), euro(5_000)])
    expect(tax({ ...show, form: 'company', net: true })).toEqual([euro(534.6), euro(29.4), euro(5_000)])
    expect(tax({ ...show, form: 'person', expenses: euro(6_000) })).toEqual([0, 0, euro(5_000)])
  })
  test('performances up to 250 euro are free, from 2027 up to 500 euro (JStG 2026)', () => {
    expect([showLimit('2026-12-31'), showLimit('2027-01-01')]).toEqual([euro(250), euro(500)])
    const show = { kind: 'performance', form: 'person' } as const
    expect(tax({ ...show, amount: euro(250) })).toEqual([0, 0, euro(250)])
    // 15 % of 250.01 = 37.5015, 5.5 % of 37.50 = 2.0625
    expect(tax({ ...show, amount: euro(250.01) })).toEqual([3_750, 206, 25_001 - 3_956])
    expect(tax({ ...show, amount: euro(200), costs: euro(60) })).toEqual([euro(39), 214, euro(200) - euro(39) - 214])
    expect(tax({ ...show, amount: euro(500), paidOn: '2027-01-02' })).toEqual([0, 0, euro(500)])
    expect(tax({ kind: 'exploitation', form: 'person', amount: euro(250) })[0]).toBe(euro(37.5))
  })
  test('limit per person and performance: BMF 25.11.2010, examples 24 to 26', () => {
    const band = { kind: 'performance', form: 'transparent', members: 4 } as const
    expect(tax({ ...band, amount: euro(1_000) })[0]).toBe(0)
    expect(tax({ ...band, amount: euro(2_000), shows: 2 })[0]).toBe(0)
    expect(tax({ ...band, form: 'company', amount: euro(1_000) })[0]).toBe(euro(150))
  })
  test('small amounts for licences: 10,000 euro from 2024, 100,000 euro from 2027 (§ 50c Abs. 2 Satz 1 Nr. 2 EStG)', () => {
    expect([licenceLimit('2024-01-01'), licenceLimit('2026-12-31'), licenceLimit('2027-01-01')]).toEqual([euro(10_000), euro(10_000), euro(100_000)])
    // Examples of the BZSt: four times 5,000 euro in one year, the third and fourth are taxed.
    expect([0, 5_000, 10_000, 15_000].map((before) => licenceFree('2024-06-01', euro(5_000), euro(before)))).toEqual([true, true, false, false])
    // 8,000 in 2024; 6,000 and 6,000 in 2025: only the last one, and that in full.
    expect([licenceFree('2024-09-20', euro(8_000), 0), licenceFree('2025-02-20', euro(6_000), 0), licenceFree('2025-07-20', euro(6_000), euro(6_000))]).toEqual([true, true, false])
    expect(licenceFree('2024-03-01', euro(20_000), 0)).toBe(false)
  })
  test('due on the tenth after the quarter, moved to the next working day (§ 50a Abs. 5 Satz 3 EStG, § 108 Abs. 3 AO)', () => {
    expect(['2026-Q1', '2026-Q2', '2026-Q3', '2026-Q4'].map(foreignDue)).toEqual(['2026-04-10', '2026-07-10', '2026-10-12', '2027-01-11'])
  })
})

describe('§§ 48 to 48d EStG', () => {
  const item = (id: number, amount: number, p: Partial<BuildingPayment> = {}): BuildingPayment => ({ id, paidOn: '2026-05-04', amount: euro(amount), reverseVat: 0, free: null, expected: 0, ...p })
  const taxes = (rows: BuildingPayment[], rentOnly = false) => buildingTax(rows, rentOnly).map((r) => r.tax)

  test('15 % of the price with VAT; examples 5 and 11 of the leaflet of the Federal Ministry of Finance', () => {
    expect(buildingTax([item(1, 119_000)], false)[0]).toMatchObject({ base: euro(119_000), tax: euro(17_850), payout: euro(101_150) })
    expect(buildingTax([item(1, 100_000, { reverseVat: euro(19_000) })], false)[0]).toMatchObject({ base: euro(119_000), tax: euro(17_850), payout: euro(82_150) })
    expect(buildingTax([item(1, 19_040)], false)[0]).toMatchObject({ tax: euro(2_856), payout: euro(16_184) })
  })
  test('5,000 euro a year and contractor, 15,000 euro with tax-free rent only', () => {
    expect(taxes([item(1, 5_000)])).toEqual([0])
    expect(taxes([item(1, 5_000.01)])).toEqual([euro(750)])
    expect(taxes([item(1, 15_000)], true)).toEqual([0])
    expect(taxes([item(1, 15_000.2)], true)).toEqual([euro(2_250.03)])
  })
  test('what is expected this year counts from the first payment, a surprise is made up with the next one', () => {
    expect(taxes([item(1, 3_000, { expected: euro(3_000) }), item(2, 3_000)])).toEqual([euro(450), euro(450)])
    expect(taxes([item(1, 3_000), item(2, 3_000)])).toEqual([0, euro(900)])
    // 15 % of 5,100 = 765, but only 200 are left to pay; the rest follows: 15 % of 6,100 = 915
    expect(taxes([item(1, 4_900), item(2, 200), item(3, 1_000)])).toEqual([0, euro(200), euro(715)])
  })
  test('payments with a certificate or for one of two let flats do not count', () => {
    expect(taxes([item(1, 10_000, { free: 'certificate' }), item(2, 4_000)])).toEqual([0, 0])
    expect(taxes([item(1, 10_000, { free: 'flats' }), item(2, 5_100)])).toEqual([0, euro(765)])
  })
  test('every calendar year starts again', () => {
    expect(taxes([item(1, 4_000, { paidOn: '2025-12-30' }), item(2, 4_000, { paidOn: '2026-01-05' })])).toEqual([0, 0])
  })
  test('due on the tenth of the next month (§ 48a Abs. 1 EStG)', () => {
    expect(['2026-09', '2026-10', '2026-12'].map((m) => buildingDue(m, 'BW'))).toEqual(['2026-10-12', '2026-11-10', '2027-01-11'])
  })
})

describe('import file of the BZSt, version 1.0 as of 06.11.2026', () => {
  const row: BzstRow = {
    form: 'company', salutation: null, first: '', last: '', organisation: 'Nordic Pixel AB', foreignTin: '556000-1111', bzstNumber: '', country: 'SE', street: 'Storgatan 5', zip: '111 22', city: 'Stockholm',
    paidOn: '2026-10-05', kind: 'rights', shows: [], members: 1, right: 'copyright', rightText: '', birthDate: null, amount: euro(4_000), net: false, payout: euro(3_600), costs: 0, expenses: 0, rate: 1_500,
    relief: { by: 'certificate', rate: 1_000, share: null, from: '2026-01-01', to: '2028-12-31' }, tax: euro(400), soli: 0,
  }
  const cells = (text: string) => text.split('\r\n').at(-2)!.split(';')
  /** Column of a spreadsheet, A = 0. */
  const at = (name: string) => [...name].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

  test('ten rows of headings, 251 columns, data in the columns of the template', () => {
    const text = bzstImport([row])
    expect(text.startsWith('\ufeff')).toBe(true)
    const lines = text.split('\r\n')
    expect(lines).toHaveLength(12)
    expect(lines[3]).toContain('Version 1.0 | Stand 06.11.2026')
    const line = cells(text)
    expect(line).toHaveLength(251)
    expect(lines[9]!.split(';')).toHaveLength(251)
    const read = Object.fromEntries(['A', 'B', 'H', 'L', 'M', 'R', 'HS', 'HW', 'HZ', 'IC', 'ID', 'IG', 'IH', 'II', 'IL', 'IM'].map((c) => [c, line[at(c)]]))
    expect(read).toEqual({ A: '1', B: 'Juristische Person', H: 'Nordic Pixel AB', L: 'Schweden', M: 'Storgatan 5', R: '05.10.2026', HS: 'Urheberrechte', HW: '4.000,00 €', HZ: '3.600,00 €', IC: '15,00%', ID: '10,00%', IG: '01.01.2026', IH: '31.12.2028', II: 'Freistellungsbescheinigung des BZSt im Sinne von § 50c (2) Nummer 1 EStG liegt vor.', IL: '400,00 €', IM: '0,00 €' })
  })
  test('performances: days in pairs with the empty columns after every twenty, group with its members', () => {
    const shows = Array.from({ length: 21 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, count: i ? 1 : 2 }))
    const line = cells(bzstImport([{ ...row, form: 'transparent', kind: 'performance', right: null, organisation: 'Trio Aurora', members: 3, shows, relief: null }]))
    expect([line[at('S')], line[at('T')], line[at('BG')], line[at('BH')], line[at('HO')], line[at('HQ')], line[at('HS')], line[at('II')]]).toEqual(['01.10.2026', '2', '', '21.10.2026', 'Ja', '3', '', ''])
  })
})

describe('§ 50a Abs. 7 EStG, Anordnung des Finanzamts', () => {
  test('25 % der gesamten Einnahmen, 15 % bei Körperschaften, dazu der Solidaritätszuschlag', () => {
    expect([orderRate('person'), orderRate('transparent'), orderRate('company')]).toEqual([2_500, 2_500, 1_500])
    expect(orderTax({ amount: 1_000_000, costs: 0, net: false, rate: 2_500 })).toMatchObject({ tax: 250_000, soli: 13_750, payout: 736_250 })
    expect(orderTax({ amount: 1_000_000, costs: 0, net: false, rate: 1_500 })).toMatchObject({ tax: 150_000, soli: 8_250, payout: 841_750 })
  })
  test('trägt der Zahler die Steuer, stimmen die Faktoren bei 15 und 30 % mit denen des BZSt überein', () => {
    expect(orderTax({ amount: 1_000_000, costs: 0, net: true, rate: 1_500 })).toMatchObject({ rate: 1_782, soliRate: 98, payout: 1_000_000 })
    expect(orderTax({ amount: 1_000_000, costs: 0, net: true, rate: 3_000 })).toMatchObject({ rate: 4_389, soliRate: 241 })
    // 25 / (100 - 25 - 1.375) = 33.96 %, 1.375 / 73.625 = 1.87 %
    expect(orderTax({ amount: 1_000_000, costs: 0, net: true, rate: 2_500 })).toMatchObject({ tax: 339_600, soli: 18_700 })
  })
  test('fällig am 10. nach dem Quartal, bei Anordnung nach dem Monat', () => {
    expect(orderDue('2026-Q2', 'BW')).toBe('2026-07-10')
    // 10 October 2026 is a Saturday, 10 January 2027 a Sunday.
    expect(orderDue('2026-09', 'BW')).toBe('2026-10-12')
    expect(orderDue('2026-12', 'BW')).toBe('2027-01-11')
  })
})
