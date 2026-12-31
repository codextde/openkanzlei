import { beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { strToU8, zipSync } from 'fflate'
import { readMunicipalRates } from '../../src/core/tax/property/municipal.ts'
import { readWorkbook } from '../../src/core/xlsxRead.ts'
import { testClient, type World, world } from '../helpers.ts'
import { town } from '../public/town.ts'

/** Lists from Excel and other programs, as people send them and as somebody makes them who wants the program to stand still. */
setDefaultTimeout(60_000)
const relation = (n: number) => `<Relationship Id="r${n}" Target="worksheets/sheet${n}.xml"/>`
const book = (sheets: Record<string, string>, files: Record<string, string> = {}) => zipSync(Object.fromEntries(Object.entries({
  'xl/workbook.xml': `<workbook><sheets>${Object.keys(sheets).map((name, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="r${i + 1}"/>`).join('')}</sheets></workbook>`,
  'xl/_rels/workbook.xml.rels': `<Relationships>${Object.keys(sheets).map((_, i) => relation(i + 1)).join('')}</Relationships>`,
  ...Object.fromEntries(Object.values(sheets).map((xml, i) => [`xl/worksheets/sheet${i + 1}.xml`, `<worksheet><cols><col min="1"/></cols><sheetData>${xml}</sheetData></worksheet>`])), ...files,
}).map(([name, text]) => [name, strToU8(text)])), { level: 9 })
const row = '<row r="1"><c r="A1"><v>1</v></c></row>'

test('the cells of a workbook: shared and own texts, yes and no, gaps, empty rows and hints for reading', () => {
  const shared = '<sst><si><t>Müller &amp; Söhne</t></si><si><r><t>zwei </t></r><r><t xml:space="preserve">Teile</t></r><rPh sb="0" eb="1"><t>stumm</t></rPh></si></sst>'
  const file = book({ 'A &lt;1&gt;': '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" s="1" t="s"><v>1</v></c><c r="D1"/></row><row r="2"/><row r="3"><c r="B3" t="b"><v>1</v></c><c t="inlineStr"><is><t>frei</t></is></c><c r="AA3"><v>1.5</v></c></row>', B: row }, { 'xl/sharedStrings.xml': shared })
  const [first, second] = readWorkbook(file)!
  expect(first).toEqual({ name: 'A <1>', rows: [['Müller & Söhne', '', 'zwei Teile'], [], ['', 'ja', 'frei', ...Array(23).fill(''), '1.5']], lines: [1, 2, 3] })
  expect(second!.rows).toEqual([['1']])
  expect(readWorkbook(file, 1)).toHaveLength(1)
  expect(readWorkbook(strToU8('Konto;Name'))).toBeNull()
  expect(readWorkbook(zipSync({ 'a.txt': strToU8('x') }))).toBeNull()
})
test('a workbook that grows: every sheet once, no more sheets, columns and cells than a list has', () => {
  const many = (n: number, xml = row) => book(Object.fromEntries(Array.from({ length: n }, (_, i) => [`s${i}`, xml])))
  const start = performance.now()
  const twice = book({ a: row.repeat(20_000) }, { 'xl/workbook.xml': `<sheets>${'<sheet name="a" r:id="r1"/>'.repeat(300)}</sheets>` })
  expect(twice.length).toBeLessThan(4000)
  expect(readWorkbook(twice)!.map((s) => s.rows.length)).toEqual([20_000])
  expect(() => readWorkbook(many(51))).toThrow('mehr als 50 Tabellenblätter')
  expect(readWorkbook(many(51), 1)).toHaveLength(1)
  expect(() => readWorkbook(book({ a: '<row><c r="ZZZ1"><v>1</v></c></row>' }))).toThrow('mehr Spalten')
  expect(readWorkbook(book({ a: '<row><c r="ZZZZZZ1"><v>1</v></c></row>' }))![0]!.rows).toEqual([['1']])
  expect(() => readWorkbook(book({ a: '<row><c r="XFD1"><v>1</v></c></row>'.repeat(400) }))).toThrow('zu groß für eine Liste')
  expect(() => readWorkbook(book({ a: '<row></row>'.repeat(1_100_000) }))).toThrow('zu groß für eine Liste')
  expect(() => readWorkbook(book({ a: '<row><c t="s"><v>0</v></c></row>'.repeat(5000) }, { 'xl/sharedStrings.xml': `<si><t>${'x'.repeat(1_000_000)}</t></si>` }))).toThrow('zu groß für eine Liste')
  expect(() => readWorkbook(zipSync({ 'xl/worksheets/sheet1.xml': new Uint8Array(70_000_000) }, { level: 9 }))).toThrow('größer als 60 MB')
  expect(performance.now() - start).toBeLessThan(20_000)
})
test('the headings of rates stand close above the first municipality', () => {
  const title = Array.from({ length: 30 }, (_, i) => [`Zeile ${i}`, '', '', 'Hebesatz Gewerbesteuer'])
  expect(readMunicipalRates([...title, ['AGS', 'Name', '', 'Hebesatz Grundsteuer B'], ['05111000', 'Ort', '', '500']]).rates).toMatchObject([{ ags: '05111000', trade: 50_000 }])
})

describe('the server answers others while it reads', () => {
  let w: World
  let clientId: number
  beforeAll(async () => {
    w = await world()
    clientId = testClient(w.db).id
    await w.call('industry.activatePack', { clientId, pack: 'retail' })
  })
  async function send(path: string, name: string, body: string | Uint8Array, fields: Record<string, string> = {}) {
    const form = new FormData()
    form.append('file', new File([body as BlobPart], name))
    for (const [k, v] of Object.entries(fields)) form.append(k, v)
    let [last, pause] = [performance.now(), 0]
    const beat = setInterval(() => ([pause, last] = [Math.max(pause, performance.now() - last), performance.now()]), 10)
    const answer = await w.fetch(path, { method: 'POST', body: form })
    await Bun.sleep(20)
    clearInterval(beat)
    expect(pause).toBeLessThan(1000)
    return { status: answer.status, ...((await answer.json()) as { error?: string }) }
  }
  const n = 15_000
  const wide = ';'.repeat(n)
  const twice = () => book({ a: row.repeat(20_000) }, { 'xl/workbook.xml': `<sheets>${'<sheet name="a" r:id="r1"/>'.repeat(300)}</sheets>` })

  test('rates, sellers, charts and the chart of a town', async () => {
    expect(await send('propertyTax/municipal', 'h.csv', `Hebesatz Grundsteuer B${wide}\n${'x\n'.repeat(n)}05111000;Ort;400\n`, { year: '2026' })).toMatchObject({ status: 400, error: expect.stringContaining('Hebesätzen') })
    expect(await send(`reliefs/${clientId}/platform-sellers`, 'v.csv', `Anbieternummer;Name;Tätigkeit${wide}\n${'1;a;Waren\n'.repeat(n)}`, { year: '2026' })).toMatchObject({ status: 400 })
    expect(await send('ledger/charts/import', 'k.csv', `Konto;Bezeichnung${wide}\n${'1000;Kasse\n'.repeat(n)}`, { name: 'Breit', base: 'skr04' })).toMatchObject({ status: 200 })
    for (const [path, fields] of [['propertyTax/municipal', { year: '2026' }], [`reliefs/${clientId}/platform-sellers`, { year: '2026' }], ['ledger/charts/import', { name: 'Zweimal', base: 'skr04' }]] as const) expect(await send(path, 'x.xlsx', twice(), fields)).toMatchObject({ status: 400, error: expect.not.stringContaining('Protokoll') })
    const t = await town(w, { state: 'TH', setUp: async (id) => { await w.call('public.startFrame', { clientId: id, state: 'TH', base: 'NW' }); return w.call('public.setUp', { clientId: id, state: 'NW' }) } })
    expect(await send(`public/${t.clientId}/frame`, 'r.csv', `Konto;Bezeichnung${';x'.repeat(10_000)}\n${'1000;a\n'.repeat(10_000)}`)).toMatchObject({ status: 200, loaded: ['Konten'] })
    expect(await send(`public/${t.clientId}/frame`, 'r.xlsx', twice())).toMatchObject({ status: 400, error: expect.stringContaining('Keine Überschriften') })
  })
  test('payroll, settlements and the books of another program', async () => {
    expect(await send(`payroll/${clientId}/import/movements`, 'l.txt', `Personalnummer;Lohnart;Menge\n${' '.repeat(300_000)}\n${'\r'.repeat(300_000)}`, { month: '2026-01' })).toMatchObject({ status: 200, rows: [] })
    expect(await send(`payroll/${clientId}/import/people`, 'p.csv', 'Name;Ort\nMuster;Ulm')).toMatchObject({ status: 400, error: expect.stringContaining('Nachname') })
    expect(await send(`industry/retail/${clientId}/import`, 'paypal.csv', `Datum,Uhrzeit,Zeitzone,Name,Typ,Status,Währung,Brutto,Gebühr,Netto,Transaktionscode\n01.01.2026,,,,${'bank'.repeat(100_000)},Abgeschlossen,EUR,"1,00",0,"1,00",A`)).toMatchObject({ status: 200, added: 1 })
    expect(await send(`industry/retail/${clientId}/import`, 'x.csv', 'a;b')).toMatchObject({ status: 400, error: expect.stringContaining('keine Abrechnung') })
    const column = (name: string) => `<VariableColumn><Name>${name}</Name><AlphaNumeric/></VariableColumn>`
    const index = (columns: number) => strToU8(`<DataSet><Media><Name>a</Name><Table><URL>a.csv</URL><Name>a</Name><VariableLength>${Array.from({ length: columns }, (_, i) => column(`F${i}`)).join('')}</VariableLength></Table></Media></DataSet>`)
    expect(await send(`exchange/${clientId}/import`, 'daten.zip', zipSync({ 'index.xml': index(20_000), 'a.csv': strToU8('1\r\n'.repeat(20_000)) }))).toMatchObject({ status: 400, error: expect.stringContaining('10 Millionen Zellen') })
    expect(await send(`exchange/${clientId}/import`, 'salden.csv', `Konto;Bezeichnung;Saldo${wide.repeat(4)}\n${'1000;Kasse;1,00\r'.repeat(50_000)}`)).toMatchObject({ status: 200 })
    expect(await send(`exchange/${clientId}/import`, 'beleg.pdf', '%PDF-')).toMatchObject({ status: 400, error: expect.stringContaining('Belegablage') })
  })
})
