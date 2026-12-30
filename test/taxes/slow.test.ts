import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { mentions, readNotice } from '../../src/core/elster/notice.ts'
import { readNoticeLines } from '../../src/core/elster/noticeLines.ts'
import { amountFields } from '../../src/core/elster/readable.ts'
import { readCertificates } from '../../src/core/tax/certificates.ts'
import { readAccount } from '../../src/core/tax/notices/account.ts'
import { paperOf } from '../../src/core/tax/notices/paper.ts'
import { letterText, rowsOf, taxIn } from '../../src/core/tax/notices/rows.ts'
import { readTradeData, tradeDataIn } from '../../src/core/tax/notices/tradeData.ts'
import { readTrade } from '../../src/core/tax/notices/trade.ts'
import { readAssessmentText } from '../../src/server/modules/taxes/readAssessment.ts'

setDefaultTimeout(300_000)
const fields = amountFields('UStVA', '2026')
const readers: Record<string, (text: string) => unknown> = {
  rowsOf, taxIn, paperOf, readNotice, readTrade, readAccount, readCertificates, readAssessmentText, mentions: (t) => mentions(t, '2026-01'),
  ...Object.fromEntries((['USt', 'UStVA', 'LStA'] as const).map((type) => [`lines ${type}`, (t: string) => readNoticeLines(t, type, type === 'UStVA' ? fields : amountFields(type, type === 'USt' ? '2025' : '2026'))])),
}
/** Anybody who may upload a text file can send these. */
const pieces = [
  ' ', '\t', '. ', '.', '_', '|', '1', '1 ', '1.', '1,11 ', '1.234,56  ', '1 234,00 ', '-', ':', 'a ', 'O,00 ', 'l1', '10.03.2027 ', 'Bescheid ', 'festgesetzt ', 'zu erstatten ', 'Bitte zahlen Sie ', 'Vorauszahlung 2027 ',
  'zu versteuerndes Einkommen ', 'für das Jahr ', 'innergemeinschaftlicher erwerb ', '19 % leistungen ', '13b ', 'grestg ', 'vorsteuer ', 'pauschale lohnsteuer ', '22. a) ', 'Arbeitgeber ', 'Summe ', 'Soll ', '2026 ',
]
const shapes: ((piece: string) => string)[] = [
  (p) => `x${p.repeat(200_000 / p.length)}x`,
  (p) => `Bescheid 1,00 ${p.repeat(200_000 / p.length)}x 1,00`,
  (p) => Array.from({ length: 300 }, () => `${p.repeat(1400 / p.length)}x 1,00`).join('\n'),
]

for (const [name, read] of Object.entries(readers)) {
  test(`${name} is done with every text at once`, () => {
    const slow: string[] = []
    for (const piece of pieces) for (const [n, shape] of shapes.entries()) {
      const text = shape(piece)
      const at = performance.now()
      read(text)
      const took = performance.now() - at
      // Some hundredths of a second; what searches again from every position needs many seconds.
      if (took > 4000) slow.push(`${JSON.stringify(piece)} ${n}: ${took.toFixed(0)} ms`)
    }
    expect(slow).toEqual([])
  })
}
/** The figures attached to a digital trade tax notice are read in the server's own thread. */
describe('data of a trade tax notice', () => {
  const file = (xml: string) => [{ name: 'a.xml', bytes: new TextEncoder().encode(xml) }]
  const head = '<x:bescheide.gewerbesteuer.generisch.0010 xmlns:x="http://www.esteuer.de/gewerbesteuer-bescheide/1.3/">'
  const whole = (inner: string) => `${head}${inner}</x:bescheide.gewerbesteuer.generisch.0010>`
  const quick = (work: () => unknown) => {
    const at = performance.now()
    try {
      return work()
    } catch (e) {
      return (e as Error).message
    } finally {
      expect(performance.now() - at).toBeLessThan(1500)
    }
  }
  test('whether an attachment is one shows at its head, and it has some kilobytes', () => {
    for (const piece of ['<x:bescheide.gewst2026 ', '<bescheide.', '<bescheide.a.a.a.a2026', 'bescheide.gewst2026']) expect(quick(() => tradeDataIn(file(piece.repeat(1_900_000 / piece.length))))).toBeNull()
    expect(quick(() => tradeDataIn(file(whole('<a/>'))))).toBe(whole('<a/>'))
    expect(quick(() => tradeDataIn(file(whole(' '.repeat(2_000_000)))))).toBeNull()
    expect(quick(() => tradeDataIn(file(' '.repeat(5000) + whole('<a/>'))))).toBeNull()
  })
  test('nesting, namespaces and dates without an end', () => {
    expect(quick(() => readTradeData(whole('<a>'.repeat(200_000))))).toContain('zu tief ineinander verschachtelt')
    expect(quick(() => readTradeData(whole(Array.from({ length: 20_000 }, (_, i) => `<a xmlns:p${i}="x">`).join(''))))).toContain('zu viele Namensräume')
    const days = Array.from({ length: 12_000 }, (_, i) => `<zahlungsaufforderung><betrag>1</betrag><zahlungBis>${1000 + Math.floor(i / 4)}-${['02', '05', '08', '11'][i % 4]}-15</zahlungBis></zahlungsaufforderung>`).join('')
    expect(quick(() => readTradeData(whole(`<gwstVorauszahlungen><bezugsjahr>2026</bezugsjahr><festsetzungAktuell>1</festsetzungAktuell>${days}</gwstVorauszahlungen>`)))).toMatchObject({ lines: { length: 12_000 } })
  })
})
test('a letter keeps its columns and its length, whatever is no letter is cut', () => {
  expect(letterText('a      b\t\tc \r\nd')).toBe('a  b  c \nd')
  expect(letterText('zeile\n'.repeat(5000)).split('\n')).toHaveLength(3000)
  expect(letterText('x'.repeat(5000))).toHaveLength(1500)
})
test('amounts at the end of a row, with numbers in front that would try every division', () => {
  const read = (row: string) => readNoticeLines(row, 'UStVA', fields).lines
  expect(read(`Lieferungen und sonstige Leistungen 19 % 1.000 190,00`)).toEqual({ Kz81: 100_000 })
  expect(read(`${'1'.repeat(40)}x`)).toEqual({})
  expect(read(`Beleg ${'1 '.repeat(200)}x`)).toEqual({})
})
