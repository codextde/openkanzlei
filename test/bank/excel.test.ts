import { beforeEach, describe, expect, test } from 'bun:test'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { xlsx } from '../../src/core/xlsx.ts'
import { readWorkbook } from '../../src/core/xlsxRead.ts'
import type { Client } from '../../src/server/module.ts'
import { currentClient, type World, world } from '../helpers.ts'

const iban = 'DE89370400440532013000'
const german = { decimal: ',', date: 'dmy' } as const

/** A workbook with cells as Excel stores them, and its own number formats. */
const stored = (cells: string, { formats = '', xfs = '<xf numFmtId="0"/>', book = '' } = {}) => zipSync({
  'xl/workbook.xml': strToU8(`<workbook>${book}<sheets><sheet name="A" r:id="r1"/></sheets></workbook>`),
  'xl/styles.xml': strToU8(`<styleSheet><numFmts>${formats}</numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs>${xfs}</cellXfs></styleSheet>`),
  'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData><row>${cells}</row></sheetData></worksheet>`),
})

describe('Zellen, wie Excel sie speichert', () => {
  // ECMA-376 part 1, 18.17.4.1: serial 1 is 1 January 1900, 61 is 1 March 1900; in the 1904 system 0 is 1 January 1904.
  test('Tage als Zahl, mit eigenem Format, mit Uhrzeit, ab 1904', () => {
    const formats = '<numFmt numFmtId="170" formatCode="dd/mm/yy\\ hh:mm"/><numFmt numFmtId="171" formatCode="#,##0.00\\ &quot;days&quot;"/><numFmt numFmtId="172" formatCode="[h]:mm"/><numFmt numFmtId="173" formatCode="[$-407]mmmm"/>'
    const xfs = [0, 14, 170, 171, 172, 173].map((id) => `<xf numFmtId="${id}"/>`).join('')
    const cells = [['1', '46023'], ['2', '46023.75'], ['3', '46023'], ['4', '0.5'], ['5', '46023'], ['0', '46023'], ['1', '59'], ['1', '61']].map(([s, v]) => `<c s="${s}"><v>${v}</v></c>`).join('')
    const read = (book = '') => readWorkbook(stored(cells, { formats, xfs, book }), 1, german)![0]!.rows[0]
    expect(read()).toEqual(['01.01.2026', '01.01.2026', '46023', '12:00', '01.01.2026', '46023', '28.02.1900', '01.03.1900'])
    expect(read('<workbookPr date1904="1"/>')![0]).toBe('02.01.2030')
  })
  test('Zahlen ohne Reste der Rechnung und in der gewünschten Schreibweise', () => {
    const file = stored(['1234.5600000000001', '-0.1', '1E3', '1.5E-3', '12'].map((v) => `<c><v>${v}</v></c>`).join('') + '<c t="d"><v>2026-02-03</v></c><c t="str"><v>1.234,5</v></c>')
    expect(readWorkbook(file, 1, german)![0]!.rows).toEqual([['1234,56', '-0,1', '1000', '0,0015', '12', '03.02.2026', '1.234,5']])
    expect(readWorkbook(file, 1, { decimal: '.', date: 'ymd' })![0]!.rows[0]).toEqual(['1234.56', '-0.1', '1000', '0.0015', '12', '2026-02-03', '1.234,5'])
    expect(readWorkbook(file)![0]!.rows[0]![0]).toBe('1234.5600000000001')
  })
})

describe('Umsätze aus Excel', () => {
  let w: World
  let client: Client
  let accountId: number
  const upload = async (name: string, body: Uint8Array | string, fields: Record<string, string> = {}) => {
    const form = new FormData()
    form.append('file', new File([body as BlobPart], name))
    for (const [k, v] of Object.entries({ accountId: String(accountId), ...fields })) form.append(k, v)
    return (await (await w.fetch(`bank/${client.id}/import`, { method: 'POST', body: form })).json())[0]
  }
  const lines = async () => (await w.call('bank.transactions', { clientId: client.id, accountId, state: 'all', from: '2026-01-01', to: '2026-12-31' })).rows.map((t: any) => [t.date, t.amount, t.name, t.text])
  beforeEach(async () => {
    w = await world()
    client = currentClient(w.db)
    accountId = (await w.call('bank.saveAccount', { clientId: client.id, kind: 'giro', name: 'Girokonto', account: '1200', iban })).id
  })
  const sheet = (name: string, rows: (string | number)[][], labels = ['Tag', 'Wer', 'Wofür', 'Euro']) => ({ name, columns: labels.map((label, i) => ({ label, type: (['date', 'text', 'text', 'money'] as const)[i]! })), rows })
  const mapping = JSON.stringify({ date: 'Tag', amount: 'Euro', name: 'Wer', text: ['Wofür'], decimal: ',' })

  test('Eigene Spalten einmal zuordnen, danach kennt sie auch die CSV-Datei', async () => {
    const book = xlsx([sheet('Umsätze', [['2026-03-02', 'Bäcker', 'Brötchen', -1_250], ['2026-03-03', 'Kunde', 'Rechnung 77', 100_000]])])
    const question = await upload('umsatz.xlsx', book)
    expect(question).toMatchObject({ state: 'mapping', header: ['Tag', 'Wer', 'Wofür', 'Euro'], sheets: null })
    expect(question.rows[0]).toEqual(['02.03.2026', 'Bäcker', 'Brötchen', '-12,5'])
    expect((await upload('umsatz.xlsx', book, { mapping })).statements[0]).toMatchObject({ added: 2, problems: [] })
    expect(await lines()).toEqual([['2026-03-03', 100_000, 'Kunde', 'Rechnung 77'], ['2026-03-02', -1_250, 'Bäcker', 'Brötchen']])
    expect((await upload('umsatz.csv', 'Tag;Wer;Wofür;Euro\n02.03.2026;Bäcker;Brötchen;-12,50\n04.03.2026;A;B;1,00\n')).statements[0]).toMatchObject({ added: 1, duplicates: 1 })
  })

  test('Mehrere Blätter: gefragt wird nach dem Blatt, das zählt', async () => {
    const book = xlsx([{ name: 'Hinweise', columns: [{ label: 'Bitte beachten' }], rows: [['Nur zur Ansicht']] }, sheet('Februar', [['2026-02-02', 'A', 'x', 100]]), sheet('März', [['2026-03-02', 'B', 'y', 200]])])
    const question = await upload('jahr.xlsx', book)
    expect(question).toMatchObject({ state: 'mapping', sheets: ['Februar', 'März'], sheet: 'Februar' })
    expect(await upload('jahr.xlsx', book, { sheet: 'März' })).toMatchObject({ state: 'mapping', sheet: 'März', rows: [['02.03.2026', 'B', 'y', '2']] })
    expect((await upload('jahr.xlsx', book, { sheet: 'März', mapping })).statements[0]).toMatchObject({ added: 1, from: '2026-03-02' })
    // The columns are known by now, but not which sheet is meant.
    expect(await upload('jahr2.xlsx', xlsx([sheet('Februar', [['2026-02-02', 'A', 'x', 100]]), sheet('März', [['2026-03-02', 'B', 'y', 200]])]))).toMatchObject({ state: 'mapping', sheets: ['Februar', 'März'] })
    expect(await upload('jahr.xlsx', book, { sheet: 'Mai' })).toMatchObject({ state: 'error', error: 'Das Tabellenblatt „Mai“ gibt es in der Datei nicht.' })
  })

  test('Eine Zuordnung mit Dezimalpunkt gilt auch für die Zahlen von Excel', async () => {
    const english = { date: 'Day', amount: 'Sum', text: ['Info'], decimal: '.', dateFormat: 'mdy' }
    await upload('a.csv', 'Day,Info,Sum\n03/02/2026,x,"1,234.50"\n', { mapping: JSON.stringify(english) })
    const book = xlsx([{ name: 'A', columns: [{ label: 'Day', type: 'date' }, { label: 'Info' }, { label: 'Sum', type: 'money' }], rows: [['2026-03-04', 'y', 123_450]] }])
    expect((await upload('a.xlsx', book)).statements[0]).toMatchObject({ added: 1 })
    expect((await lines())[0]).toEqual(['2026-03-04', 123_450, null, 'y'])
  })

  test('Was keine Arbeitsmappe ist, sagt es', async () => {
    expect((await upload('alt.xls', 'xx')).error).toContain('.xlsx')
    const broken = unzipSync(xlsx([sheet('A', [])]))
    expect((await upload('leer.xlsx', zipSync({ 'a.txt': broken['xl/styles.xml']! }))).error).toContain('keine Arbeitsmappe')
    expect((await upload('leer.xlsx', xlsx([{ name: 'A', columns: [{ label: 'x' }], rows: [] }]))).error).toContain('keine Tabelle')
  })

  test('Zeilen, die nicht ganz zu lesen sind, stehen im Ergebnis; Summen am Ende nicht', async () => {
    const t = (text: string) => `<c t="inlineStr"><is><t>${text}</t></is></c>`
    const row = (day: string, text: string, amount: string) => `<row>${day}${t(text)}${amount}</row>`
    const bytes = zipSync({
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="A" r:id="r1"/></sheets></workbook>'),
      'xl/styles.xml': strToU8('<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>'),
      'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData><row>${t('Buchungstag')}${t('Verwendungszweck')}${t('Betrag')}</row>${[
        row('<c s="1"><v>46083</v></c>', 'Zeile 1', '<c><v>-12.5</v></c>'),
        row('<c s="1"><v>46084</v></c>', 'Formel ohne Wert', '<c><f>C2*2</f></c>'),
        row('<c s="1"><v>46085</v></c>', 'Fehler', '<c t="e"><f>C2/0</f><v>#DIV/0!</v></c>'),
        row('<c><v>46086</v></c>', 'Tag ohne Datumsformat', '<c><v>-99</v></c>'),
        row('<c/>', 'Ohne Tag', '<c><v>-7</v></c>'),
        row('<c s="1"><v>46087</v></c>', 'Nur ein Hinweis', '<c><v>0</v></c>'),
        row(t('Summe'), '', '<c><v>-111.5</v></c>'),
      ].join('')}</sheetData></worksheet>`),
    })
    const { statements: [s] } = await upload('formeln.xlsx', bytes, { mapping: JSON.stringify({ date: 'Buchungstag', amount: 'Betrag', text: ['Verwendungszweck'], decimal: ',' }) })
    expect(s.added).toBe(1)
    expect(s.problems).toEqual(['4 Zeilen sind ausgelassen, weil Tag oder Betrag fehlt oder nicht zu lesen ist: „03.03.2026 Formel ohne Wert“, „04.03.2026 Fehler #DIV/0!“, „46086 Tag ohne Datumsformat -99“ und eine weitere.'])
  })
})
