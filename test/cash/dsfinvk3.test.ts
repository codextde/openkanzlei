import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { openDsfinvk, type TillFiles } from '../../src/core/cash/dsfinvk.ts'
import { readIndex, readTable } from '../../src/core/cash/table.ts'
import { rateSlot, readProcessData } from '../../src/core/cash/tse/check.ts'
import { readWorkbook } from '../../src/core/xlsxRead.ts'
import { tillReceipts, tillRegisters } from '../../src/server/modules/cash/service.ts'
import { testClient, world } from '../helpers.ts'

const utf8 = (text: string) => new TextEncoder().encode(text)

/** An invented closing with what version 3.0 allows: tills that fill only the gross or only the net sums, „keine“ for a receipt nobody paid, the table inside the receipt. */
describe('small invented file of version 3.0', () => {
  const file = (columns: string, ...rows: string[]) => () => utf8([`Z_KASSE_ID;Z_ERSTELLUNG;Z_NR;${columns}`, ...rows.map((r) => `K1;2028-02-01T18:00:00+01:00;7;${r}`)].join('\r\n'))
  const open = (cases: string[], ...unpaid: string[]) => openDsfinvk(new Map([
    ['cashpointclosing.csv', file('Z_BUCHUNGSTAG;TAXONOMIE_VERSION;NAME;Z_SE_ZAHLUNGEN;Z_SE_BARZAHLUNGEN', '2028-02-01;3.0.1;Testladen;17.25;17.25')],
    ['vat.csv', file('UST_SCHLUESSEL;UST_SATZ', '1;19', '2;7')], ['businesscases.csv', file('GV_TYP;UST_SCHLUESSEL;Z_UMS_BRUTTO;Z_UMS_NETTO;Z_UST', ...cases)], ['payment.csv', file('ZAHLART_TYP;Z_ZAHLART_BETRAG', 'Bar;17.25', ...unpaid)],
    ['transactions.csv', file('BON_ID;BON_NR;BON_TYP;ABRECHNUNGSKREIS;UMS_BRUTTO', 'a;1;Beleg;Theke;17.25', 'b;2;AVTransfer;Tisch 3;0')], ['datapayment.csv', file('BON_ID;ZAHLART_TYP;BASISWAEH_BETRAG', 'a;Bar;17.25', 'b;keine;0')],
  ]))
  const gross = ['Umsatz;1;11.90;;1.90', 'Umsatz;2;5.35;0;0.35']

  test.each([['gross', gross], ['net', ['Umsatz;1;;10.00;1.90', 'Umsatz;2;0;5.00;0.35']]])('only the %s sums are filled: the others follow from them, and nothing is wrong with that', (_, cases) => {
    const [closing] = open(cases).closings
    expect(closing!.cases).toEqual([{ type: 'Umsatz', name: null, key: 1, rate: 19, gross: 11_90, net: 10_00, tax: 1_90 }, { type: 'Umsatz', name: null, key: 2, rate: 7, gross: 5_35, net: 5_00, tax: 35 }])
    expect(closing!.problems).toEqual([])
  })
  test('„keine“ is the kind of payment „Keine“, in the closing and in the receipt', () => {
    const till = open(gross, 'keine;0')
    expect(till.closings[0]!.payments.map((p) => [p.type, p.amount])).toEqual([['Bar', 17_25], ['Keine', 0]])
    expect([...till.receipts()].flatMap((b) => b.receipts).map((r) => [r.uid, r.group, r.payments.map((p) => p.type)])).toEqual([['a', 'Theke', ['Bar']], ['b', 'Tisch 3', ['Keine']]])
  })
  test('process data begin with receipt and table; items signed on their own have no sums', () => {
    expect(readProcessData('"a"_"Platz ""links"""_""_""^11.90_5.35_0.00_0.00_0.00^17.25:Bar', 'Kassenbeleg-V2')).toEqual({ type: 'Beleg', gross: [11_90, 5_35, 0, 0, 0], cash: 17_25, other: 0 })
    expect(readProcessData('"a"_"Theke"_""_""^1_1_"Suppe"_5.35', 'Positionen-V2')).toBeNull()
  })
})

/**
 * The examples of the Federal Ministry of Finance are not part of this repository. Bundeszentralamt für Steuern publishes them with DSFinV-K 3.0.1 (December 2026):
 * https://www.bzst.de/DE/Unternehmen/Aussenpruefungen/DigitaleSchnittstelleFinV/digitaleschnittstellefinv_node.html, package dsfinv_k_3_0_1.zip.
 * Unpack it and name the folder: DSFINVK_EXAMPLES=/path bun test test/cash/dsfinvk3.test.ts
 */
const folder = process.env.DSFINVK_EXAMPLES ?? ''
const [description, workbook] = [join(folder, '02_index.xml/index.xml'), join(folder, '03_Beispiele/20261218_DSFinV-K_Beispiele.xlsx')]

/** Every filled sheet of the workbook as the CSV file its index.xml describes. */
function published(): TillFiles {
  const xml = readFileSync(description, 'utf8')
  const sheets = new Map(readWorkbook(new Uint8Array(readFileSync(workbook)))!.map((s) => [s.name.trim(), s.rows]))
  const files: TillFiles = new Map([['index.xml', () => utf8(xml)]])
  for (const [table, { file }] of readIndex(xml)) {
    const [head, ...rows] = sheets.get(table) ?? []
    if (!head || rows[0]?.[0] === 'Nicht im Beispiel enthalten') continue
    // As the first sheet says, the quotes inside the process data are doubled already.
    const cell = (text: string, i: number) => `"${head[i] === 'TSE_VORGANGSDATEN' ? text : text.replaceAll('"', '""')}"`
    files.set(file, () => utf8([head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n')))
  }
  return files
}

describe.skipIf(!folder || !existsSync(description) || !existsSync(workbook))('official examples of version 3.0.1', () => {
  const read = () => {
    const files = published()
    const { closings, receipts } = openDsfinvk(files)
    const all = [...receipts()].flatMap((b) => b.receipts)
    return { files, closings, receipts: all, receipt: (example: string) => all.find((r) => r.uid === `Beispiel ${example}`)! }
  }

  test('sixteen closings, gross method: net sums stay empty and nothing is wrong with that', () => {
    const { closings } = read()
    expect(closings.map((c) => [c.number, c.total, c.cash])).toEqual([
      ['11', 0, 0], ['13', 23_00, 23_00], ['14', 0, 0], ['16', 23_00, 23_00], ['17', 0, 0], ['19', 23_00, 23_00], ['20', 50_00, 50_00], ['21', 0, 0], ['22', 50_00, 50_00], ['24', 0, 0], ['25', 300_00, 0], ['27', 3170_00, 3170_00],
      ['28', -4037_00, -4037_00], ['29', 2699_15, 25_50], ['30', 0, 0], ['34', 119_50, 119_50],
    ])
    expect(closings[0]!.cases).toContainEqual({ type: 'Umsatz', name: null, key: 1, rate: 19, gross: 13_00, net: 10_92, tax: 2_08 })
    expect(closings.flatMap((c) => c.problems.map((p) => `${c.number}: ${p}`))).toEqual(['30: Der Abschluss enthält keine Geschäftsvorfälle.'])
  })

  test('every receipt with its lines, table, reference and the last of its transactions', () => {
    const { receipts, receipt } = read()
    expect(receipts).toHaveLength(23)
    expect(receipt('9.2')).toMatchObject({ group: 'Tisch 12.1', gross: 25_50, tse: { transaction: 659, counter: 1369 } })
    expect(receipt('1.2').references).toEqual([{ type: 'Transaktion', name: '', register: 'KV4', closing: '11', uid: 'Beispiel 1.1' }])
    expect(receipt('10.1')).toMatchObject({ type: 'AVTransfer', payments: [{ type: 'Keine', amount: 0 }] })
    // The workbook writes the number of this receipt with a blank at the end of its lines.
    expect(receipt('1.1').lines.map((l) => l.gross)).toEqual([10_00, 3_00, 10_00, -23_00])
    expect(receipt('8.2').lines).toMatchObject([{ gross: 1078_80 }, { gross: 670_50, discount: 74_50 }])
  })

  test('what the TSE signed fits the receipts, except the slips of the paper itself', () => {
    const { files, receipts } = read()
    const signed = [...readTable(files.get('transactions_tse.csv')!(), undefined, ['BON_ID', 'TSE_TA_VORGANGSART', 'TSE_VORGANGSDATEN'])] as [string, string, string][]
    const closed = signed.filter(([, type]) => !type.startsWith('Positionen')).map(([uid, type, data]) => ({ r: receipts.find((x) => x.uid === uid)!, data: readProcessData(data, type) }))
    const differs = closed.filter(({ r, data }) => {
      const gross = [0, 0, 0, 0, 0]
      for (const t of r.taxes) gross[rateSlot(t.key)]! += t.gross
      return data && (data.type !== r.type || gross.some((g, i) => g !== data.gross[i]))
    })
    // Three rows carry a sixth rate that annex I does not know.
    expect(closed.filter((x) => !x.data).map((x) => x.r.uid)).toEqual(['Beispiel 1.2', 'Beispiel 1.6', 'Beispiel 10.2'])
    expect(differs.map((x) => x.r.uid)).toEqual([])
  })

  test('they go into the archive as a whole', async () => {
    const w = await world()
    const c = testClient(w.db, { legalForm: 'einzelunternehmen' })
    const form = new FormData()
    form.append('file', new File([zipSync(Object.fromEntries([...published()].map(([name, bytes]) => [name, bytes()]))) as Uint8Array<ArrayBuffer>], 'beispiele.zip'))
    form.append('mapping', '{}')
    expect(await (await w.fetch(`cash/${c.id}/import`, { method: 'POST', body: form })).json()).toEqual({ imported: 0, skipped: 0, receipts: 23, devices: 0 })
    expect(tillRegisters(w.db, c.id)).toMatchObject([{ name: 'KV4', from: '2025-11-01', to: '2025-11-24', closings: 16, receipts: 23 }])
    expect(tillReceipts(w.db, c.id, { from: '2025-11-19', to: '2025-11-19' }).rows.map((r) => [r.uid, r.place, r.gross])).toContainEqual(['Beispiel 9.1', 'Tisch 12', 32_00])
  })
})
