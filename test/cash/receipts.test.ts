import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { discountOf, openDsfinvk } from '../../src/core/cash/dsfinvk.ts'
import { closingKey, localTime, type TillExport, type TillReceipt, Unsorted } from '../../src/core/cash/export.ts'
import { readIndex, readTable } from '../../src/core/cash/table.ts'
import { processData, utcTime, writeDsfinvk } from '../../src/core/cash/write.ts'
import { twoDays, unit } from './tills.ts'

const folder = join(import.meta.dir, '../../src/data/formats/samples/dsfinvk')
const sample = () => new Map(readdirSync(folder).filter((n) => /csv|xml$/.test(n)).map((n) => [n, readFileSync(join(folder, n), 'utf8')]))
const open = (files: Map<string, string | Uint8Array>) => openDsfinvk(new Map([...files].map(([name, content]) => [name, () => (typeof content === 'string' ? Buffer.from(content) : content)])))
const all = (e: TillExport, hold?: boolean): TillReceipt[] => [...e.receipts(hold)].flatMap((block) => block.receipts)

describe('receipts of the DSFinV-K sample', () => {
  test('six receipts of closing 17 with taxes, payments and lines', () => {
    const e = open(sample())
    expect([...e.receipts()].map((b) => b.closing)).toEqual([closingKey(e.closings[0]!)])
    const receipts = all(e)
    expect(receipts.map((r) => [r.uid, r.number, r.gross])).toEqual([['B-1', '1', 200_00], ['B-2', '2', 11_90], ['B-3', '3', 18_65], ['B-4', '4', 50_00], ['B-5', '5', -150_00], ['B-6', '6', -50]])
    expect(receipts.reduce((n, r) => n + r.gross, 0)).toBe(e.closings[0]!.total)
    expect(receipts[2]).toMatchObject({
      type: 'Beleg', void: false, start: '2026-11-20T12:00:00', end: '2026-11-20T12:02:00', operator: 'Bediener 1', discount: 0, tse: null, payments: [{ type: 'ECKarte', name: 'girocard', amount: 18_65 }],
      taxes: [{ key: 1, rate: 19, gross: 5_95, net: 5_00, tax: 95 }, { key: 2, rate: 7, gross: 10_70, net: 10_00, tax: 70 }, { key: 5, rate: 0, gross: 2_00, net: 2_00, tax: 0 }],
      lines: [{ text: 'Suppe', type: 'Umsatz', quantity: 2, price: 5_35, rate: 7, gross: 10_70 }, { text: 'Limonade', quantity: 1, price: 5_95, rate: 19, gross: 5_95 }, { text: 'Trinkgeld', type: 'TrinkgeldAN', rate: 0, gross: 2_00 }],
    })
  })
  test('the description names file, code page, separator and columns', () => {
    const files = sample()
    const xml = files.get('index.xml')!
    const layout = readIndex(xml).get('Bonkopf')!
    expect(layout).toMatchObject({ file: 'transactions.csv', separator: ';', encoding: 'utf-8' })
    expect(layout.columns.slice(0, 5)).toEqual(['Z_KASSE_ID', 'Z_ERSTELLUNG', 'Z_NR', 'BON_ID', 'BON_NR'])
    // Another file name, tabs, the Windows code page and no line with names.
    const [, ...rows] = files.get('lines.csv')!.trimEnd().split('\r\n')
    files.delete('lines.csv')
    const table = /<Table>\s*<URL>lines\.csv<\/URL>[\s\S]*?<\/Table>/.exec(xml)![0]
    const changed = table.replace('lines.csv', 'Daten/positionen.txt').replace('<UTF8/>', '<ANSI/>').replace(/<ColumnDelimiter>.*?<\/ColumnDelimiter>/, '<ColumnDelimiter>&#9;</ColumnDelimiter>')
    const german = Buffer.from(rows.join('\r\n').replaceAll(';', '\t').replace('Suppe', 'Süppchen'), 'latin1')
    const e = open(new Map<string, string | Uint8Array>([...files, ['index.xml', xml.replace(table, changed)], ['positionen.txt', german]]))
    expect(all(e)[2]!.lines[0]).toMatchObject({ text: 'Süppchen', quantity: 2, price: 5_35, gross: 10_70 })
  })
  test('only closings, sums and payments are needed', () => {
    const files = sample()
    for (const name of ['index.xml', 'transactions_vat.csv', 'lines.csv', 'lines_vat.csv', 'datapayment.csv', 'vat.csv', 'cashregister.csv']) files.delete(name)
    const e = open(files)
    expect(e.closings[0]!.total).toBe(130_05)
    expect(all(e)[1]).toMatchObject({ gross: 11_90, taxes: [], payments: [], lines: [] })
    files.delete('transactions.csv')
    expect(all(open(files))).toEqual([])
  })
  test('texts with separators, quotes and line breaks', () => {
    const rows = [...readTable(Buffer.from('Z_NR;TEXT;N\n1;"Tee; heiß";2\n2;"Zoll 5"" lang\nzweite Zeile";3\n3;"Kuchen "groß"";4\n'), undefined, ['TEXT', 'N', 'FEHLT'])]
    expect(rows).toEqual([['Tee; heiß', '2', ''], ['Zoll 5" lang\nzweite Zeile', '3', ''], ['Kuchen "groß"', '4', '']])
  })
})

describe('two days of an invented till, written after the specification', () => {
  const days = twoDays()
  const files = writeDsfinvk(days)
  test('comes back as it was', () => {
    const e = open(files)
    expect(e.closings.map((c) => [c.number, c.date, c.total, c.cash, c.problems])).toEqual([['7', '2026-12-01', 37_30, 26_80, []], ['8', '2026-12-02', 31_50, 31_50, []]])
    expect(all(e)).toEqual(days.closings.flatMap((c) => c.receipts))
    expect(e).toMatchObject({ units: [unit], registers: [{ id: 'K1', serial: 'SN-0815' }] })
  })
  test('void with its original, training, struck line, discount', () => {
    const receipts = all(open(files))
    expect(receipts[4]).toMatchObject({ void: true, gross: -10_50, references: [{ type: 'Transaktion', uid: '2026-12-01/4' }] })
    expect(receipts[5]).toMatchObject({ type: 'AVTraining', gross: 10_50, payments: [] })
    expect(receipts[6]!.lines[1]).toMatchObject({ text: 'Kuchen', void: true })
    // Two coffees for 6.40 less 1.60.
    expect(receipts[2]).toMatchObject({ discount: 1_60, gross: 8_90, lines: [{ price: 2_40, gross: 4_80, discount: 1_60 }, { discount: 0 }] })
  })
  test('a reduction as a line of its own counts as well (section 4.2.4)', () => {
    const line = { text: '', quantity: 1, price: 0, rate: 19, void: false, discount: 0 }
    expect(discountOf([{ ...line, type: 'Umsatz', gross: 10_00, discount: 50 }, { ...line, type: 'Rabatt', gross: -2_00 }, { ...line, type: 'Rabatt', gross: -9_00, void: true }])).toBe(2_50)
  })
  test('version 2.0 writes the serial number of the TSE in base64', () => {
    const old = new Map(files).set('tse.csv', files.get('tse.csv')!.replaceAll(unit.serial, Buffer.from(unit.serial, 'hex').toString('base64')))
    expect(all(open(old))[0]!.tse!.unit).toBe(unit.serial)
  })
  test('files in another order are noticed and read in a second way', () => {
    const [head, ...rows] = files.get('lines.csv')!.trimEnd().split('\r\n')
    const mixed = new Map(files).set('lines.csv', [head, rows.at(-1), ...rows.slice(0, -1)].join('\r\n'))
    expect(() => all(open(mixed))).toThrow(Unsorted)
    const receipts = all(open(mixed), true)
    expect(receipts.reduce((n, r) => n + r.lines.length, 0)).toBe(rows.length)
    // The other way round: a row of the first closing at the very end.
    const late = new Map(files).set('datapayment.csv', files.get('datapayment.csv')!.replace(/^((?:.*\r\n){1})(.*\r\n)([\s\S]*)$/, '$1$3$2'))
    expect(() => all(open(late))).toThrow(Unsorted)
    expect(all(open(late), true)[0]!.payments).toEqual([{ type: 'Bar', name: 'Bar', amount: 10_50 }])
  })
  test('net prices (method "NETTO und UST") give the same gross', () => {
    const net = new Map(files).set('lines_vat.csv', files.get('lines_vat.csv')!.replace(/;(1|2|5);-?\d+,\d\d;(-?\d+,\d\d;-?\d+,\d\d\r)/g, ';$1;;$2'))
    expect(all(open(net)).map((r) => r.lines.map((l) => l.gross))).toEqual(days.closings.flatMap((c) => c.receipts.map((r) => r.lines.map((l) => l.gross))))
  })
})

describe('times', () => {
  test('with a zone become German time, summer time included (Directive 2000/84/EC: last Sundays of March and October, 1:00 UTC)', () => {
    expect(['2026-12-01T09:30:00.000Z', '2026-07-01T09:30:00Z', '2026-07-01T09:30:00+02:00', '2026-12-01T09:30:00+01:00', '2026-12-01 09:30', '2026-03-29T00:59:59Z', '2026-03-29T01:00:00Z', '2026-10-25T00:59:59Z', '2026-10-25T01:00:00Z', '2025-12-31T23:30:00Z', 'gestern'].map(localTime)).toEqual([
      '2026-12-01T10:30:00', '2026-07-01T11:30:00', '2026-07-01T09:30:00', '2026-12-01T09:30:00', '2026-12-01T09:30:00', '2026-03-29T01:59:59', '2026-03-29T03:00:00', '2026-10-25T02:59:59', '2026-10-25T02:00:00', '2026-01-01T00:30:00', '',
    ])
  })
  test('and back', () => expect(['2026-12-01T09:30:00', '2026-07-01T09:30:00'].map(utcTime)).toEqual(['2026-12-01T08:30:00', '2026-07-01T07:30:00']))
})

test('process data in the form of DSFinV-K 2.4 annex I', () => {
  const [, card, , , , , tip] = twoDays().closings[0]!.receipts
  expect(processData(card!)).toBe('Beleg^6.40_4.10_0.00_0.00_0.00^10.50:Unbar')
  expect(processData(tip!)).toBe('Beleg^6.40_0.00_0.00_0.00_1.00^7.40:Bar')
})
