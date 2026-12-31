import { afterAll, describe, expect, setSystemTime, test } from 'bun:test'
import { emptyLine, suggestTaxCase } from '../../src/core/einvoice/sales.ts'
import { inSpan, ossRateProblem, ossWaiver, thresholdLaw } from '../../src/core/vat/oss.ts'
import { getClient } from '../../src/server/access.ts'
import { addFiscalYear, fiscalYearAt } from '../../src/server/modules/clients/index.ts'
import { runDue } from '../../src/server/modules/invoicing/subscriptions.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { settings as settingShapes } from '../../src/server/modules/system/shapes/settings.ts'
import { ossYear } from '../../src/server/modules/vat/oss.ts'
import { blankDoc, withCase, withCustomer } from '../../src/web/pages/invoicing/shared.tsx'
import { testClient, world } from '../helpers.ts'

setSystemTime(new Date('2027-02-10T09:00:00Z'))
afterAll(() => void setSystemTime())
const w = await world()
const { db, call } = w
const trader = (o: Parameters<typeof testClient>[1] = {}) => {
  const c = testClient(db, { vatId: 'DE136695976', ...o })
  addFiscalYear(db, c.id, '2027-01-01')
  db.run("UPDATE clients SET street = 'Weg 1', zip = '74523', city = 'Hall' WHERE id = ?", [c.id])
  return c
}
/** Kleinunternehmer (§ 19 UStG). */
const kleinunternehmer = { vatMethod: 'none', vatPeriod: 'none', legalForm: 'einzelunternehmen', profitMethod: 'euer' } as const
const register = (clientId: number, from = '2027-01-01', until: string | null = null) => call('vat.saveOss', { clientId, scheme: 'eu', registration: registration(from, until) })
const small = async (clientId: number, year: number) => call('vat.ossSmall', { clientId, year })
const registration = (from: string, until: string | null = null) => ({ number: '', from, until, intermediary: null })
/** The first return for the BZSt: 1,000 euros to Austria in the last quarter of 2026. */
const fileReturn = async (clientId: number) => {
  post(db, clientId, [{ date: '2026-10-08', amount: 1_200_00, side: 'S', account: '1200', contra: '8320', country: 'AT', vatRate: 20 }])
  await call('vat.ossFiled', { clientId, period: '2026-Q4', scheme: 'eu', date: '2027-01-20', reference: null })
}

describe('Schwelle von 10.000 Euro, bis 2026 § 3c Abs. 4, ab 2027 § 3f UStG', () => {
  test('die Anmeldung zum One-Stop-Shop ist erst ab dem 1. Januar 2027 ein Verzicht (§ 3f Satz 4)', () => {
    expect(ossWaiver(null)).toBeNull()
    expect(ossWaiver({ from: '2023-07-01', until: null })).toEqual({ from: '2027-01-01', until: null })
    expect(ossWaiver({ from: '2027-04-01', until: '2028-12-31' })).toEqual({ from: '2027-04-01', until: '2028-12-31' })
    expect(ossWaiver({ from: '2023-07-01', until: '2026-12-31' })).toBeNull()
    expect(['2026-12-31', '2027-01-01', '2028-12-31', '2029-01-01'].map((day) => inSpan({ from: '2027-01-01', until: '2028-12-31' }, day))).toEqual([false, true, true, false])
    expect([thresholdLaw('2026-12-31'), thresholdLaw('2027-01-01')]).toEqual(['§ 3c Abs. 4 UStG', '§ 3f UStG'])
  })

  test('eine abgegebene Meldung belegt die Anmeldung, ein Eintrag geht vor', async () => {
    const c = trader()
    expect(await small(c.id, 2027)).toMatchObject({ net: 0, before: 0, threshold: 10_000_00, waiver: null })
    await fileReturn(c.id)
    expect(await small(c.id, 2027)).toMatchObject({ before: 1_000_00, waiver: { from: '2027-01-01', until: null } })
    // In 2026 the threshold still counted for whoever was registered.
    expect((await small(c.id, 2026)).waiver).toBeNull()
    await call('vat.saveOss', { clientId: c.id, scheme: 'eu', registration: registration('2026-10-01', '2027-03-31') })
    expect((await small(c.id, 2027)).waiver).toEqual({ from: '2027-01-01', until: '2027-03-31' })
    expect((await small(c.id, 2028)).waiver).toBeNull()
  })

  test('wer angemeldet ist, meldet auch ein Quartal ohne Umsatz (§ 18j Abs. 4)', async () => {
    const c = trader()
    const quarter = (period: string) => call('vat.oss', { clientId: c.id, period, scheme: 'eu' })
    expect((await quarter('2026-Q4')).state).toBe('none')
    await call('vat.saveOss', { clientId: c.id, scheme: 'eu', registration: registration('2026-10-01') })
    expect([(await quarter('2026-Q3')).state, (await quarter('2026-Q4')).state]).toEqual(['none', 'ready'])
  })

  test('auch wenn die Anmeldung nur aus einer abgegebenen Meldung bekannt ist', async () => {
    const c = trader()
    await fileReturn(c.id)
    setSystemTime(new Date('2027-08-10T09:00:00Z'))
    try {
      expect(ossYear(db, getClient(db, c.id), 'eu', 2027).map((q) => [q.period, q.state])).toEqual([['2027-Q1', 'ready'], ['2027-Q2', 'ready'], ['2027-Q3', 'open']])
    } finally {
      setSystemTime(new Date('2027-02-10T09:00:00Z'))
    }
  })
  test('die Anmeldung beginnt nicht erst nach einer abgegebenen Meldung', async () => {
    const c = trader()
    await fileReturn(c.id)
    // Returns were filed for the last quarter of 2026: the page suggests its first day, not the running quarter.
    expect((await call('vat.ossSettings', { clientId: c.id })).filedSince).toEqual({ eu: '2026-10-01', import: null, nonEu: null })
    await expect(register(c.id, '2027-07-01')).rejects.toThrow('Für 4. Quartal 2026 ist schon eine Meldung abgegeben')
    expect((await small(c.id, 2027)).waiver).toEqual({ from: '2027-01-01', until: null })
    // The first sale may fall into the quarter, and who left and came back enters the end first.
    await register(c.id, '2026-11-15', '2027-03-31')
    await register(c.id, '2027-07-01')
    expect((await small(c.id, 2027)).waiver).toEqual({ from: '2027-07-01', until: null })
  })

  test('Kleinunternehmer: ab 2027 kein Import-One-Stop-Shop mehr (§ 18k Abs. 1 Satz 4 UStG)', async () => {
    const { id: clientId } = trader(kleinunternehmer)
    const save = (until: string | null) => call('vat.saveOss', { clientId, scheme: 'import', registration: { ...registration('2026-01-01', until), number: 'IM2760000001' } })
    await expect(save(null)).rejects.toThrow('§ 18k Abs. 1 Satz 4 UStG')
    await expect(save('2027-01-31')).rejects.toThrow('31.12.2026')
    expect(await save('2026-12-31')).toBe(true)
    expect(await call('vat.saveOss', { clientId: trader().id, scheme: 'import', registration: { ...registration('2027-01-01'), number: 'IM2760000001' } })).toBe(true)
  })
  test('die Import-Regelung verlangt weiter eine Nummer', async () => {
    await expect(call('vat.saveOss', { clientId: trader().id, scheme: 'import', registration: registration('2026-10-01') })).rejects.toThrow('Nummer')
  })
})

describe('Rechnungen', () => {
  const consumer = { smallBusiness: false, country: 'AT', vatId: null }
  test('Ware an Verbraucher in der EU: Zielland, sobald der Verzicht gilt', () => {
    expect(suggestTaxCase({ ...consumer, service: false })).toBe('domestic')
    expect(suggestTaxCase({ ...consumer, service: false, waived: true })).toBe('oss')
    // Most services to consumers stay taxed here (§ 3a Abs. 1 UStG).
    expect(suggestTaxCase({ ...consumer, service: true, waived: true })).toBe('domestic')
    expect(suggestTaxCase({ ...consumer, vatId: 'ATU12345678', service: false, waived: true })).toBe('eu')
  })
  test('Kleinunternehmer: § 19 Abs. 1 UStG befreit nur Umsätze in Deutschland, nach dem Verzicht liegt der Ort im Zielland', () => {
    const goods = { ...consumer, smallBusiness: true, service: false }
    expect(suggestTaxCase(goods)).toBe('small')
    expect(suggestTaxCase({ ...goods, waived: true })).toBe('oss')
    expect([{ service: true }, { country: 'DE' }, { country: 'CH' }, { vatId: 'ATU12345678' }].map((o) => suggestTaxCase({ ...goods, waived: true, ...o }))).toEqual(['small', 'small', 'small', 'small'])
  })
  test('mit dem Steuerfall kommt der Satz des Landes: Italien 22 %, Österreich 20 %', async () => {
    const { id: clientId } = trader()
    await register(clientId)
    for (const country of ['IT', 'AT', 'DE']) await call('invoicing.saveCustomer', { clientId, customer: { name: `Kunde ${country}`, country } })
    const [settings, customers] = [await call('invoicing.settings', { clientId }), await call('invoicing.customers', { clientId })]
    const chosen = (country: string, doc = { ...blankDoc('invoice', settings, '2027-02-10'), lines: [emptyLine()] }) => withCustomer(doc, customers.find((c: any) => c.country === country), settings, [])
    const brief = (d: ReturnType<typeof chosen>) => [d.taxCase, d.lines[0]!.rate]
    expect(['IT', 'AT', 'DE'].map((c) => brief(chosen(c)))).toEqual([['oss', 22], ['oss', 20], ['domestic', 19]])
    // Another customer brings another rate; back in Germany it is the German one.
    expect([brief(chosen('IT', chosen('AT'))), brief(chosen('DE', chosen('IT')))]).toEqual([['oss', 22], ['domestic', 19]])
    // A rate chosen on purpose stays as long as the country has it.
    expect(withCase(withCase(chosen('DE'), 'oss', [20, 10, 13]), 'ioss', [20, 10, 13]).lines[0]!.rate).toBe(20)
  })
  test('ein Satz, den es im Land nicht gibt, hält die Rechnung an', async () => {
    const { id: clientId } = trader()
    await register(clientId)
    const { id: partnerId } = await call('invoicing.saveCustomer', { clientId, customer: { name: 'Anna Rossi', street: 'Via 1', zip: '00100', city: 'Roma', country: 'IT' } })
    const invoice = async (rate: number) => (await call('invoicing.save', { clientId, kind: 'invoice', doc: { date: '2027-02-10', partnerId, deliveryDate: '2027-02-10', dueDate: '2027-02-24', taxCase: 'oss', format: 'pdf', lines: [{ name: 'Lampe', quantity: 1, unit: 'H87', unitPrice: 100_00, rate }] } })).id
    const wrong = await invoice(19)
    expect((await call('invoicing.issues', { clientId, id: wrong })).filter((i: any) => i.path === 'lines.0.rate')).toEqual([{ path: 'lines.0.rate', level: 'error', message: 'Position 1: Den Steuersatz 19 % gibt es in Italien nicht. Der normale Satz ist 22 %, ermäßigt 5 % oder 10 %.' }])
    await expect(call('invoicing.finalize', { clientId, id: wrong })).rejects.toThrow('gibt es in Italien nicht')
    await call('invoicing.finalize', { clientId, id: await invoice(22) })
    expect((await call('vat.oss', { clientId, period: '2027-Q1', scheme: 'eu' })).lines).toMatchObject([{ country: 'IT', rate: 22, net: 100_00, tax: 22_00 }])
  })
  test('Sätze einzelner Gebiete und Verkäufe vor der letzten Prüfung der Sätze sind nur ein Hinweis', () => {
    expect(ossRateProblem('AT', 20, '2027-01-04')).toBeNull()
    expect(ossRateProblem('AT', 19, '2027-01-04')).toMatchObject({ level: 'warning', message: expect.stringContaining('Jungholz') })
    expect([ossRateProblem('IT', 19, '2027-01-04')!.level, ossRateProblem('IT', 19, '2026-03-01')!.level]).toEqual(['error', 'warning'])
  })
  test('wiederkehrende Rechnung mit deutscher Steuer an einen Verbraucher in Österreich bleibt ein Entwurf', async () => {
    const { id: clientId } = trader()
    await register(clientId, '2023-01-01')
    const { id: partnerId } = await call('invoicing.saveCustomer', { clientId, customer: { name: 'Eva Berger', street: 'Ring 1', zip: '1010', city: 'Wien', country: 'AT' } })
    const subscribe = (name: string) => call('invoicing.saveSubscription', { clientId, subscription: { name, months: 1, nextDate: '2027-02-01', period: 'current', mode: 'final', active: true, template: { date: '2026-06-01', partnerId, dueDate: '2026-06-15', taxCase: 'domestic', format: 'pdf', lines: [{ name: 'Software-Abo {Zeitraum}', quantity: 1, unit: 'H87', unitPrice: 100_00, rate: 19 }] } } })
    const state = () => db.all('SELECT d.status, d.tax, s.lastError FROM salesDocs d JOIN subscriptions s ON s.id = d.subscriptionId WHERE d.clientId = ? ORDER BY d.id', [clientId])
    await subscribe('Abo')
    await runDue(db)
    expect(state()).toEqual([{ status: 'draft', tax: 19_00, lastError: expect.stringMatching(/^01\.02\.2027: .*§ 3f UStG.*bleibt deshalb ein Entwurf/) }])
    // Services taxed here: said once with the customer, the next invoice is finished again.
    const customer = (await call('invoicing.customers', { clientId }))[0]
    await call('invoicing.saveCustomer', { clientId, id: partnerId, customer: { name: customer.name, street: customer.street, zip: customer.zip, city: customer.city, country: 'AT', taxCase: 'domestic' } })
    await subscribe('Beratung')
    await runDue(db)
    expect(state()[1]).toEqual({ status: 'final', tax: 19_00, lastError: null })
  })
  test('Kleinunternehmer mit Anmeldung: Hinweis auf die Steuer des Landes, Import-Verfahren gesperrt', async () => {
    const { id: clientId } = trader(kleinunternehmer)
    await call('invoicing.saveSettings', { clientId, settings: { smallBusiness: true } })
    await register(clientId)
    const { id: partnerId } = await call('invoicing.saveCustomer', { clientId, customer: { name: 'Eva Berger', street: 'Ring 1', zip: '1010', city: 'Wien', country: 'AT' } })
    const issues = async (taxCase: string, deliveryDate: string, rate: number) => {
      const { id } = await call('invoicing.save', { clientId, kind: 'invoice', doc: { date: '2027-02-05', partnerId, deliveryDate, dueDate: '2027-02-19', taxCase, paymentMeans: 'online', lines: [{ name: 'Lampe', quantity: 1, unit: 'H87', unitPrice: 100_00, rate }] } })
      return (await call('invoicing.issues', { clientId, id })).filter((i: any) => i.path === 'taxCase').map((i: any) => [i.level, /§ (3f|18k|19a)[^)]*UStG/.exec(i.message)?.[0]])
    }
    expect(await issues('small', '2027-02-04', 0)).toEqual([['warning', '§ 3f UStG']])
    expect(await issues('small', '2026-12-30', 0)).toEqual([])
    expect(await issues('ioss', '2027-02-04', 20)).toEqual([['error', '§ 18k Abs. 1 Satz 4 UStG']])
    expect(await issues('ioss', '2026-12-30', 20)).toEqual([])
  })
  test('eine Rechnung mit deutscher Steuer warnt nach dem Tag der Lieferung', async () => {
    const { id: clientId } = trader()
    const { id: partnerId } = await call('invoicing.saveCustomer', { clientId, customer: { name: 'Eva Berger', street: 'Ring 1', zip: '1010', city: 'Wien', country: 'AT' } })
    const warned = async (deliveryDate: string, taxCase = 'domestic') => {
      const { id } = await call('invoicing.save', { clientId, kind: 'invoice', doc: { date: '2027-01-05', partnerId, deliveryDate, dueDate: '2027-01-19', taxCase, lines: [{ name: 'Lampe', quantity: 1, unit: 'H87', unitPrice: 100_00, rate: taxCase === 'oss' ? 20 : 19 }] } })
      return (await call('invoicing.issues', { clientId, id })).some((i: { path: string; message: string }) => i.path === 'taxCase' && i.message.includes('§ 3f UStG'))
    }
    expect(await warned('2027-01-04')).toBe(false)
    await call('vat.saveOss', { clientId, scheme: 'eu', registration: registration('2026-10-01') })
    expect([await warned('2027-01-04'), await warned('2026-12-30'), await warned('2027-01-04', 'oss')]).toEqual([true, false, false])
  })
})

describe('Abrechnungen der Marktplätze', () => {
  const head = 'Transaction creation date,Type,Order number,Ship to country,Net amount,Payout date,Payout ID,Gross transaction amount,Transaction currency'
  const row = (day: string, type: string, order: string, amount: string) => `"${day}",${type},${order},AT,${amount},"Jan 12, 2027",90,${amount},EUR`
  // Sold in December with German tax and sent back in January; another one sold in January.
  const settlement = [head, row('Dec 30, 2026', 'Order', '20-1', '119.00'), row('Jan 4, 2027', 'Order', '20-2', '120.00'), row('Jan 8, 2027', 'Refund', '20-1', '-119.00')]
  const shop = async (o: { oss: boolean | null; registered: boolean; small?: boolean; until?: string }, rows = settlement) => {
    const { id: clientId } = trader({ name: 'Testladen', ...(o.small ? kleinunternehmer : {}) })
    await call('industry.activatePack', { clientId, pack: 'retail' })
    const { settings } = await call('industry.retailSettings', { clientId })
    await call('industry.retailSaveSettings', { clientId, settings: { ...settings, oss: o.oss } })
    if (o.registered) await call('vat.saveOss', { clientId, scheme: 'eu', registration: registration('2025-01-01', o.until) })
    const form = new FormData()
    form.append('file', new File([rows.join('\n')], 'ebay.csv'))
    expect((await w.fetch(`industry/retail/${clientId}/import`, { method: 'POST', body: form })).ok).toBe(true)
    const fy = fiscalYearAt(db, clientId, '2027-01-12')!
    const [s] = await call('industry.retailSettlements', { clientId, fiscalYearId: fy.id })
    const checks = async () => (await call('industry.checks', { clientId, fiscalYearId: fy.id })).filter((c: any) => c.pack === 'retail').map((c: any) => c.id)
    const read = () => call('industry.retailSettlement', { clientId, id: s.id })
    const book = (d: any) => call('industry.retailBook', { clientId, id: s.id, lines: d.lines.map(({ key, account, taxKey, country, vatRate, amount }: any) => ({ key, account, taxKey, country, vatRate, amount })) })
    return { clientId, detail: await read(), read, book, checks }
  }
  const brief = (d: any) => d.lines.map((l: any) => [l.type, l.date, l.vatRate, l.account, l.amount])

  test('mit Anmeldung ab dem 1. Januar 2027 mit der Steuer des Ziellandes, eine Rückgabe wie ihr Verkauf', async () => {
    const { detail } = await shop({ oss: false, registered: true })
    expect(brief(detail)).toEqual([['sale', '2026-12-31', 19, '8400', 119_00], ['sale', '2027-01-12', 20, '8320', 120_00], ['refund', '2027-01-12', 19, '8400', -119_00]])
  })
  test('ohne Anmeldung bleibt es unter der Schwelle bei der deutschen Steuer (§ 3f Satz 1)', async () => {
    const { detail } = await shop({ oss: false, registered: false })
    expect(brief(detail)).toEqual([['sale', '2026-12-31', 19, '8400', 119_00], ['sale', '2027-01-12', 19, '8400', 120_00], ['refund', '2027-01-12', 19, '8400', -119_00]])
  })
  test('gefragt wird nur, was die Anmeldung nicht schon entscheidet', async () => {
    const january = [head, settlement[2]!]
    expect((await shop({ oss: null, registered: true }, january)).detail.askEu).toBe(false)
    expect((await shop({ oss: null, registered: true })).detail.askEu).toBe(true)
    expect((await shop({ oss: null, registered: false }, january)).detail.askEu).toBe(true)
  })
  test('Prüfung: im Vorjahr über 10.000 Euro, dann gilt ab dem ersten Verkauf das Zielland', async () => {
    // 11,900.01 euros with 19 % are 10,000.01 euros net, 11,900.00 are 10,000.00
    const year = (gross: string) => [head, row('Dec 30, 2026', 'Order', '20-1', gross), row('Jan 4, 2027', 'Order', '20-2', '120.00')]
    expect(await (await shop({ oss: false, registered: false }, year('11900.00'))).checks()).toEqual(['open'])
    expect(await (await shop({ oss: false, registered: false }, year('11900.01'))).checks()).toEqual(['open', 'eu'])
    expect(await (await shop({ oss: false, registered: true }, year('11900.00'))).checks()).toEqual(['open'])
  })
  const january = [head, settlement[2]!]
  test('eine Einstellung aus 0.4 („Deutsche Steuer“) fragt für 2027 einmal nach der Anmeldung', async () => {
    const s = await shop({ oss: false, registered: false }, january)
    // As version 0.4 left it: no answer, no registration.
    expect(settingShapes['clients.settings'].safeParse({ vat: { pay: 'transfer', until: {}, zm: 'quarter', zmServicesLast: false, share: {}, idCheck: 'firm' } }).success).toBe(true)
    expect(s.detail).toMatchObject({ askEu: false, askOss: true })
    await expect(s.book(s.detail)).rejects.toThrow('zum One-Stop-Shop angemeldet ist')
    await register(s.clientId, '2025-01-01')
    const yes = await s.read()
    expect([yes.askOss, brief(yes)]).toEqual([false, [['sale', '2027-01-12', 20, '8320', 120_00]]])
    await s.book(yes)
    expect((await call('vat.oss', { clientId: s.clientId, period: '2027-Q1', scheme: 'eu' })).lines).toMatchObject([{ country: 'AT', rate: 20, net: 100_00, tax: 20_00 }])
  })
  test('die Antwort „nicht angemeldet“ bleibt, bis eine Anmeldung eingetragen wird', async () => {
    const s = await shop({ oss: false, registered: false }, january)
    await call('vat.noOss', { clientId: s.clientId })
    const no = await s.read()
    expect([no.askOss, brief(no)]).toEqual([false, [['sale', '2027-01-12', 19, '8400', 120_00]]])
    await s.book(no)
    const stored = db.value<string>('SELECT settings FROM clients WHERE id = ?', [s.clientId])!
    expect(JSON.parse(stored).vat.noOss).toBe(true)
    expect(settingShapes['clients.settings'].safeParse(JSON.parse(stored)).error?.issues).toBeUndefined()
    await register(s.clientId)
    expect(JSON.parse(db.value<string>('SELECT settings FROM clients WHERE id = ?', [s.clientId])!).vat.noOss).toBeUndefined()
    await expect(call('vat.noOss', { clientId: s.clientId })).rejects.toThrow('angemeldet')
  })
  test('nicht gefragt wird für Verkäufe bis 2026 und wenn ohnehin das Zielland gilt', async () => {
    expect((await shop({ oss: false, registered: false }, [head, settlement[1]!])).detail.askOss).toBe(false)
    expect((await shop({ oss: true, registered: false }, january)).detail.askOss).toBe(false)
    expect((await shop({ oss: null, registered: false }, january)).detail).toMatchObject({ askEu: true, askOss: false })
  })
  test('Kleinunternehmer mit Anmeldung: gefragt statt gebucht, 120 Euro nach Österreich enthalten 20 Euro Steuer', async () => {
    const s = await shop({ oss: false, registered: true, small: true }, january)
    expect(brief(s.detail)).toEqual([['sale', '2027-01-12', 20, null, 120_00]])
    expect(s.detail.lines[0].check).toBe('small')
    await expect(s.book(s.detail)).rejects.toThrow('Bitte ein Konto')
    await s.book({ lines: s.detail.lines.map((l: any) => ({ ...l, account: '8320' })) })
    expect((await call('vat.oss', { clientId: s.clientId, period: '2027-Q1', scheme: 'eu' })).lines).toMatchObject([{ country: 'AT', rate: 20, net: 100_00, tax: 20_00 }])
    // Not registered: below the threshold the place is Germany, and § 19 UStG exempts it.
    const other = await shop({ oss: false, registered: false, small: true }, january)
    expect([other.detail.askOss, brief(other.detail)]).toEqual([true, [['sale', '2027-01-12', null, '8195', 120_00]]])
  })
  test('eine Rückgabe, deren Verkauf nicht im Programm steht, ist zum Prüfen gekennzeichnet', async () => {
    const back = [head, settlement[2]!, row('Jan 8, 2027', 'Refund', '20-2', '-20.00'), row('Jan 8, 2027', 'Refund', '19-1', '-119.00')]
    const checked = (d: any) => d.lines.map((l: any) => [l.type, l.vatRate, l.amount, l.check])
    expect(checked((await shop({ oss: false, registered: true }, back)).detail)).toEqual([['sale', 20, 120_00, undefined], ['refund', 20, -20_00, undefined], ['refund', 20, -119_00, 'refund']])
    // The tax of the other country applies in any case, or the registration has nothing to do with it.
    expect(checked((await shop({ oss: true, registered: true }, back)).detail)).toEqual([['sale', 20, 120_00, undefined], ['refund', 20, -139_00, undefined]])
    expect(checked((await shop({ oss: false, registered: false }, back)).detail)).toEqual([['sale', 19, 120_00, undefined], ['refund', 19, -139_00, undefined]])
  })
})
