import { expect, test } from 'bun:test'
import { unzipSync } from 'fflate'
import { type ExportColumn, exportCell, fileTitle, listCsv, listXlsx } from '../../src/core/listExport.ts'

const cell = exportCell
test('a cell says what the page shows; amounts and dates stay values', () => {
  expect(cell('text', 'open', 'Offen')).toBe('Offen')
  expect(cell('text', 'open', null)).toBe('open')
  expect(cell('text', 'Vogt', 'Sabine Vogt\n2026-089, 27.12.')).toBe('Sabine Vogt, 2026-089, 27.12.')
  expect(cell('money', 3_115_66, '3.115,66 €')).toBe(3_115_66)
  expect(cell('number', 138, '138 Stk.')).toBe(138)
  expect(cell('number', 1234.567, '1.234,57')).toBe(1234.567)
  expect(cell('number', -12, '−12')).toBe(-12)
  // Sorted by something else than it says: minutes, a share, a part of a whole.
  expect(cell('number', 90, '1:30')).toBe('1:30')
  expect(cell('number', 0, '0:00')).toBe('0:00')
  expect(cell('number', 0.25, '25 %')).toBe('25 %')
  expect(cell('number', 12, '12 von 30')).toBe('12 von 30')
  expect(cell('date', '2026-12-29', 'heute, 29.12.')).toBe('2026-12-29')
  expect(cell('date', '2026-12-29T17:40:00.000Z', '29.12.26 18:40')).toBe('29.12.26 18:40')
  expect(cell('text', true, null)).toBe('ja')
  expect(cell('text', { a: 1 }, null)).toBeNull()
  // The server sends some dates and sums as null.
  expect(cell('money', null, null)).toBeNull()
})
test('the sign on the page counts: credit is negative, a turned amount stays turned', () => {
  expect(cell('money', 1_234_00, '1.234,00 H')).toBe(-1_234_00)
  expect(cell('money', 1_234_00, '1.234,00 S')).toBe(1_234_00)
  expect(cell('money', -1_234_00, '1.234,00 H')).toBe(-1_234_00)
  expect(cell('money', 500, '−5,00 €')).toBe(-500)
  // Rounded on the page: the file has the cents.
  expect(cell('money', 1_234_56, '1.235 €')).toBe(1_234_56)
  expect(cell('money', null, '12,50')).toBe(1250)
})
test('what the page hides stays hidden', () => {
  expect(cell('money', 4_200_00, '')).toBeNull()
  expect(cell('money', 4_200_00, 'vertraulich')).toBe('vertraulich')
  expect(cell('text', 'DE02120300000000202051', '')).toBeNull()
})

const columns: ExportColumn[] = [{ label: 'Kunde', type: 'text' }, { label: 'Datum', type: 'date' }, { label: 'Betrag', type: 'money' }]
test('CSV: German Excel opens it, no cell starts a formula (CWE-1236)', () => {
  expect(listCsv(columns, [['=1+1', '2026-12-29', -1_234_50], ['Vogt; "Sabine"', null, 5]])).toBe('\ufeff"Kunde";"Datum";"Betrag"\r\n"\'=1+1";"29.12.2026";-1234,50\r\n"Vogt; ""Sabine""";;0,05\r\n')
})
test('Excel: text is never a formula, amounts are numbers in euros', () => {
  const xml = new TextDecoder().decode(unzipSync(listXlsx('Rechnungen: offen', columns, [['=1+1', '2026-12-29', -1_234_50]], []))['xl/worksheets/sheet1.xml'])
  expect(xml).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1</t>')
  expect(xml).not.toContain('<f>')
  expect(xml).toContain('<v>-1234.5</v>')
  // 29.12.2026 is day 46385 of Excel
  expect(xml).toContain('<v>46385</v>')
})
test('the file is named after the page', () => {
  expect(fileTitle(['Rechnungen', 'Rechnungen', null, 'Café Linde / Inh. "Marta"'])).toBe('Rechnungen Café Linde Inh. Marta')
  expect(fileTitle([])).toBe('Liste')
})
