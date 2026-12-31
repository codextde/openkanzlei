import { afterAll, describe, expect, setSystemTime, test } from 'bun:test'
import { expand } from '../../src/core/ledger/expand.ts'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { keyOut } from '../../src/core/exchange/taxKeyBridge.ts'
import { ossCorrections, ossCsv, ossLines } from '../../src/core/vat/oss.ts'
import { getClient } from '../../src/server/access.ts'
import { getChart } from '../../src/server/modules/ledger/chart.ts'
import { post, reverseEntry, savePartner } from '../../src/server/modules/ledger/service.ts'
import { vatFindings } from '../../src/server/modules/closing/vatCheck.ts'
import { fiscalYears } from '../../src/server/modules/clients/index.ts'
import { ossDue } from '../../src/server/modules/vat/oss.ts'
import { noteAllDeadlines, noteDeadlines } from '../../src/server/modules/vat/overview.ts'
import { testClient, world } from '../helpers.ts'

setSystemTime(new Date('2026-09-05T09:00:00Z'))
afterAll(() => void setSystemTime())
const w = await world()
const { db, call } = w
const line = (date: string, euro: number, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: Math.round(euro * 100), side: 'S', account: '1200', contra: '8320', taxKey: '51', ...extra })
const german = { vatId: 'DE136695976', street: 'Hauptstr. 1', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '2884081508157', taxOffice: '2884' }
const number = { number: 'IM2760000001', from: '2026-07-01', until: null, intermediary: null }
const registered = (scheme: 'import' | 'nonEu' = 'import') => {
  const c = testClient(db, german)
  return { c, ready: call('vat.saveOss', { clientId: c.id, scheme, registration: number }).then(() => getClient(db, c.id)) }
}
const oss = (clientId: number, period: string, scheme = 'import') => call('vat.oss', { clientId, period, scheme })
const csv = async (clientId: number, period: string, scheme = 'import') => (await w.fetch(`vat/${clientId}/oss/${period}/csv?scheme=${scheme}`)).text()

describe('file for the BZSt', () => {
  /** Example of the BZSt for the import scheme, layout 3.0. */
  const official = `#v3.0
#ve3.3.0
1,AT
1,BE
1,BG
2,AT,STANDARD,20.00,200.00,40.00
2,AT,REDUCED,10.00,300.00,30.00
2,BE,STANDARD,21.00,200.00,42.00
2,BE,REDUCED,6.00,200.00,12.00
2,BG,STANDARD,20.00,200.00,40.00
3,AT,2021,7,100.00,23.00
3,AT,2021,8,100.00,22.00
3,BE,2021,7,100.00,21.00
3,BG,2021,7,100.00,20.00
`
  test('import scheme: the example of the BZSt', () => {
    const sale = (country: string, rate: number, gross: number) => ({ country, rate, gross, service: false })
    const lines = ossLines([sale('BG', 20, 24_000), sale('BE', 6, 21_200), sale('AT', 10, 33_000), sale('AT', 20, 24_000), sale('BE', 21, 24_200)], 'import')
    const fix = (country: string, period: string, after: number) => ({ country, period, before: 10_000, after })
    expect(ossCsv(lines, [fix('AT', '2021-07', 2_300), fix('BE', '2021-07', 2_100), fix('BG', '2021-07', 2_000), fix('AT', '2021-08', 2_200)], 'import')).toBe(official)
  })
  test('Germany belongs into the import and the non-EU scheme, not into the EU scheme', () => {
    const sales = [{ country: 'DE', rate: 19, gross: 11_900, service: false }]
    expect(ossLines(sales, 'import')).toEqual([{ country: 'DE', rate: 19, service: false, net: 10_000, tax: 1_900 }])
    expect(ossLines(sales, 'eu')).toEqual([])
  })
  test('non-EU scheme: the same layout with the quarter', () => {
    expect(ossCsv(ossLines([{ country: 'SK', rate: 23, gross: 12_300, service: true }], 'nonEu'), [{ country: 'SK', period: '2021-Q3', before: 1_500, after: 1_000 }], 'nonEu')).toBe('#v3.0\n#ve3.3.0\n1,SK\n2,SK,STANDARD,23.00,100.00,23.00\n3,SK,2021,3,15.00,10.00\n')
  })
  test('a country that fell away is corrected to zero', () => {
    expect(ossCorrections('2026-07', [{ country: 'AT', rate: 20, service: false, net: 5_000, tax: 1_000 }], [])).toEqual([{ period: '2026-07', country: 'AT', before: 1_000, after: 0 }])
  })
})

describe('import scheme (§ 18k UStG)', () => {
  test('due on the last day of the following month, weekend or not', () => {
    // § 18k Abs. 4 Satz 1 and 3: within a month after the calendar month
    expect(['2026-07', '2026-12', '2027-01', '2026-Q3'].map(ossDue)).toEqual(['2026-08-31', '2027-01-31', '2027-02-28', '2026-10-31'])
  })

  test('month by month: rates per country, goods to Germany, the return without them', async () => {
    const { c, ready } = registered()
    await ready
    post(db, c.id, [line('2026-07-03', 60, { country: 'AT', vatRate: 20 }), line('2026-07-20', 119, { country: 'DE', vatRate: 19 }), line('2026-07-22', 121, { country: 'NL', vatRate: 21 }), line('2026-08-02', 24.6, { country: 'PL', vatRate: 23 })])
    const july = await oss(c.id, '2026-07')
    expect(july).toMatchObject({ state: 'ready', due: '2026-08-31', net: 25_000, tax: 5_000, problems: [] })
    expect(july.lines.map((l: { country: string; net: number; tax: number }) => [l.country, l.net, l.tax])).toEqual([['AT', 5_000, 1_000], ['DE', 10_000, 1_900], ['NL', 10_000, 2_100]])
    expect(await csv(c.id, '2026-07')).toBe('#v3.0\n#ve3.3.0\n1,AT\n1,DE\n1,NL\n2,AT,STANDARD,20.00,50.00,10.00\n2,DE,STANDARD,19.00,100.00,19.00\n2,NL,STANDARD,21.00,100.00,21.00\n')
    // Not in the EU scheme, and goods to Germany are no part of the German return (§ 18k Abs. 4 Satz 4 UStG).
    expect(await oss(c.id, '2026-Q3', 'eu')).toMatchObject({ state: 'none', lines: [] })
    expect((await call('vat.period', { clientId: c.id, period: '2026-07' })).figures.values).toMatchObject({ '45': 15_000 })
    const behind = await call('vat.entries', { clientId: c.id, period: '2026-07', kz: '45' })
    expect(behind.map((e: { amount: number }) => e.amount)).toEqual([5_000, 10_000])

    await call('vat.ossFiled', { clientId: c.id, period: '2026-07', scheme: 'import', date: '2026-08-20', reference: 'DE/IM/1' })
    expect(db.all("SELECT date, amount, side, account, contra FROM entries WHERE clientId = ? AND origin LIKE 'oss:%'", [c.id])).toEqual([{ date: '2026-07-31', amount: 5_000, side: 'S', account: '8320', contra: '1767' }])
    expect((await oss(c.id, '2026-07')).state).toBe('filed')
    await expect(call('vat.ossFiled', { clientId: c.id, period: '2026-07', scheme: 'import', date: '2026-08-20', reference: null })).rejects.toThrow('schon abgegeben')
  })

  test('a registered client reports every month, also without sales', async () => {
    const { c, ready } = registered()
    const client = await ready
    const year = await call('vat.ossYear', { clientId: c.id, year: 2026, scheme: 'import' })
    expect(year.map((p: { period: string; state: string }) => [p.period, p.state]).slice(5)).toEqual([['2026-06', 'none'], ['2026-07', 'ready'], ['2026-08', 'ready'], ['2026-09', 'open']])
    expect(await csv(c.id, '2026-07')).toContain('Nullmeldung')
    noteDeadlines(db, client)
    const deadlines = () => db.all("SELECT title, due, done IS NOT NULL AS done FROM (SELECT title, due, doneAt AS done FROM deadlines WHERE clientId = ? AND ref LIKE 'oss:%') ORDER BY due", [c.id])
    expect(deadlines()).toEqual([{ title: 'One-Stop-Shop, Import August 2026', due: '2026-09-30', done: 0 }, { title: 'One-Stop-Shop, Import September 2026', due: '2026-10-31', done: 0 }])
    await call('vat.ossFiled', { clientId: c.id, period: '2026-08', scheme: 'import', date: '2026-09-04', reference: null })
    expect(deadlines()[0]).toMatchObject({ done: 1 })
    expect((await call('vat.firmMonth', { month: '2026-07' })).filter((r: { clientId: number; kind: string }) => r.clientId === c.id && r.kind === 'oss')).toMatchObject([{ period: '2026-07', title: 'One-Stop-Shop, Import Juli 2026', due: '2026-08-31', state: 'ready' }])
  })

  test('returned goods correct the month they were reported for (§ 18k UStG, UStAE 18k.1 Abs. 2 Satz 7)', async () => {
    const { c, ready } = registered()
    await ready
    const [austria] = post(db, c.id, [line('2026-07-03', 60, { country: 'AT', vatRate: 20 }), line('2026-07-04', 120, { country: 'FR', vatRate: 20 }), line('2026-08-03', 36, { country: 'AT', vatRate: 20 })])
    await call('vat.ossFiled', { clientId: c.id, period: '2026-07', scheme: 'import', date: '2026-08-10', reference: null })
    // Half of the French order comes back in August, the Austrian one is cancelled.
    post(db, c.id, [line('2026-08-15', 60, { side: 'H', country: 'FR', vatRate: 20, serviceDate: '2026-07-04' })])
    reverseEntry(db, c.id, austria!, { date: '2026-08-16' })
    expect((await oss(c.id, '2026-07')).state).toBe('changed')
    const august = await oss(c.id, '2026-08')
    expect(august.lines).toMatchObject([{ country: 'AT', net: 3_000, tax: 600 }])
    expect(august.corrections).toEqual([{ period: '2026-07', country: 'AT', name: 'Österreich', before: 1_000, after: 0 }, { period: '2026-07', country: 'FR', name: 'Frankreich', before: 2_000, after: 1_000 }])
    expect(august.tax).toBe(600 - 1_000 - 1_000)
    expect(await csv(c.id, '2026-08')).toBe('#v3.0\n#ve3.3.0\n1,AT\n1,FR\n2,AT,STANDARD,20.00,30.00,6.00\n3,AT,2026,7,10.00,0.00\n3,FR,2026,7,20.00,10.00\n')
    await call('vat.ossFiled', { clientId: c.id, period: '2026-08', scheme: 'import', date: '2026-09-02', reference: null })
    // What the tax account owes is what was reported: 30 for July, 6 for August, 20 back.
    expect(db.value("SELECT SUM(credit - debit) FROM postings WHERE clientId = ? AND account = '1767'", [c.id])).toBe(1_600)
    expect(await oss(c.id, '2026-09')).toMatchObject({ corrections: [], state: 'open' })
    expect((await oss(c.id, '2026-07')).state).toBe('filed')
    expect(vatFindings(db, getClient(db, c.id), fiscalYears(db, c.id).at(-1)!)).toEqual([])
  })

  test('until 2026 small businesses may take part (UStAE 18k.1 Abs. 1 Satz 2); the sales are no turnover under § 19 UStG', async () => {
    const c = testClient(db, { ...german, vatMethod: 'none', vatPeriod: 'none' })
    await call('vat.saveOss', { clientId: c.id, scheme: 'import', registration: number })
    post(db, c.id, [line('2026-07-03', 60, { country: 'AT', vatRate: 20 }), line('2026-07-04', 500, { contra: '8195', taxKey: null })])
    expect(await oss(c.id, '2026-07')).toMatchObject({ net: 5_000, tax: 1_000 })
    await call('vat.ossFiled', { clientId: c.id, period: '2026-07', scheme: 'import', date: '2026-08-10', reference: null })
    expect((await call('vat.year', { clientId: c.id, year: 2026 })).small).toMatchObject({ now: 50_000 })
    expect((await call('vat.firmMonth', { month: '2026-07' })).filter((r: { clientId: number }) => r.clientId === c.id)).toMatchObject([{ kind: 'oss', state: 'filed' }])
    noteAllDeadlines(db)
    expect(db.value("SELECT COUNT(*) FROM deadlines WHERE clientId = ? AND ref LIKE 'oss:%'", [c.id])).toBe(2)
  })

  test('three years after the return was due it is too late', async () => {
    const { c, ready } = registered()
    await ready
    db.insert('fiscalYears', { clientId: c.id, name: '2023', start: '2023-01-01', end: '2023-12-31', status: 'open' })
    const filed = { clientId: c.id, kind: 'oss', figures: '{"lines":[],"corrections":[]}', options: '{}', payable: 0, corrected: 0, status: 'filed', createdAt: '2023-08-20T09:00:00Z' }
    for (const period of ['2023-07', '2023-08']) db.insert('vatReturns', { ...filed, period })
    post(db, c.id, [line('2023-07-03', 60, { country: 'AT', vatRate: 20 }), line('2023-08-03', 60, { country: 'AT', vatRate: 20 })])
    // 2023-07 was due on 31 August 2023; August 2026 is reported from 1 September 2026 on.
    expect((await oss(c.id, '2026-08')).corrections.map((x: { period: string }) => x.period)).toEqual(['2023-08'])
  })

  test('two schemes on one account stay apart; the books agree with the return', async () => {
    const { c, ready } = registered()
    await ready
    post(db, c.id, [line('2026-07-03', 60, { country: 'AT', vatRate: 20 }), line('2026-07-04', 120, { country: 'AT', vatRate: 20, taxKey: null })])
    await call('vat.ossBook', { clientId: c.id, period: '2026-07', scheme: 'import' })
    const check = async () => (await call('vat.annual', { clientId: c.id, year: 2026 })).accounts.filter((a: { account: string }) => a.account === '8320').map((a: { code: string; balance: number; base: number }) => [a.code, a.balance, a.base])
    expect(await check()).toEqual([['IOSS', 5_000, 5_000], ['OSS', 12_000, 10_000]])
    await call('vat.ossBook', { clientId: c.id, period: '2026-Q3', scheme: 'eu' })
    expect(await check()).toEqual([['IOSS', 5_000, 5_000], ['OSS', 10_000, 10_000]])
    expect((await call('vat.ossBook', { clientId: c.id, period: '2026-07', scheme: 'import' })).entries).toBe(0)
  })

  test('the key works on the account of the EU scheme and gets lost loudly on the way to other programs', () => {
    const c = testClient(db, german)
    const chart = getChart(db, c)
    const view = { chart: 'skr03' as const, std: chart.std, account: (nr: string) => chart.get(nr) }
    const lines = (taxKey: string) => expand(line('2026-07-03', 60, { taxKey, country: 'AT', vatRate: 20 }), { ...view, vatMethod: 'soll' })
    expect(lines('51').find((l) => l.account === '8320')).toMatchObject({ vatCode: 'IOSS', vatBase: 6_000, credit: 6_000 })
    expect(() => lines('3')).toThrow('automatisch')
    expect(keyOut(line('2026-07-03', 60), view)).toMatchObject({ key: '', lost: '51', contra: '8320' })
  })
})

describe('non-EU scheme (§ 18i UStG)', () => {
  test('services per quarter beside the EU scheme, no line in the German return', async () => {
    const { c, ready } = registered('nonEu')
    await ready
    post(db, c.id, [line('2026-07-03', 119, { country: 'DE', vatRate: 19, taxKey: '52' }), line('2026-07-05', 120, { country: 'FR', vatRate: 20, taxKey: null })])
    expect(await oss(c.id, '2026-Q3', 'nonEu')).toMatchObject({ due: '2026-10-31', lines: [{ country: 'DE', net: 10_000, tax: 1_900, service: true }], state: 'open' })
    expect(await oss(c.id, '2026-Q3', 'eu')).toMatchObject({ lines: [{ country: 'FR', net: 10_000 }] })
    expect((await call('vat.period', { clientId: c.id, period: '2026-07' })).figures.values['45']).toBe(10_000)
    setSystemTime(new Date('2026-10-05T09:00:00Z'))
    db.run('UPDATE sessions SET expiresAt = ?', ['2099-01-01T00:00:00Z'])
    await call('vat.ossFiled', { clientId: c.id, period: '2026-Q3', scheme: 'nonEu', date: '2026-10-04', reference: null })
    expect((await oss(c.id, '2026-Q3', 'nonEu')).state).toBe('filed')
    expect((await oss(c.id, '2026-Q3', 'eu')).state).toBe('ready')
    expect(await csv(c.id, '2026-Q3', 'nonEu')).toContain('2,DE,STANDARD,19.00,100.00,19.00')
    setSystemTime(new Date('2026-09-05T09:00:00Z'))
  })
})

describe('invoices to private customers abroad', () => {
  const settle = async (taxCase: 'oss' | 'ioss', price: number, country = 'AT') => {
    const c = testClient(db, german)
    const partnerId = savePartner(db, c, { kind: 'customer', name: 'Eva Moser', street: 'Ring 1', zip: '1010', city: 'Wien', country })
    const item = { type: 'item', articleId: null, articleNumber: null, name: 'Handyhülle', details: null, quantity: 1, unit: 'H87', unitPrice: price, discountPercent: null, rate: 20, costCenter: null, rootLineId: null }
    const doc = await call('invoicing.save', { clientId: c.id, doc: { kind: 'invoice', date: '2026-07-10', deliveryDate: '2026-07-10', partnerId, taxCase, lines: [item] } })
    const issues = (await call('invoicing.issues', { clientId: c.id, id: doc.id })).filter((i: { path: string }) => i.path === 'taxCase')
    if (!issues.some((i: { level: string }) => i.level === 'error')) await call('invoicing.finalize', { clientId: c.id, id: doc.id })
    return { c, id: doc.id as number, issues }
  }
  const booked = (clientId: number, account: string) => db.value<number>('SELECT COALESCE(SUM(debit - credit), 0) FROM postings WHERE clientId = ? AND account = ?', [clientId, account])

  test('EU scheme: the tax of the invoice is reported as it stands there, and booked once', async () => {
    // 100 net plus 20 % Austrian tax are 120; the report used to take the 100 for the price with tax in it.
    const { c } = await settle('oss', 10_000)
    expect([booked(c.id, '8320'), booked(c.id, '1767')]).toEqual([-10_000, -2_000])
    expect(await oss(c.id, '2026-Q3', 'eu')).toMatchObject({ net: 10_000, tax: 2_000, lines: [{ country: 'AT', net: 10_000, tax: 2_000 }] })
    expect((await call('vat.ossBook', { clientId: c.id, period: '2026-Q3', scheme: 'eu' })).entries).toBe(0)
    expect((await call('vat.period', { clientId: c.id, period: '2026-07' })).figures.values['45']).toBe(10_000)
    expect(vatFindings(db, getClient(db, c.id), fiscalYears(db, c.id).at(-1)!)).toEqual([])
  })
  test('an invoice booked before with the tax beside it is reported in full; a return nobody filed yet holds the net amount', async () => {
    const c = testClient(db, german)
    post(db, c.id, [
      { date: '2026-07-10', amount: 10_000, side: 'S', account: '10000', contra: '8320', country: 'AT', vatRate: 20, doc1: 'RE-1', origin: 'invoice:900001' },
      { date: '2026-07-10', amount: 2_000, side: 'S', account: '10000', contra: '1767', country: 'AT', vatRate: 20, doc1: 'RE-1', origin: 'invoice:900001' },
    ])
    expect(await oss(c.id, '2026-Q3', 'eu')).toMatchObject({ net: 10_000, tax: 2_000 })
    expect((await call('vat.ossBook', { clientId: c.id, period: '2026-Q3', scheme: 'eu' })).entries).toBe(0)
    expect((await call('vat.period', { clientId: c.id, period: '2026-07' })).figures.values['45']).toBe(10_000)
  })
  test('import scheme: month of the invoice, 150 euros a consignment, cancelled in a later month', async () => {
    const { c, id } = await settle('ioss', 15_000)
    expect([booked(c.id, '8320'), booked(c.id, '1767')]).toEqual([-15_000, -3_000])
    expect(await oss(c.id, '2026-07')).toMatchObject({ state: 'ready', net: 15_000, tax: 3_000 })
    await call('vat.ossFiled', { clientId: c.id, period: '2026-07', scheme: 'import', date: '2026-08-10', reference: null })
    await call('invoicing.cancel', { clientId: c.id, id, date: '2026-08-12', reason: 'Zurückgeschickt' })
    expect([booked(c.id, '8320'), booked(c.id, '1767')]).toEqual([0, 0])
    expect(await oss(c.id, '2026-08')).toMatchObject({ lines: [], corrections: [{ period: '2026-07', country: 'AT', before: 3_000, after: 0 }] })
    expect((await call('vat.ossBook', { clientId: c.id, period: '2026-08', scheme: 'import' })).entries).toBe(0)
    // § 18k Abs. 1 UStG: at most 150 euros a consignment, without the tax; one invoice may cover several.
    expect((await settle('ioss', 15_001)).issues).toMatchObject([{ level: 'warning', message: expect.stringContaining('150 €') }])
    expect((await settle('ioss', 1_000, 'CH')).issues).toMatchObject([{ level: 'error' }])
  })
  test('import scheme: a credit note corrects the month of the invoice', async () => {
    const { c, id } = await settle('ioss', 10_000)
    await call('vat.ossFiled', { clientId: c.id, period: '2026-07', scheme: 'import', date: '2026-08-10', reference: null })
    const credit = await call('invoicing.createFrom', { clientId: c.id, ids: [id], kind: 'credit' })
    const { doc } = await call('invoicing.get', { clientId: c.id, id: credit.id })
    await call('invoicing.save', { clientId: c.id, id: credit.id, doc: { ...doc, date: '2026-08-14', deliveryDate: null, lines: doc.lines.map((l: object) => ({ ...l, unitPrice: 4_000 })) } })
    await call('invoicing.finalize', { clientId: c.id, id: credit.id })
    expect([booked(c.id, '8320'), booked(c.id, '1767')]).toEqual([-6_000, -1_200])
    expect(await oss(c.id, '2026-08')).toMatchObject({ lines: [], corrections: [{ period: '2026-07', country: 'AT', before: 2_000, after: 1_200 }] })
    expect((await call('vat.ossBook', { clientId: c.id, period: '2026-08', scheme: 'import' })).entries).toBe(0)
  })
})
