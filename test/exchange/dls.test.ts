import { expect, test } from 'bun:test'
import { type DlsInput, dlsTables, type PaidSlip } from '../../src/core/exchange/dls.ts'
import { tableCsv } from '../../src/core/exchange/gdpdu.ts'
import { readCsv } from '../../src/core/exchange/text.ts'
import { zRecord } from '../../src/core/payroll/record.ts'
import { line, type PayLine, type Slip } from '../../src/core/payroll/slip.ts'
import { standardWageType } from '../../src/core/payroll/wagetypes.ts'

/** Expected values come from the examples in the DLS package 2027.1 of the BZSt (FAQ, Bsp_Rueckrechnungen, Bsp_Korrekturen_AN_Stammdaten). */

const record = zRecord.parse({ firstName: 'Mara', lastName: 'Muster', start: '2027-01-01', taxClass: 1, street: 'Alter Weg 1' })
const zero = { wage: 0, soli: 0, church: 0 }
function slip(month: string, lines: PayLine[], wage = 0, settled = 0): Slip {
  const pay = lines.filter((l) => l.tax === 'laufend').reduce((n, l) => n + l.amount, 0)
  return {
    month, person: record, lines, gross: pay, taxable: { regular: pay, once: 0, free: 0 }, tax: { regular: { ...zero, wage }, once: zero, churches: [], flat: [], settled: { ...zero, wage: settled } },
    days: { from: `${month}-01`, to: `${month}-28`, tax: 30, sv: 30, workdays: 20, paidWorkdays: 20, hours: 160, paidHours: 160, vacation: 0, sick: 0, sickCalendar: 0, gapU: 0, notes: [] },
    sv: { insurer: null, regular: 0, once: { kv: 0, pv: 0, rvAlv: 0, total: 0 }, counted: { kv: 0, pv: 0, rvAlv: 0 }, midijob: false, lowPay: false, marchRule: false, childless: false, children: 0, lines: [], employee: 0, employer: 0, levies: 0, flatTax: 0 },
    net: pay - wage + settled, subsidy: { kv: 0, pv: 0, fund: 0 }, payout: pay - wage + settled, cost: pay, attachable: null, warnings: [], how: {},
  }
}
const salary = (euros: number) => [line(standardWageType('1000'), euros * 100)]
const end = (m: number) => `2027-${String(m).padStart(2, '0')}-${[31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]}`
const paid = (month: number, payMonth: number, s: Slip, before: Slip | null = null, change: Partial<PaidSlip['record']> = {}): PaidSlip => ({ employeeId: 1, number: 1111, month: s.month, payMonth: `2027-${String(payMonth).padStart(2, '0')}`, payDate: end(payMonth), slip: { ...s, person: { ...s.person, ...change } }, before, record: { ...record, ...change } })
const m = (n: number) => `2027-${String(n).padStart(2, '0')}`
const input = (rows: PaidSlip[], more: Partial<DlsInput> = {}): DlsInput => ({ year: 2027, rows, rhythm: 'month', employer: { taxNumber: '2884081508155', name: 'Muster GmbH', street: 'Weg 1', zip: '74523', city: 'Schwäbisch Hall', state: 'BW', office: { name: 'Finanzamt Schwäbisch Hall', nr: '2884' }, companyNumber: '12345678' }, version: '1.0', ...more })
const read = (i: DlsInput) => {
  const tables = dlsTables(i)
  return (name: string) => {
    const t = tables.find((x) => x.name === name)!
    const [head, ...rows] = readCsv(new TextDecoder().decode(tableCsv(t)), ';')
    return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(head!.map((h, n) => [h, r[n]!])))
  }
}
const pick = (rows: Record<string, string>[], ...keys: string[]) => rows.map((r) => keys.map((k) => r[k]))

test('DLS, Rückrechnungen 1.1: a rise from May paid in July shows the difference, not a reversal', () => {
  const rows = [
    ...[5, 6].map((n) => paid(n, n, slip(m(n), salary(2000)))),
    ...[5, 6].map((n) => paid(n, 7, slip(m(n), salary(2100)), slip(m(n), salary(2000)))),
    paid(7, 7, slip(m(7), salary(2100))),
  ]
  const lines = read(input(rows))('Lohnartenabrechnungsdaten').filter((r) => r.LA_Nr === '1000')
  expect(pick(lines, 'Abr_Jahr', 'Abr_Mon', 'Anm_Jahr', 'Anm_Ztr', 'Abr_Zahl', 'Zahl_Datum', 'Betrag')).toEqual([
    ['2027', '5', '2027', '5', '1', '31.05.2027', '2000,00'], ['2027', '6', '2027', '6', '1', '30.06.2027', '2000,00'],
    ['2027', '5', '2027', '7', '2', '31.07.2027', '100,00'], ['2027', '6', '2027', '7', '2', '31.07.2027', '100,00'], ['2027', '7', '2027', '7', '1', '31.07.2027', '2100,00'],
  ])
})

test('DLS, Änderungszähler 1.1 and 1.2: a move, and a tax class that comes late', () => {
  const moved = { street: 'Neuer Weg 2' }
  const plain = read(input([1, 2, 3, 4, 5].map((n) => paid(n, n, slip(m(n), salary(2000), 15_000), null, n < 3 ? {} : n < 5 ? moved : { ...moved, taxClass: 5 }))))
  expect(pick(plain('Arbeitnehmerstammdaten'), 'Abr_Mon', 'Aend_Zahl', 'St_Kl')).toEqual([['1', '1', '1'], ['2', '1', '1'], ['3', '2', '1'], ['4', '2', '1'], ['5', '3', '5']])
  expect(pick(plain('Lohnkontendaten'), 'Abr_Mon', 'Aend_Zahl', 'St_Brutto', 'LSt_nach_JA')).toEqual([['1', '1', '2000,00', '150,00'], ['2', '1', '2000,00', '150,00'], ['3', '2', '2000,00', '150,00'], ['4', '2', '2000,00', '150,00'], ['5', '3', '2000,00', '150,00']])

  const married = { ...moved, taxClass: 5 }
  const late = read(input([
    ...[1, 2, 3, 4, 5, 6].map((n) => paid(n, n, slip(m(n), salary(2000), 15_000), null, n < 3 ? {} : moved)),
    ...[5, 6].map((n) => paid(n, 7, slip(m(n), salary(2000), 21_000), slip(m(n), salary(2000), 15_000), married)),
    paid(7, 7, slip(m(7), salary(2000), 21_000), null, married),
  ]))
  expect(pick(late('Arbeitnehmerstammdaten').slice(3), 'Abr_Mon', 'Anm_Ztr', 'Aend_Zahl', 'St_Kl')).toEqual([['4', '4', '2', '1'], ['5', '5', '2', '1'], ['6', '6', '2', '1'], ['5', '7', '3', '5'], ['6', '7', '3', '5'], ['7', '7', '3', '5']])
  expect(pick(late('Lohnkontendaten').slice(6), 'Abr_Mon', 'Anm_Ztr', 'Aend_Zahl', 'Abr_Zahl', 'St_Brutto', 'LSt_nach_JA')).toEqual([['5', '7', '3', '2', '0,00', '60,00'], ['6', '7', '3', '2', '0,00', '60,00'], ['7', '7', '3', '1', '2000,00', '210,00']])
  // Nothing changed in the pay itself, so there is no line for it.
  expect(late('Lohnartenabrechnungsdaten').filter((r) => r.LA_Nr === '1000' && r.Abr_Zahl === '2')).toEqual([])
})

test('DLS, FAQ 18: factor in percent, and two changes in one line become two corrections', () => {
  const hours = (quantity: number, rate: number, percent = 100) => [line({ ...standardWageType('1010'), percent }, Math.round((quantity * rate * percent) / 100), [], { quantity, rate })]
  const z = ['Z_Einheit', 'Z_Menge', 'Z_Basis', 'Z_Prozent', 'Betrag'] as const
  const get = (rows: PaidSlip[]) => pick(read(input(rows))('Lohnartenabrechnungsdaten').filter((r) => r.LA_Nr === '1010'), ...z)
  expect(get([paid(1, 1, slip(m(1), hours(20, 1000, 150)))])).toEqual([['Stunden', '20,00', '10,00', '150,00', '300,00']])
  expect(get([paid(1, 1, slip(m(1), hours(100, 2000))), paid(1, 2, slip(m(1), hours(160, 2200)), slip(m(1), hours(100, 2000)))])).toEqual([
    ['Stunden', '100,00', '20,00', '100,00', '2000,00'], ['Stunden', '100,00', '2,00', '100,00', '200,00'], ['Stunden', '60,00', '22,00', '100,00', '1320,00'],
  ])
  // No sensible calculation behind the amount: all Z fields stay blank.
  expect(get([paid(1, 1, slip(m(1), [line(standardWageType('1010'), 77_700, [], { quantity: 20, rate: 1000 })]))])).toEqual([['', '', '', '', '777,00']])
})

test('DLS, FAQ 9 and 19: blanks, zeros, empty dates and the yearly settlement', () => {
  const get = read(input([paid(12, 12, slip(m(12), salary(3000), 50_000, 5_000))]))
  expect(pick(get('Lohnkontendaten'), 'LSt_vor_JA', 'LSt_nach_JA', 'SolZ', 'BMG_VERSFB', 'stfr_AL_AR')).toEqual([['500,00', '450,00', '0,00', '', '0,00']])
  expect(pick(get('Arbeitnehmerstammdaten'), 'Eintritt', 'Austritt', 'StKl_Faktor', 'Gerf_Besch_2vH', 'Geschl')).toEqual([['01.01.2027', '00.00.0000', '', 'nein', '']])
  // Section IV: a field that the year does not have stays blank, but it stays in its place.
  const before = read(input([{ ...paid(12, 12, slip('2026-12', salary(3000), 50_000)), payMonth: '2026-12', payDate: '2026-12-31' }], { year: 2026 }))
  expect(pick(before('Lohnkontendaten'), 'stfr_AL_AR')).toEqual([['']])
  expect(Object.keys(before('Lohnkontendaten')[0]!)).toHaveLength(78)
})

test('DLS, FAQ 11: everything whose pay month, tax period or payday touches the year', () => {
  const december = { ...slip('2026-12', salary(2000)) }
  const rows: PaidSlip[] = [
    { ...paid(12, 12, december), payMonth: '2026-12', payDate: '2027-01-04' }, { ...paid(11, 11, slip('2026-11', salary(2000))), payMonth: '2026-11', payDate: '2026-11-30' },
    paid(12, 2, slip('2026-12', salary(2100)), december),
  ]
  expect(pick(read(input(rows))('Lohnkontendaten'), 'Abr_Jahr', 'Abr_Mon', 'Anm_Jahr', 'Anm_Ztr', 'Abr_Zahl', 'St_Brutto')).toEqual([['2026', '12', '2026', '12', '1', '2000,00'], ['2026', '12', '2027', '2', '2', '100,00']])
  expect(pick(read(input(rows, { year: 2026 }))('Lohnkontendaten'), 'Abr_Mon', 'Anm_Ztr')).toEqual([['11', '11'], ['12', '12'], ['12', '2']])
  expect(pick(read(input(rows, { rhythm: 'quarter' }))('Lohnkontendaten'), 'Anm_Ztr')).toEqual([['44'], ['41']])
})
