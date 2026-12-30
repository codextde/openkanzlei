import { describe, expect, test } from 'bun:test'
import { groupFigures, stockFigures } from '../../src/core/industry/retail/figures.ts'
import { type FeeRule, feeTaxOn, taxOnInvoice } from '../../src/core/industry/retail/feeTax.ts'
import { convert, proposal } from '../../src/core/industry/retail/proposal.ts'
import { readSettlements } from '../../src/core/industry/retail/read.ts'
import { dateReader, moneyOf } from '../../src/core/industry/retail/values.ts'
import type { Settlement } from '../../src/core/industry/retail/types.ts'
import { sum } from '../../src/core/money.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { balances, commitBatch, getEntry, post } from '../../src/server/modules/ledger/service.ts'
import { testClient, world } from '../helpers.ts'

const file = (name: string) => Bun.file(`${import.meta.dir}/fixtures/retail-${name}`).text()
const total = (s: Settlement) => sum(s.rows.map((r) => r.amount))
const options = { rate: 19 as const, oss: true, small: false, accounts: { sale19: '8400', sale7: '8300', small: '8195', oss: '8320', export: '8120', deemed: '6760', fee: '6770', payment: '6773', shipping: '6771', ads: '6772', feeVat: '6776', shippingVat: '6777', adsVat: '6778', paymentReverse: '6779', reserve: '6755', tax: '6756', other: null } }
const brief = (s: Settlement, o: Partial<typeof options> = {}) => proposal(s, { ...options, ...o }).map((l) => [l.type, l.date, l.country, l.vatRate, l.account, l.amount])

describe('Beträge und Daten', () => {
  test('deutsche und englische Schreibweise', () => {
    expect(['1.234,56', '1,234.56', '-5,40', '−5.40', '95,00', '--', ''].map(moneyOf)).toEqual([1_234_56, 1_234_56, -5_40, -5_40, 95_00, null, null])
  })
  test('Tag und Monat aus der ganzen Spalte', () => {
    const read = (values: string[]) => values.map(dateReader(values))
    expect(read(['03/02/2026', '03/14/2026'])).toEqual(['2026-03-02', '2026-03-14'])
    expect(read(['03/02/2026', '14/02/2026'])).toEqual(['2026-02-03', '2026-02-14'])
    // Beides wäre möglich: es gilt die Lesart mit dem kürzeren Zeitraum.
    expect(read(['03/02/2026', '03/05/2026', '03/09/2026'])).toEqual(['2026-03-02', '2026-03-05', '2026-03-09'])
    expect(read(['12. Mrz 2026', 'Mar 5, 2026', '05-May-26', '2026-02-24T10:11:12+00:00', '24.02.2026 08:00:00 UTC'])).toEqual(['2026-03-12', '2026-03-05', '2026-05-05', '2026-02-24', '2026-02-24'])
  })
})

describe('Dateien der Plattformen', () => {
  test('Amazon: eine Abrechnung, deren Zeilen die Auszahlung ergeben', async () => {
    const { platform, settlements } = readSettlements(await file('amazon.txt'))
    expect(platform).toBe('amazon')
    expect(settlements).toHaveLength(1)
    const s = settlements[0]!
    expect([s.payoutId, s.from, s.to, s.date, s.currency, s.total]).toEqual(['90000000001', '2026-02-20', '2026-03-06', '2026-03-08', 'EUR', 145_30])
    expect(total(s)).toBe(s.total)
    expect(brief(s)).toEqual([
      ['sale', '2026-02-28', 'DE', 19, '8400', 111_28],
      ['fee', '2026-02-28', null, null, '6776', -16_05],
      ['sale', '2026-03-06', 'DE', null, '6760', 100_00],
      ['sale', '2026-03-06', 'FR', 20, '8320', 48_00],
      ['refund', '2026-03-06', 'DE', 19, '8400', -21_40],
      ['fee', '2026-03-06', null, null, '6776', -43_63],
      ['shipping', '2026-03-06', null, null, '6777', -5_40],
      ['ads', '2026-03-06', null, null, '6778', -12_50],
      ['reserve', '2026-03-06', null, null, '6755', -15_00],
    ])
  })
  test('eBay: Kopfzeile nach dem Vorspann, Gebühren aus eigenen Spalten, Offenes bleibt liegen', async () => {
    const { platform, settlements, skipped } = readSettlements(await file('ebay.csv'))
    expect(platform).toBe('ebay')
    expect(settlements.map((s) => [s.payoutId, s.date, s.total, total(s)])).toEqual([['7000000001', '2026-03-16', 33_10, 33_10]])
    expect(skipped).toEqual([{ reason: 'open', count: 1 }])
    expect(brief(settlements[0]!)).toEqual([
      ['sale', '2026-03-16', 'AT', 20, '8320', 24_00],
      ['sale', '2026-03-16', 'DE', 19, '8400', 59_50],
      ['refund', '2026-03-16', 'DE', 19, '8400', -11_90],
      ['fee', '2026-03-16', null, null, '6776', -8_55],
      ['shipping', '2026-03-16', null, null, '6777', -5_19],
      ['ads', '2026-03-16', null, null, '6778', -4_76],
      ['reserve', '2026-03-16', null, null, '6755', -20_00],
    ])
  })
  const ebay = (...rows: string[][]) => readSettlements(['Transaction creation date,Type,Order number,Ship to country,Net amount,Payout date,Payout ID,eBay collected tax,Gross transaction amount,Transaction currency,Exchange rate,Description', ...rows.map((r) => r.join(','))].join('\n')).settlements[0]!
  const usd = ['"May 4, 2026"', 'Order', '12-1', 'US', '72.25', '"May 6, 2026"', '71', '--', '100.00', 'USD', '0.85', '--']
  const euro = ['"May 5, 2026"', 'Order', '12-2', 'DE', '43.00', '"May 6, 2026"', '71', '--', '50.00', 'EUR', '--', '--']
  test('eBay in Dollar verkauft, in Euro ausgezahlt: 100 USD zu 0,85 sind 85 Euro Umsatz und 12,75 Euro Gebühr, egal was zuerst steht', () => {
    for (const s of [ebay(usd, euro), ebay(euro, usd)]) {
      expect([s.currency, s.total, total(s)]).toEqual(['EUR', 115_25, 115_25])
      expect(s.rows.filter((r) => r.order === '12-1').map((r) => [r.type, r.amount])).toEqual([['sale', 85_00], ['fee', -12_75]])
      expect(s.rows.find((r) => r.type === 'sale' && r.order === '12-1')!.label).toContain('USD')
    }
    // Only sales in dollars: the payout is still in euros.
    expect(ebay(usd)).toMatchObject({ currency: 'EUR', total: 72_25 })
    expect(() => ebay(euro, usd.with(10, '--'))).toThrow('Es fehlt der Wechselkurs')
  })
  test('eBay-Zeile „Gebühr“ ist Geld vom Konto des Verkäufers: 131,25 Provision bleiben 131,25 Aufwand', () => {
    const s = ebay(['"May 4, 2026"', 'Order', '12-1', 'DE', '-41.25', '"May 6, 2026"', '71', '--', '90.00', 'EUR', '--', '--'], ['"May 5, 2026"', 'Gebühr', '--', '--', '58.75', '"May 6, 2026"', '71', '--', '58.75', 'EUR', '--', '--'])
    expect(s.rows.map((r) => [r.type, r.amount])).toEqual([['sale', 90_00], ['fee', -131_25]])
    expect(s.payouts).toEqual([{ date: '2026-05-06', amount: 17_50 }, { date: '2026-05-05', amount: -58_75, kind: 'collected' }])
    expect([s.total, total(s)]).toEqual([-41_25, -41_25])
  })
  test('Steuer der USA, die eBay einzieht, ändert nichts an der Ausfuhr; in der EU schuldet eBay die Steuer', () => {
    const at = (country: string) => brief(ebay(['"May 4, 2026"', 'Order', '12-1', country, '90.00', '"May 6, 2026"', '71', '8.25', '100.00', 'EUR', '--', '--'])).find((l) => l[0] === 'sale')![4]
    expect([at('US'), at('GB'), at('FR')]).toEqual(['8120', '8120', '6760'])
  })
  test('Zwei Währungen in einer Auszahlung von Amazon oder Shopify werden nicht zusammengezählt', async () => {
    const [head, ...rows] = (await file('shopify.csv')).trimEnd().split('\n')
    expect(() => readSettlements([head, ...rows.map((r, i) => (i === 1 ? r.replace('EUR,EUR', 'EUR,USD') : r))].join('\n'))).toThrow('mischt EUR und USD')
  })
  test('PayPal rechnet um: das Geld wechselt nur das Guthaben, der Kurs kommt aus der Umrechnung', () => {
    const line = (time: string, type: string, currency: string, gross: string, fee: string, net: string, ref: string, parent = '') => [`"04.05.2026"`, `"${time}"`, '"Europe/Berlin"', `"${type}"`, '"Abgeschlossen"', `"${currency}"`, `"${gross}"`, `"${fee}"`, `"${net}"`, `"${ref}"`, `"${parent}"`].join(',')
    const { settlements } = readSettlements([
      '"Datum","Uhrzeit","Zeitzone","Typ","Status","Währung","Brutto","Gebühr","Netto","Transaktionscode","Zugehöriger Transaktionscode"',
      line('10:00', 'PayPal Express-Zahlung', 'USD', '100,00', '-3,50', '96,50', 'A1'), line('10:01', 'Allgemeine Währungsumrechnung', 'USD', '-96,50', '0,00', '-96,50', 'A2', 'A1'), line('10:01', 'Allgemeine Währungsumrechnung', 'EUR', '82,03', '0,00', '82,03', 'A3', 'A1'),
    ].join('\n'))
    expect(settlements.map((s) => [s.payoutId, s.rows.map((r) => [r.type, r.amount]), s.payouts.map((p) => [p.kind, p.amount, p.euro])])).toEqual([
      ['2026-05', [], [['exchange', -82_03, undefined]]],
      ['2026-05 USD', [['sale', 100_00], ['payment', -3_50]], [['exchange', 96_50, 82_03]]],
    ])
  })
  test('PayPal deutsch: ein Monat je Abrechnung, Satz aus der ausgewiesenen Steuer, Abbuchung als Auszahlung', async () => {
    const { platform, settlements, skipped } = readSettlements(await file('paypal-de.csv'))
    expect(platform).toBe('paypal')
    expect(settlements.map((s) => [s.payoutId, s.payouts.map((p) => [p.date, p.amount]), total(s)])).toEqual([['2026-03', [['2026-03-20', 1_000_00]], 1_156_68], ['2026-04', [], 57_86]])
    expect(skipped).toEqual([{ reason: 'open', count: 1 }])
    expect(brief(settlements[0]!)).toEqual([
      ['sale', '2026-03-31', 'DE', 7, '8300', 1_123_50],
      ['sale', '2026-03-31', 'DE', 19, '8400', 119_00],
      ['refund', '2026-03-31', 'DE', 7, '8300', -53_50],
      ['payment', '2026-03-31', null, null, '6773', -32_32],
    ])
    // Unter der Schwelle von 10.000 Euro bleibt es bei der deutschen Steuer (§ 3c Abs. 4 UStG).
    expect(brief(settlements[1]!, { oss: false })[0]).toEqual(['sale', '2026-04-30', 'AT', 19, '8400', 60_00])
  })
  test('PayPal englisch: Tausenderkomma, Monat zuerst, Ausfuhr ins Drittland', async () => {
    const { settlements } = readSettlements(await file('paypal-en.csv'))
    expect(settlements.map((s) => [s.payoutId, total(s), s.payouts[0]?.amount])).toEqual([['2026-03', 1_193_62, 1_193_62]])
    expect(brief(settlements[0]!).slice(0, 2)).toEqual([['sale', '2026-03-31', 'DE', 19, '8400', 1_190_00], ['sale', '2026-03-31', 'US', null, '8120', 35_00]])
  })
  test('Shopify: je Auszahlung eine Abrechnung, Rückbuchung mit ihrer Gebühr', async () => {
    const { platform, settlements, skipped } = readSettlements(await file('shopify.csv'))
    expect(platform).toBe('shopify')
    expect(settlements.map((s) => [s.payoutId, s.date, s.total])).toEqual([['81000000001', '2026-03-05', 94_12], ['81000000002', '2026-03-10', -58_39]])
    expect(skipped).toEqual([{ reason: 'open', count: 1 }])
    expect(brief(settlements[1]!, { rate: 7 as never })).toEqual([['sale', '2026-03-10', null, 7, '8300', 21_40], ['refund', '2026-03-10', null, 7, '8300', -64_20], ['payment', '2026-03-10', null, null, '6779', -15_59]])
  })
  test('unbekannte Datei und fehlende Spalte werden benannt', async () => {
    const paypal = await file('paypal-de.csv')
    expect(() => readSettlements('Name;Ort\nA;B\n')).toThrow('Amazon, eBay, PayPal oder Shopify')
    expect(() => readSettlements(paypal.replace('"Netto"', '"Etwas"'))).toThrow('Netto')
  })
  test('Gebühren: der Tag entscheidet, wie die Plattform sie in Rechnung stellt, und was jemand auf der Rechnung gelesen hat', () => {
    const tax = (platform: Settlement['platform'], kind: 'fee' | 'payment', day: string, own: FeeRule[] = []) => feeTaxOn(platform, kind, day, own)
    expect([tax('amazon', 'fee', '2024-07-31').tax, tax('amazon', 'fee', '2024-08-01').tax, tax('ebay', 'fee', '2018-04-30').tax, tax('ebay', 'fee', '2018-05-01').tax]).toEqual(['reverse', 'shown', 'reverse', 'shown'])
    expect([tax('shopify', 'payment', '2026-03-01').tax, tax('shopify', 'fee', '2026-03-01').tax, tax('paypal', 'payment', '2026-03-01').tax]).toEqual(['reverse', 'reverse', 'free'])
    const own: FeeRule[] = [{ platform: 'amazon', kind: 'fee', from: '2024-03-01', tax: 'reverse' }, { platform: 'amazon', kind: 'fee', from: '2026-02-01', tax: 'reverse' }]
    // An answer from before the change does not outlive it.
    expect([tax('amazon', 'fee', '2024-07-01', own), tax('amazon', 'fee', '2025-01-01', own), tax('amazon', 'fee', '2026-02-01', own)]).toMatchObject([{ tax: 'reverse', confirmed: true }, { tax: 'shown', confirmed: false }, { tax: 'reverse', confirmed: true }])
  })
  test('eine Rechnung sagt, ob Steuer ausgewiesen ist', () => {
    expect(taxOnInvoice('Amazon EU S.à r.l., Niederlassung Deutschland. Nettobetrag 13,49 EUR, USt 19 % 2,56 EUR')).toBe('shown')
    expect(taxOnInvoice('Shopify International Ltd. Total EUR 29.00. Reverse charge: customer accounts for VAT (Article 196)')).toBe('reverse')
    expect(taxOnInvoice('Rechnung über 29,00 EUR')).toBeNull()
  })
  test('Abrechnung über den Wechsel im August 2024: jede Zeile nach ihrem Tag', async () => {
    const [s] = readSettlements((await file('amazon.txt')).replaceAll('02.2026', '07.2024').replaceAll('03.2026', '08.2024')).settlements
    expect(brief(s!).filter(([type]) => type === 'fee' || type === 'ads').map(([type, date, , , account]) => [type, date, account])).toEqual([['fee', '2024-07-31', '6770'], ['fee', '2024-08-06', '6776'], ['ads', '2024-08-06', '6778']])
  })
  test('fremde Währung: jede Zeile umgerechnet, die Summe trifft die Auszahlung genau', () => {
    expect(convert([10_00, 10_00, 10_00, -1_00], 0.87)).toEqual([11_50, 11_49, 11_49, -1_15])
    expect(sum(convert([10_00, 10_00, 10_00, -1_00], 0.87))).toBe(Math.round(29_00 / 0.87))
  })
})

describe('Lager und Rohertrag', () => {
  test('Umschlag und Reichweite aus Wareneinsatz und mittlerem Bestand', () => {
    // 120.000 € Wareneinsatz im Jahr, Ø 20.000 €: sechsmal umgeschlagen, 365 / 6 = 60,8 Tage
    expect(stockFigures({ used: 120_000_00, stocks: [10_000_00, 30_000_00], days: 365, sales: 200_000_00 })).toEqual({ average: 20_000_00, turnover: 6, daysInStock: 60.8, share: 10 })
    expect(stockFigures({ used: 60_000_00, stocks: [20_000_00], days: 181, sales: 0 })).toMatchObject({ turnover: 6, daysInStock: 60.3, share: null })
    expect(stockFigures({ used: 0, stocks: [], days: 31, sales: 0 })).toEqual({ average: null, turnover: null, daysInStock: null, share: null })
  })
  test('Rohertrag: Einkauf plus Anfangsbestand minus Endbestand', () => {
    expect(groupFigures({ sales: 150_000_00, purchases: 95_000_00, opening: 20_000_00, closing: 15_000_00 })).toEqual({ used: 100_000_00, profit: 50_000_00, margin: 33.3, markup: 50, problem: null })
    expect(groupFigures({ sales: 0, purchases: 10_00, opening: null, closing: null })).toEqual({ used: 10_00, profit: -10_00, margin: null, markup: -100, problem: null })
  })
})

describe('Bestand fehlt', () => {
  test('ein Endbestand ohne Anfangsbestand ergibt keinen Wareneinsatz und keine Spanne', () => {
    expect(groupFigures({ sales: 485_00, purchases: 0, opening: null, closing: 20_000_00 })).toEqual({ used: null, profit: null, margin: null, markup: null, problem: 'opening' })
    expect(groupFigures({ sales: 485_00, purchases: 100_00, opening: 50_00, closing: 200_00 })).toMatchObject({ used: null, margin: null, problem: 'closing' })
    expect(groupFigures({ sales: 485_00, purchases: 200_00, opening: 100_00, closing: null })).toMatchObject({ used: 200_00, profit: 285_00, problem: null })
  })
})

describe('im Betrieb', async () => {
  const w = await world()
  const { db, call } = w
  const shop = async (o: Parameters<typeof testClient>[1] = {}) => {
    const c = testClient(db, { name: 'Testladen', ...o })
    await call('industry.activatePack', { clientId: c.id, pack: 'retail' })
    return { client: c, clientId: c.id, fy: fiscalYearAt(db, c.id, '2026-06-01')! }
  }
  const send = async (clientId: number, name: string, body?: string) => {
    const form = new FormData()
    form.append('file', new File([body ?? (await file(name))], name))
    const response = await w.fetch(`industry/retail/${clientId}/import`, { method: 'POST', body: form })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error)
    return result
  }
  const linesOf = (d: any) => d.lines.map(({ key, account, taxKey, country, vatRate, amount }: any) => ({ key, account, taxKey, country, vatRate, amount }))

  test('einlesen, vorschlagen, einmal buchen: das Verrechnungskonto geht auf', async () => {
    const { clientId, fy } = await shop()
    const first = await send(clientId, 'amazon.txt')
    expect([first.platform, first.added, first.known]).toEqual(['amazon', 1, 0])
    expect(await send(clientId, 'amazon.txt')).toMatchObject({ added: 0, known: 1 })
    const [s] = await call('industry.retailSettlements', { clientId, fiscalYearId: fy.id })
    expect([s.status, s.total, s.difference]).toEqual(['open', 145_30, 0])
    const d = await call('industry.retailSettlement', { clientId, id: s.id })
    await call('industry.retailBook', { clientId, id: s.id, lines: linesOf(d) })
    const b = balances(db, clientId, fy)
    expect(b.get('6750')?.balance ?? 0).toBe(0)
    expect([b.get('1360')!.balance, b.get('8400')!.balance, b.get('8320')!.balance, b.get('6760')!.balance]).toEqual([145_30, -75_53, -48_00, -100_00])
    // Seit August 2024 mit deutscher Umsatzsteuer: 77,58 € brutto sind 65,19 € und 12,39 € Vorsteuer, nichts nach § 13b.
    expect([b.get('6776')!.balance + b.get('6777')!.balance + b.get('6778')!.balance, b.get('1576')!.balance, b.get('1787')?.balance ?? 0]).toEqual([65_19, 12_39, 0])
    await expect(call('industry.retailBook', { clientId, id: s.id, lines: linesOf(d) })).rejects.toThrow('schon gebucht')
    await expect(call('industry.retailRemove', { clientId, id: s.id })).rejects.toThrow('gebucht')
    expect(await send(clientId, 'amazon.txt')).toMatchObject({ added: 0, known: 1 })
  })
  test('Gebühren: fragen, welche Rechnung kam, die Antwort merken, den Beleg erkennen', async () => {
    const { client, clientId, fy } = await shop()
    await send(clientId, 'amazon.txt')
    const [s] = await call('industry.retailSettlements', { clientId, fiscalYearId: fy.id })
    const detail = () => call('industry.retailSettlement', { clientId, id: s.id })
    expect((await detail()).fees).toMatchObject({ ask: true, invoice: null, list: [{ kind: 'fee', tax: 'shown', confirmed: false }, { kind: 'shipping', tax: 'shown' }, { kind: 'ads', tax: 'shown' }] })
    const documentId = saveDocument(db, { clientId: client.id, name: 'amazon-rechnung.pdf', mime: 'application/pdf', bytes: new Uint8Array([1, 2]), kind: 'invoice_in', title: 'Amazon Rechnung' })
    db.run("UPDATE documents SET text = 'Reverse charge, article 196', date = '2026-03-07', number = 'LU-1' WHERE id = ?", [documentId])
    expect((await detail()).fees.invoice).toMatchObject({ documentId, name: 'LU-1', tax: 'reverse' })
    await call('industry.retailFeeTax', { clientId, platform: 'amazon', from: s.start, kinds: [{ kind: 'fee', tax: 'reverse' }, { kind: 'shipping', tax: 'shown' }, { kind: 'ads', tax: 'shown' }] })
    const d = await detail()
    expect(d.fees).toMatchObject({ ask: false, list: [{ kind: 'fee', tax: 'reverse', confirmed: true, from: s.start }, { confirmed: true }, { confirmed: true }] })
    await call('industry.retailBook', { clientId, id: s.id, lines: linesOf(d) })
    const b = balances(db, clientId, fy)
    expect([b.get('6770')!.balance, b.get('1787')!.balance, b.get('1577')!.balance, b.get('1576')!.balance]).toEqual([59_68, -11_34, 11_34, 2_86])
    const found = async () => (await call('industry.checks', { clientId, fiscalYearId: fy.id })).map((c: any) => c.id)
    expect(await found()).not.toContain('feeTax')
    // Booked after § 13b, and nobody has seen such an invoice.
    const { settings } = await call('industry.retailSettings', { clientId })
    await call('industry.retailSaveSettings', { clientId, settings: { ...settings, feeRules: [] } })
    expect(await found()).toContain('feeTax')
    await expect(call('industry.retailFeeTax', { clientId, platform: 'amazon', from: s.start, kinds: [{ kind: 'fee', tax: 'free' }] })).rejects.toThrow('steuerfrei')
  })
  test('eBay: Dollarverkauf und eingezogene Gebühr stimmen bis in die Vorsteuer', async () => {
    const { clientId, fy } = await shop()
    const csv = ['Transaction creation date,Type,Order number,Ship to country,Net amount,Payout date,Payout ID,Gross transaction amount,Transaction currency,Exchange rate', '"May 4, 2026",Order,12-1,US,72.25,"May 6, 2026",71,100.00,USD,0.85', '"May 5, 2026",Charge,--,--,58.75,"May 6, 2026",71,58.75,EUR,--'].join('\n')
    await send(clientId, 'usd.csv', csv)
    const [s] = await call('industry.retailSettlements', { clientId, fiscalYearId: fy.id })
    const d = await call('industry.retailSettlement', { clientId, id: s.id })
    expect([d.currency, d.payouts.map((p: any) => [p.name, p.amount])]).toEqual(['EUR', [['Auszahlung', 131_00], ['Einzug vom Bankkonto', -58_75]]])
    await call('industry.retailBook', { clientId, id: s.id, lines: linesOf(d) })
    const b = balances(db, clientId, fy)
    // 12,75 € gross are 10,71 € and 2,04 € input tax. The money taken from the bank waits on the transit account.
    expect(['8120', '6776', '1576', '1360', '6751'].map((nr) => b.get(nr)?.balance ?? 0)).toEqual([-85_00, 10_71, 2_04, 72_25, 0])
  })
  test('Zeilen lassen sich aufteilen und umbuchen, aber nicht im Betrag ändern', async () => {
    const { clientId, fy } = await shop()
    await send(clientId, 'shopify.csv')
    const s = (await call('industry.retailSettlements', { clientId, fiscalYearId: fy.id })).find((r: any) => r.payoutId === '81000000001')
    const lines = linesOf(await call('industry.retailSettlement', { clientId, id: s.id }))
    const sale = lines.find((l: any) => l.amount === 107_00)
    await expect(call('industry.retailBook', { clientId, id: s.id, lines: lines.map((l: any) => (l === sale ? { ...l, amount: 100_00 } : l)) })).rejects.toThrow('107,00')
    await call('industry.retailBook', { clientId, id: s.id, lines: lines.flatMap((l: any) => (l === sale ? [{ ...l, amount: 50_00, account: '8300', vatRate: 7 }, { ...l, amount: 57_00 }] : [l])) })
    const b = balances(db, clientId, fy)
    expect([b.get('8300')!.balance, b.get('6753')?.balance ?? 0]).toEqual([-46_73, 0])
  })
  test('Satz und Konto müssen zusammenpassen, Sonstiges braucht ein Konto', async () => {
    const { clientId, fy } = await shop()
    await send(clientId, 'shopify.csv', (await file('shopify.csv')).replace(',refund,', ',adjustment,'))
    const s = (await call('industry.retailSettlements', { clientId, fiscalYearId: fy.id })).find((r: any) => r.payoutId === '81000000001')
    const lines = linesOf(await call('industry.retailSettlement', { clientId, id: s.id }))
    await expect(call('industry.retailBook', { clientId, id: s.id, lines })).rejects.toThrow('Sonstiges')
    const all = lines.map((l: any) => ({ ...l, account: l.account ?? '8400' }))
    await expect(call('industry.retailBook', { clientId, id: s.id, lines: all.map((l: any) => (l.vatRate === 19 ? { ...l, account: '8300' } : l)) })).rejects.toThrow('rechnet mit 7 %')
    await call('industry.retailBook', { clientId, id: s.id, lines: all })
  })
  test('fremde Währung: Kurs ist Pflicht, das Verrechnungskonto geht trotz Rundung auf', async () => {
    const { clientId, fy } = await shop()
    await send(clientId, 'amazon.txt', (await file('amazon.txt')).replaceAll('\tEUR\t', '\tGBP\t'))
    const [s] = await call('industry.retailSettlements', { clientId, fiscalYearId: fy.id })
    const lines = linesOf(await call('industry.retailSettlement', { clientId, id: s.id }))
    await expect(call('industry.retailBook', { clientId, id: s.id, lines })).rejects.toThrow('GBP')
    const { entryIds } = await call('industry.retailBook', { clientId, id: s.id, lines, fxRate: 0.87 })
    const b = balances(db, clientId, fy)
    expect([b.get('6750')?.balance ?? 0, b.get('1360')!.balance]).toEqual([0, 167_01])
    expect(getEntry(db, clientId, entryIds[0])).toMatchObject({ currency: 'GBP', fxAmount: 111_28, fxRate: 0.87 })
  })
  test('Kleinunternehmer: Verkäufe ohne Steuer auf dem eigenen Konto', async () => {
    const { clientId, fy } = await shop({ vatMethod: 'none', legalForm: 'einzelunternehmen' })
    await send(clientId, 'shopify.csv')
    const s = (await call('industry.retailSettlements', { clientId, fiscalYearId: fy.id })).find((r: any) => r.payoutId === '81000000001')
    await call('industry.retailBook', { clientId, id: s.id, lines: linesOf(await call('industry.retailSettlement', { clientId, id: s.id })) })
    const b = balances(db, clientId, fy)
    expect(b.get('8195')!.balance).toBe(-96_30)
    // § 13b Abs. 5 und § 15 UStG: er schuldet die Steuer auf die Gebühr, zieht sie aber nicht ab.
    expect(b.get('1787')!.balance).toBeLessThan(0)
    expect(b.get('1577')?.balance ?? 0).toBe(0)
  })
  test('Prüfungen: offene Abrechnung, dann Verkäufe über 10.000 Euro ins EU-Ausland mit deutscher Steuer', async () => {
    const { clientId, fy } = await shop()
    const { settings } = await call('industry.retailSettings', { clientId })
    await call('industry.retailSaveSettings', { clientId, settings: { ...settings, oss: false } })
    await send(clientId, 'paypal-de.csv')
    const found = async () => (await call('industry.checks', { clientId, fiscalYearId: fy.id })).filter((c: any) => c.pack === 'retail').map((c: any) => c.id)
    expect(await found()).toEqual(['open'])
    // 12.000,00 € mit 19 %: 10.084,03 € netto
    await send(clientId, 'mehr.csv', (await file('paypal-de.csv')).replace('"60,00","-2,14","57,86"', '"12.000,00","-2,14","11.997,86"').replace('T000000000007', 'T000000000009'))
    expect(await found()).toEqual(['open', 'eu'])
  })
  test('zurücknehmen löscht Offenes und storniert Festgeschriebenes', async () => {
    const { clientId, fy } = await shop()
    await send(clientId, 'ebay.csv')
    const [s] = await call('industry.retailSettlements', { clientId, fiscalYearId: fy.id })
    const lines = linesOf(await call('industry.retailSettlement', { clientId, id: s.id }))
    const { entryIds } = await call('industry.retailBook', { clientId, id: s.id, lines })
    commitBatch(db, clientId, getEntry(db, clientId, entryIds[0]).batchId)
    await call('industry.retailUndo', { clientId, id: s.id })
    expect([...balances(db, clientId, fy).values()].every((x) => x.balance === 0)).toBe(true)
    expect((await call('industry.retailSettlements', { clientId, fiscalYearId: fy.id }))[0].status).toBe('open')
    await call('industry.retailBook', { clientId, id: s.id, lines })
    expect(balances(db, clientId, fy).get('1360')!.balance).toBe(33_10)
  })
  test('PayPal: dieselbe Zahlung kommt auch aus einer zweiten Datei nur einmal', async () => {
    const { clientId, fy } = await shop()
    await send(clientId, 'paypal-de.csv')
    const more = (await file('paypal-de.csv')).replace(/\r\n$/, '') + '\r\n"30.03.2026","10:00:00","Europe/Berlin","Testkunde","PayPal Express-Zahlung","Abgeschlossen","EUR","21,40","-0,88","20,52","a@shop.example","b@shop.example","T000000000008","1,40","","","DE","","Haben"\r\n'
    expect(await send(clientId, 'zweite.csv', more)).toMatchObject({ added: 1 })
    const list = await call('industry.retailSettlements', { clientId, fiscalYearId: fy.id })
    expect(list.map((s: any) => [s.payoutId, s.amount]).sort()).toEqual([['2026-03', 1_156_68], ['2026-03/2', 20_52], ['2026-04', 57_86]])
  })
  test('ein anderer Mandant kommt nicht heran', async () => {
    const a = await shop()
    const b = await shop()
    await send(a.clientId, 'shopify.csv')
    const [s] = await call('industry.retailSettlements', { clientId: a.clientId, fiscalYearId: a.fy.id })
    for (const [name, extra] of [['retailSettlement', {}], ['retailBook', { lines: [] }], ['retailUndo', {}], ['retailRemove', {}]] as const) await expect(call(`industry.${name}`, { clientId: b.clientId, id: s.id, ...extra })).rejects.toThrow('gibt es nicht')
  })
  test('Rohertrag: fehlt der Anfangsbestand einer Gruppe, gibt es auch keine Summe', async () => {
    const { clientId, fy } = await shop()
    post(db, clientId, [{ date: '2026-01-20', amount: 577_15, side: 'S', account: '1200', contra: '8400', text: 'Verkauf' }])
    await call('industry.retailSaveStock', { clientId, month: '2026-01', values: [{ group: 'g19', value: 20_000_00 }] })
    const look = () => call('industry.retailFigures', { clientId, fiscalYearId: fy.id, to: '2026-01-31' })
    expect(await look()).toMatchObject({ total: { sales: 485_00, used: null, profit: null, margin: null }, openingMonth: '2025-12' })
    await call('industry.retailSaveStock', { clientId, month: '2025-12', values: [{ group: 'g19', value: 20_300_00 }] })
    expect((await look()).total).toMatchObject({ used: 300_00, profit: 185_00, margin: 38.1 })
  })
  test('Rohertrag je Warengruppe mit eingetragenen Beständen', async () => {
    const { clientId, fy } = await shop()
    post(db, clientId, [
      { date: '2026-01-20', amount: 1_190_00, side: 'S', account: '1200', contra: '8400', text: 'Verkauf' },
      { date: '2026-01-21', amount: 714_00, side: 'H', account: '1200', contra: '3400', text: 'Ware' },
    ])
    await call('industry.retailSaveStock', { clientId, month: '2025-12', values: [{ group: 'g19', value: 100_00 }] })
    await call('industry.retailSaveStock', { clientId, month: '2026-01', values: [{ group: 'g19', value: 200_00 }] })
    const r = await call('industry.retailFigures', { clientId, fiscalYearId: fy.id, to: '2026-01-31' })
    const g = r.groups.find((x: any) => x.id === 'g19')
    expect([g.sales, g.purchases, g.used, g.profit, g.margin, g.average]).toEqual([1_000_00, 600_00, 500_00, 500_00, 50, 150_00])
  })
})
