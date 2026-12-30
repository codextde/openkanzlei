import { afterAll, afterEach, beforeEach, describe, expect, mock, setSystemTime, test } from 'bun:test'
import { ossCorrections, ossCsv, ossLines, ossSplit } from '../../src/core/vat/oss.ts'
import { zmCorrection, zmCsv, zmIssue, zmLines, zmMonthly, zmPeriodCode } from '../../src/core/vat/zm.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { getFiling } from '../../src/server/modules/elster/service.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { vatSettings } from '../../src/server/modules/vat/service.ts'
import { testClient, world } from '../helpers.ts'

setSystemTime(new Date('2027-01-05T09:00:00Z'))
afterAll(() => void setSystemTime())
const w = await world()
const { db, call } = w
const line = (date: string, euro: number, account: string, contra: string, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: Math.round(euro * 100), side: 'S', account, contra, ...extra })
const german = { vatId: 'DE136695976', street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '2884081508157', taxOffice: '2884' }

describe('Zusammenfassende Meldung (§ 18a UStG)', () => {
  test('one line per customer and kind, whole euros after adding up', () => {
    const sale = (vatId: string, kind: 'L' | 'S' | 'D', euro: number) => ({ vatId, kind, base: Math.round(euro * 100) })
    // 100.60 + 100.60 = 201.20: cut once at the end, not 100 + 100
    expect(zmLines([sale('ATU12345675', 'L', 100.6), sale('AT U123 456 75', 'L', 100.6), sale('ATU12345675', 'S', 50), sale('NL123456789B13', 'L', 10), sale('NL123456789B13', 'L', -10)])).toEqual([
      { vatId: 'ATU12345675', kind: 'L', amount: 20_100 }, { vatId: 'ATU12345675', kind: 'S', amount: 5_000 },
    ])
  })
  test('file for Mein ELSTER as described by the BZSt', () => {
    expect(zmCsv([{ vatId: 'ATU12345675', kind: 'L', amount: 1_234_500 }])).toBe('#v3.0\n#ve3.2.1\nUmsatzsteuer-Identifikationsnummer (USt-IdNr.),Summe (Euro),Art der Leistung\nATU12345675,12345,L\n')
  })
  test('a correction names changed lines and lines that fell away with 0', () => {
    const [a, b, c] = [{ vatId: 'A', kind: 'L', amount: 100 }, { vatId: 'B', kind: 'L', amount: 200 }, { vatId: 'C', kind: 'S', amount: 300 }] as const
    expect(zmCorrection([a, b, c], [a, { ...b, amount: 500 }])).toEqual([{ ...b, amount: 500 }, { ...c, amount: 0 }])
  })
  test('period codes and the 50,000 euro limit of the quarter', () => {
    expect(['2026-01', '2026-12', '2026-Q3', '2026'].map(zmPeriodCode)).toEqual(['21', '32', '3', '5'])
    expect([zmMonthly([5_000_000, 0]), zmMonthly([0, 5_000_001])]).toEqual([false, true])
  })
  test('numbers that cannot be reported', () => {
    expect([zmIssue(null, 'L'), zmIssue('DE136695976', 'L'), zmIssue('ATU1', 'L'), zmIssue('XI123456782', 'S'), zmIssue('ATU12345675', 'S')]).toEqual(['missing', 'german', 'form', 'northernIreland', null])
  })

  test('from the ledger: the number comes from the customer, gaps stop the report, sums agree with the return', async () => {
    const c = testClient(db, german)
    const wien = savePartner(db, c, { kind: 'customer', name: 'Moser Wien', account: '10001', country: 'AT' })
    post(db, c.id, [line('2026-10-03', 5_000.99, '10001', '8125'), line('2026-10-20', 1_500, '10002', '8336', { vatId: 'NL123456789B13' })])
    expect(await call('vat.zm', { clientId: c.id, period: '2026-10' })).toMatchObject({ issues: 1, lines: 1, due: '2026-11-25', problems: [{ partner: 'Moser Wien', issue: 'missing' }] })
    await expect(call('vat.prepareZm', { clientId: c.id, period: '2026-10' })).rejects.toThrow('Bei einer Buchung')
    savePartner(db, c, { kind: 'customer', name: 'Moser Wien', vatId: 'ATU12345675' }, wien)
    const detail = await call('vat.zm', { clientId: c.id, period: '2026-10' })
    expect(detail.rows.map((r: { vatId: string; kind: string; amount: number }) => [r.vatId, r.kind, r.amount])).toEqual([['ATU12345675', 'L', 500_000], ['NL123456789B13', 'S', 150_000]])
    expect(detail.reconcile.map((r: { difference: number }) => r.difference)).toEqual([0, 0, 0])
    const { filingId } = await call('vat.prepareZm', { clientId: c.id, period: '2026-10' })
    expect(getFiling(db, c.id, filingId)).toMatchObject({ type: 'ZM', summary: [['Summe', '6.500 €'], ['Kunden', '2']] })
    expect((await call('elster.check', { clientId: c.id, id: filingId })).problems.filter((p: { level: string }) => p.level === 'error')).toEqual([])
    expect(await (await w.fetch(`vat/${c.id}/zm/2026-10/csv`)).text()).toContain('NL123456789B13,1500,S')
    const bulk = await (await w.fetch('vat-zm/2026-10/xml?account=1234567890')).text()
    expect(bulk).toMatch(/<zm:lkz>AT<\/zm:lkz>\s*<zm:auslUStIdNrOhneLKZ>U12345675</)
  })

  test('services may wait for the end of the quarter (§ 18a Abs. 3 UStG)', async () => {
    const c = testClient(db, german)
    saveClientSetting(db, c.id, 'vat', { ...vatSettings(c), zmServicesLast: true })
    post(db, c.id, [line('2026-07-20', 1_000, '10002', '8336', { vatId: 'NL123456789B13' }), line('2026-07-21', 2_000, '10002', '8125', { vatId: 'NL123456789B13' }), line('2026-09-20', 500, '10002', '8336', { vatId: 'NL123456789B13' })])
    const rows = async (period: string) => (await call('vat.zm', { clientId: c.id, period })).rows.map((r: { kind: string; amount: number }) => [r.kind, r.amount])
    expect(await rows('2026-07')).toEqual([['L', 200_000]])
    expect(await rows('2026-09')).toEqual([['S', 150_000]])
  })
})

describe('One-Stop-Shop (§ 18j UStG)', () => {
  test('lines and file in the format 2.0 of the BZSt', () => {
    expect(ossSplit(12_100, 21)).toEqual({ net: 10_000, tax: 2_100 })
    const lines = ossLines([{ country: 'NL', rate: 21, gross: 12_100, service: true }, { country: 'FR', rate: 5.5, gross: 21_100, service: false }, { country: 'FR', rate: 5.5, gross: -10_550, service: false }, { country: 'DE', rate: 19, gross: 11_900, service: false }])
    expect(ossCsv(lines, [{ period: '2026-Q1', country: 'AT', before: 5_000, after: 4_000 }])).toBe('#v2.0\n1,AT\n1,FR\n1,NL\n2,NL,STANDARD,21.00,100.00,21.00\n3,FR,REDUCED,5.50,100.00,5.50\n6,AT,2026,1,50.00,40.00\n')
  })
  test('corrections name the tax per country before and after', () => {
    const l = (country: string, tax: number) => ({ country, rate: 20, service: false, net: tax * 5, tax })
    expect(ossCorrections('2026-Q1', [l('AT', 100), l('FR', 50)], [l('AT', 100), l('IT', 70)])).toEqual([{ period: '2026-Q1', country: 'FR', before: 50, after: 0 }, { period: '2026-Q1', country: 'IT', before: 0, after: 70 }])
  })

  test('from the sale to the report: gaps, booking of the foreign tax, later corrections', async () => {
    const c = testClient(db, german)
    post(db, c.id, [line('2026-04-10', 120, '1200', '8320', { country: 'AT', vatRate: 20 }), line('2026-05-10', 121, '1200', '8320')])
    expect(await call('vat.oss', { clientId: c.id, period: '2026-Q2' })).toMatchObject({ state: 'ready', due: '2026-07-31', problems: [{ gross: 12_100 }] })
    await expect(call('vat.ossFiled', { clientId: c.id, period: '2026-Q2', date: '2026-07-20', reference: null })).rejects.toThrow('fehlen Land oder Steuersatz')
    const wrong = db.value<number>("SELECT id FROM entries WHERE clientId = ? AND country IS NULL AND contra = '8320'", [c.id])!
    db.run("UPDATE entries SET country = 'NL', vatRate = 21 WHERE id = ?", [wrong])
    await call('vat.ossFiled', { clientId: c.id, period: '2026-Q2', date: '2026-07-20', reference: 'DE/123' })
    // 20 + 21 euros of foreign tax leave the revenue
    expect(db.all("SELECT date, amount, side, account, contra FROM entries WHERE clientId = ? AND origin LIKE 'oss:%'", [c.id])).toEqual([{ date: '2026-06-30', amount: 4_100, side: 'S', account: '8320', contra: '1767' }])
    // The German return takes the net amounts of April in Kz 45.
    expect((await call('vat.period', { clientId: c.id, period: '2026-04' })).figures.values['45']).toBe(10_000)
    post(db, c.id, [line('2026-06-10', 60, '1200', '8320', { country: 'AT', vatRate: 20 })])
    expect(await call('vat.oss', { clientId: c.id, period: '2026-Q2' })).toMatchObject({ state: 'changed' })
    expect((await call('vat.oss', { clientId: c.id, period: '2026-Q3' })).corrections).toEqual([{ period: '2026-Q2', country: 'AT', name: 'Österreich', before: 2_000, after: 3_000 }])
  })
})

describe('checking VAT numbers (§ 18e UStG)', () => {
  const real = globalThis.fetch
  const requests: { url: string; body: Record<string, string> }[] = []
  let answer: () => Response | Promise<Response>
  beforeEach(() => {
    requests.length = 0
    globalThis.fetch = mock((url: string | URL | Request, init?: RequestInit) => (requests.push({ url: String(url), body: JSON.parse(String(init?.body)) }), Promise.resolve(answer()))) as unknown as typeof fetch
  })
  afterEach(() => void (globalThis.fetch = real))
  const c = testClient(db, german)
  savePartner(db, c, { kind: 'customer', name: 'Moser GmbH', account: '10001', vatId: 'ATU12345675', city: 'Wien', zip: '1070', street: 'Mariahilfer Straße 80' })

  test('qualified confirmation by the BZSt is kept as proof', async () => {
    answer = () => Response.json({ id: 'abc-1', anfrageZeitpunkt: '2027-01-05T10:00:00+01:00', status: 'evatr-0000', ergFirmenname: 'A', ergOrt: 'B' })
    const result = await call('vat.checkVatId', { clientId: c.id, vatId: 'ATU 12345675', service: 'evatr' })
    expect(result).toMatchObject({ result: 'valid', requestId: 'abc-1', matches: { name: 'A', city: 'B' } })
    expect(requests[0]!.body).toMatchObject({ anfragendeUstid: 'DE136695976', angefragteUstid: 'ATU12345675', firmenname: 'Moser GmbH', ort: 'Wien' })
    expect(await call('vat.vatIdChecks', { clientId: c.id })).toHaveLength(1)
    expect(() => db.run('UPDATE vatIdChecks SET result = ?', ['invalid'])).toThrow('festgeschrieben')
  })
  test('VIES: invalid is an answer, a busy member state is not', async () => {
    answer = () => Response.json({ countryCode: 'AT', vatNumber: 'U12345675', valid: false })
    expect(await call('vat.checkVatId', { clientId: c.id, vatId: 'ATU12345675', service: 'vies' })).toMatchObject({ result: 'invalid', service: 'vies' })
    answer = () => Response.json({ actionSucceed: false, errorWrappers: [{ error: 'MS_UNAVAILABLE' }] }, { status: 500 })
    await expect(call('vat.checkVatId', { clientId: c.id, vatId: 'ATU12345675', service: 'vies' })).rejects.toThrow('antwortet gerade nicht')
    expect(await call('vat.vatIdChecks', { clientId: c.id })).toHaveLength(2)
  })
  test('without a connection there is a sentence and no proof', async () => {
    answer = () => Promise.reject(new Error('offline'))
    await expect(call('vat.checkVatId', { clientId: c.id, vatId: 'ATU12345675', service: 'evatr' })).rejects.toThrow('nicht erreichbar')
    await expect(call('vat.checkVatId', { clientId: c.id, vatId: 'ATU1', service: 'evatr' })).rejects.toThrow('Aufbau')
    expect(await call('vat.vatIdChecks', { clientId: c.id })).toHaveLength(2)
  })
  test('the shared services are not flooded: 20 questions a minute', async () => {
    answer = () => Response.json({ valid: true })
    const ask = () => call('vat.checkVatId', { clientId: c.id, vatId: 'ATU12345675', service: 'vies' })
    // Four questions went out above.
    for (let n = 4; n < 20; n++) await ask()
    await expect(ask()).rejects.toThrow('höchstens 20 Abfragen')
  })
})
