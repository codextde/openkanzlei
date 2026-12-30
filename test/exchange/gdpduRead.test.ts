import { expect, test } from 'bun:test'
import { FormatError, toWindows1252 } from '../../src/core/exchange/text.ts'
import { findFile, readIndex, readTable } from '../../src/core/exchange/gdpduRead.ts'

const index = (tables: string, more = '') => new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE DataSet SYSTEM "gdpdu-01-09-2004.dtd">
<DataSet><Version>1.0</Version><DataSupplier><Name>Meyer &amp; Söhne KG</Name><Location>Hamm</Location><Comment>FIBU</Comment></DataSupplier>${more}<Media><Name>CD 1</Name>${tables}</Media></DataSet>`)
const col = (name: string, type: string, rest = '') => `<VariableColumn><Name>${name}</Name>${type}${rest}</VariableColumn>`

test('Beschreibungsstandard: the defaults hold when the index says nothing', () => {
  // DTD: ANSI, ";", CRLF, double quotes, decimal comma, grouping point, DD.MM.YYYY, years before 30 belong to 2000.
  const set = readIndex(index(`<Table><URL>daten/konten.txt</URL><Name>Konten</Name><VariableLength>${col('Nr', '<Numeric/>')}${col('Name', '<AlphaNumeric/>')}${col('Saldo', '<Numeric><Accuracy>2</Accuracy></Numeric>')}${col('Tag', '<Date/>')}</VariableLength></Table>`))
  expect(set.supplier).toEqual({ name: 'Meyer & Söhne KG', location: 'Hamm', comment: 'FIBU' })
  const table = readTable(set.tables[0]!, toWindows1252('8400;"Erlöse; ""19 %""";-1.234,56;01.02.2026\r\n1200;Bank;5;31.12.2026\r\n'))
  expect(table.header).toEqual(['Nr', 'Name', 'Saldo', 'Tag'])
  expect(table.rows).toEqual([['8400', 'Erlöse; "19 %"', '-1234,56', '2026-02-01'], ['1200', 'Bank', '5', '2026-12-31']])
  expect(table.lines).toEqual([1, 2])
})

test('Beschreibungsstandard: own separators, a date format, implied decimals, a map and a heading line', () => {
  const set = readIndex(index(`<Table><URL>b.csv</URL><UTF8/><DecimalSymbol>.</DecimalSymbol><DigitGroupingSymbol>,</DigitGroupingSymbol><Range><From>2</From><Length>2</Length></Range><Epoch>50</Epoch><VariableLength>
    <ColumnDelimiter>&#9;</ColumnDelimiter><RecordDelimiter>&#10;</RecordDelimiter><TextEncapsulator>'</TextEncapsulator>
    ${col('Datum', '<Date><Format>YYMMDD</Format></Date>')}${col('Cent', '<Numeric><ImpliedAccuracy>2</ImpliedAccuracy></Numeric>')}${col('Betrag', '<Numeric><Accuracy>2</Accuracy></Numeric>')}
    ${col('SH', '<AlphaNumeric/>', '<Map><From>0</From><To>Soll</To></Map><Map><From>1</From><To>Haben</To></Map>')}${col('Text', '<AlphaNumeric/>')}</VariableLength></Table>`))
  expect(set.tables[0]!.name).toBe('b.csv')
  const table = readTable(set.tables[0]!, new TextEncoder().encode(`Kopf\n260201\t-12345\t1,234.5\t0\t'Fa. "Blau"'\n490131\t7\t0.05\t1\t"wörtlich"\n990101\t1\t1\t1\tgehört nicht dazu\n`))
  expect(table.rows).toEqual([['2026-02-01', '-123,45', '1234,5', 'Soll', 'Fa. "Blau"'], ['2049-01-31', '0,07', '0,05', 'Haben', '"wörtlich"']])
})

test('Beschreibungsstandard: fixed length with and without line ends', () => {
  const column = (tag: string, name: string, type: string, from: number, end: string) => `<${tag}><Name>${name}</Name>${type}<FixedRange><From>${from}</From>${end}</FixedRange></${tag}>`
  const body = `${column('FixedPrimaryKey', 'Konto', '<AlphaNumeric/>', 1, '<To>4</To>')}${column('FixedColumn', 'Name', '<AlphaNumeric/>', 5, '<Length>6</Length>')}${column('FixedColumn', 'Betrag', '<Numeric><ImpliedAccuracy>2</ImpliedAccuracy></Numeric>', 11, '<Length>7</Length>')}`
  const packed = readIndex(index(`<Table><URL>f.dat</URL><FixedLength><Length>17</Length>${body}</FixedLength></Table>`)).tables[0]!
  expect(readTable(packed, toWindows1252('1000Kasse 00012341200Bänke -000005')).rows).toEqual([['1000', 'Kasse', '12,34'], ['1200', 'Bänke', '-0,05']])
  const lines = readIndex(index(`<Table><URL>f.dat</URL><OEM/><FixedLength><RecordDelimiter>&#13;&#10;</RecordDelimiter>${body}</FixedLength></Table>`)).tables[0]!
  // 0x84 is ä in the old code page of DOS.
  expect(readTable(lines, Uint8Array.from([...'1200B\u0084nke 0000500\r\n'].map((c) => c.charCodeAt(0)))).rows).toEqual([['1200', 'Bänke', '5,00']])
})

test('the example of the tax administration is read completely', async () => {
  const { groups } = await import('../../src/data/formats/dls.json')
  const { dlsTables } = await import('../../src/core/exchange/dls.ts')
  const { indexXml } = await import('../../src/core/exchange/gdpdu.ts')
  const written = indexXml({ name: 'A', location: 'B', comment: 'C' }, 'Lohn', { from: '2026-01-01', to: '2026-12-31' }, dlsTables({ year: 2026, rows: [], rhythm: 'month', version: '1', employer: { taxNumber: null, name: 'A', street: null, zip: null, city: null, state: 'BW', office: null, companyNumber: '' } }), '2027.1')
  const set = readIndex(new TextEncoder().encode(written))
  expect(set.tables.map((t) => [t.url, t.columns.length])).toEqual(groups.map((g) => [g.file, g.fields.length]))
  expect(set.tables[2]).toMatchObject({ from: '2026-01-01', to: '2026-12-31', firstRow: 2 })
})

test('files are found beside the index, whatever the slashes and capitals', () => {
  const names = ['Export/index.xml', 'Export/Daten/KONTEN.TXT', 'andere/konten.txt']
  expect(findFile(names, 'Export/index.xml', 'daten\\konten.txt')).toBe('Export/Daten/KONTEN.TXT')
  expect(findFile(names, 'Export/index.xml', '../andere/konten.txt')).toBe('andere/konten.txt')
  expect(findFile(names, 'Export/index.xml', 'fehlt.txt')).toBeNull()
})

test('what is no index is refused in words, and entities never expand', () => {
  expect(() => readIndex(new TextEncoder().encode('<html/>'))).toThrow(FormatError)
  expect(() => readIndex(new TextEncoder().encode('kein XML <'))).toThrow(FormatError)
  const bomb = new TextEncoder().encode('<!DOCTYPE DataSet [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><DataSet><Version>1</Version><Media><Name>&b;</Name><Table><URL>x</URL><VariableLength><VariableColumn><Name>&b;</Name><AlphaNumeric/></VariableColumn></VariableLength></Table></Media></DataSet>')
  expect(readIndex(bomb).tables[0]!.columns[0]!.name).toBe('&b;')
})
