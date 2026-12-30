import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { saveShareholder } from '../../src/server/modules/closing/shareholders.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { gewstForYear, kstForYear } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
type Booking = [account: string, amount: number, side: 'S' | 'H']
const book = (c: Client, year: number, ...bookings: Booking[]) => post(w.db, c.id, bookings.map(([account, amount, side]) => ({ date: `${year}-05-01`, amount: amount * 100, side, account, contra: '1200', taxKey: '40' })))
const open = async (c: Client, kind: string, year = 2026): Promise<number> => (await w.call('taxes.open', { clientId: c.id, year, kind })).id
const read = async (c: Client, kind: string, year = 2026) => w.call('taxes.return', { clientId: c.id, id: await open(c, kind, year) })
const save = async (c: Client, kind: string, values: Record<string, unknown>, year = 2026) => w.call('taxes.save', { clientId: c.id, id: await open(c, kind, year), changes: Object.entries(values).map(([path, value]) => ({ path, value })) })
const gmbh = (name: string, more: Parameters<typeof testClient>[1] = {}) => testClient(w.db, { name, city: 'Ulm', tradeTaxRate: 400, ...more })
/** A subsidiary that has made `profit` and passes `transferred` on. */
async function daughter(parent: Client, profit: number, transferred = profit, more: Parameters<typeof testClient>[1] = {}) {
  const c = gmbh('Tochter GmbH', more)
  book(c, 2026, ['8400', Math.max(0, profit) || 1, 'H'], ...(profit < 0 ? [['4900', 1 - profit, 'S'] as Booking] : []), transferred > 0 ? ['2494', transferred, 'S'] : ['2790', -transferred, 'H'])
  await save(c, 'kst', { 'control/1/controlled': true, 'control/1/since': '2024-01-01', 'control/1/parent': parent.id })
  return c
}

describe('Organschaft zwischen zwei GmbHs, §§ 14 bis 17 KStG, § 2 Abs. 2 Satz 2 GewStG', () => {
  test('Gewinn: die Mutter versteuert alles, die Tochter nichts', async () => {
    const parent = gmbh('Mutter GmbH')
    book(parent, 2026, ['8400', 100_000, 'H'], ['2794', 300_000, 'H'])
    const child = await daughter(parent, 300_000)
    expect(kstForYear(w.db, child.id, 2026)).toMatchObject({ taxableIncome: 0, corporateTax: 0, attributed: 300_000_00, lossForward: 0 })
    expect(gewstForYear(w.db, child.id, 2026)).toMatchObject({ tax: 0, attributed: 300_000_00 })
    // 400.000, 15 % und 5,5 %; Messbetrag 14.000, Hebesatz 400
    expect(kstForYear(w.db, parent.id, 2026)).toMatchObject({ taxableIncome: 400_000_00, corporateTax: 60_000_00, soli: 3_300_00 })
    expect(gewstForYear(w.db, parent.id, 2026)).toMatchObject({ base: 14_000_00, tax: 56_000_00 })
    const { suggestions, outcome } = await read(parent, 'kst')
    expect(suggestions[`member/buch-org-${child.id}/income`]).toMatchObject({ value: 300_000_00, source: 'Körperschaftsteuer Tochter GmbH' })
    expect(outcome.warnings).toEqual([])
    // The profit is gone by contract, not missing.
    expect((await read(child, 'kst')).hints.map((h: { text: string }) => h.text).join(' ')).not.toContain('noch kein Ergebnis')
    expect((await read(gmbh('Leer GmbH'), 'kst')).hints.map((h: { text: string }) => h.text).join(' ')).toContain('noch kein Ergebnis')
  })
  test('Verlust: die Mutter gleicht ihn aus und verrechnet ihn', async () => {
    const parent = gmbh('Mutter GmbH')
    book(parent, 2026, ['8400', 100_000, 'H'], ['2490', 50_000, 'S'])
    const child = await daughter(parent, -50_000)
    expect(kstForYear(w.db, child.id, 2026)).toMatchObject({ taxableIncome: 0, attributed: -50_000_00, lossForward: 0 })
    expect(kstForYear(w.db, parent.id, 2026)!.taxableIncome).toBe(50_000_00)
    expect(gewstForYear(w.db, parent.id, 2026)!.taxableIncome).toBe(50_000_00)
  })
  test('Ausgleichszahlung von 17.000: 20.000 versteuert die Tochter, § 16 KStG', async () => {
    const parent = gmbh('Mutter GmbH')
    book(parent, 2026, ['8400', 100_000, 'H'], ['2794', 283_000, 'H'])
    const child = await daughter(parent, 300_000, 283_000)
    book(child, 2026, ['4900', 17_000, 'S'])
    await save(child, 'kst', { 'control/1/compensation': 17_000_00 })
    expect(kstForYear(w.db, child.id, 2026)).toMatchObject({ taxableIncome: 20_000_00, corporateTax: 3_000_00, attributed: 280_000_00 })
    expect(kstForYear(w.db, parent.id, 2026)!.taxableIncome).toBe(380_000_00)
    // § 16 KStG has no counterpart in trade tax
    expect(gewstForYear(w.db, parent.id, 2026)!.taxableIncome).toBe(400_000_00)
  })
  test('Dividenden der Tochter sind erst bei der Mutter zu 95 % frei, § 15 Satz 1 Nr. 2 KStG, § 7a GewStG', async () => {
    const parent = gmbh('Mutter GmbH')
    book(parent, 2026, ['2794', 300_000, 'H'])
    const child = await daughter(parent, 300_000)
    await save(child, 'kst', { 'shares/1/dividend': 40_000_00 })
    expect(kstForYear(w.db, child.id, 2026)!.attributed).toBe(300_000_00)
    expect(kstForYear(w.db, parent.id, 2026)!.taxableIncome).toBe(262_000_00)
    expect(gewstForYear(w.db, parent.id, 2026)!.taxableIncome).toBe(262_000_00)
  })
  test('Zerlegung auf die Orte beider Gesellschaften nach Löhnen, §§ 28, 29 GewStG', async () => {
    const parent = gmbh('Mutter GmbH')
    book(parent, 2026, ['8400', 140_000, 'H'], ['4120', 40_000, 'S'], ['2794', 180_000, 'H'])
    await daughter(parent, 300_000, 180_000, { city: 'Biberach', tradeTaxRate: 300 }).then((c) => book(c, 2026, ['4120', 120_000, 'S']))
    // 280.000, Messbetrag 9.800: ein Viertel Ulm mit 400 %, drei Viertel Biberach mit 300 %
    expect(gewstForYear(w.db, parent.id, 2026)).toMatchObject({ base: 9_800_00, tax: 31_850_00 })
  })
  test('Zinsen zwischen Mutter und Tochter werden nicht hinzugerechnet, R 7.1 Abs. 5 GewStR', async () => {
    const parent = gmbh('Mutter GmbH')
    const child = await daughter(parent, 5_000_000, 3_000_000)
    book(child, 2026, ['2109', 2_000_000, 'S'])
    expect(gewstForYear(w.db, child.id, 2026)!.attributed).toBe(3_000_000_00)
  })
  test('Der Verlustvortrag der Tochter ruht, der Vertrag gilt im nächsten Jahr weiter', async () => {
    const parent = gmbh('Mutter GmbH')
    const child = await daughter(parent, 80_000)
    await save(child, 'kst', { 'loss/1/forward': 30_000_00 })
    addFiscalYear(w.db, child.id, '2027-01-01')
    book(child, 2027, ['8400', 10_000, 'H'], ['2494', 10_000, 'S'])
    expect(kstForYear(w.db, child.id, 2027)).toMatchObject({ attributed: 10_000_00, taxableIncome: 0, lossForward: 30_000_00 })
  })
  test('Gebuchte Abführung ohne Tochter und verschiedene Beträge fallen auf', async () => {
    const parent = gmbh('Mutter GmbH')
    book(parent, 2026, ['2794', 90_000, 'H'])
    expect((await read(parent, 'kst')).outcome.warnings).toEqual([expect.stringContaining('keine Tochter')])
    await daughter(parent, 100_000)
    expect((await read(parent, 'kst')).outcome.warnings).toEqual([expect.stringContaining('90.000,00 €')])
  })
})

describe('Organträger ist ein Einzelunternehmer oder eine Personengesellschaft', () => {
  test('Einkommensteuer mit dem Einkommen der Tochter, Gewerbesteuer ohne doppelte Zählung', async () => {
    const shop = gmbh('Laden e. K.', { legalForm: 'einzelunternehmen' })
    book(shop, 2026, ['8400', 60_000, 'H'], ['2794', 100_000, 'H'])
    await daughter(shop, 100_000)
    const owner = testClient(w.db, { name: 'Eva', legalForm: 'privat' })
    const id = await open(owner, 'est')
    const { item } = await w.call('taxes.addEntry', { clientId: owner.id, id, key: 'business:A' })
    await save(owner, 'est', { [`business:A/${item}/client`]: shop.id })
    expect((await read(owner, 'est')).suggestions[`business:A/${item}/profit`]).toEqual({ value: 160_000_00, source: 'Jahresabschluss 2026 mit Einkommen von Tochter GmbH (Organschaft)' })
    // 60.000 + 100.000 - 24.500
    expect(gewstForYear(w.db, shop.id, 2026)!.taxableIncome).toBe(135_500_00)
  })
  test('KG: das Einkommen der Tochter ist Teil der Feststellung', async () => {
    const kg = gmbh('Holding KG', { legalForm: 'kg' })
    saveShareholder(w.db, kg, { name: 'Eva', firstName: null, role: 'unlimited', person: 'natural', manager: false, numerator: 1, denominator: 1, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null })
    book(kg, 2026, ['4900', 20_000, 'S'], ['2794', 100_000, 'H'])
    const child = await daughter(kg, 100_000)
    await save(child, 'kst', { 'refused/1/fines': 5_000_00 })
    expect((await read(kg, 'fest')).suggestions['result/1/profit'].value).toBe(85_000_00)
    expect(gewstForYear(w.db, kg.id, 2026)).toMatchObject({ tradeIncome: 85_000_00, taxableIncome: 60_500_00 })
  })
})

describe('Zinsschranke, § 4h EStG, § 8a KStG', () => {
  test('nicht abziehbare Zinsen, Vortrag und Abzug in einem späteren Jahr', async () => {
    const c = gmbh('Bau GmbH')
    for (const year of [2027, 2028]) addFiscalYear(w.db, c.id, `${year}-01-01`)
    book(c, 2026, ['8400', 10_000_000, 'H'], ['2100', 5_000_000, 'S'])
    book(c, 2027, ['8400', 20_000_000, 'H'], ['2100', 1_000_000, 'S'])
    book(c, 2028, ['8400', 8_000_000, 'H'], ['2100', 5_000_000, 'S'])
    // EBITDA 10 Mio., 30 % davon abziehbar
    const first = await read(c, 'kst')
    expect(first.outcome.interest).toMatchObject({ net: 5_000_000_00, ebitda: 3_000_000_00, adjustment: 2_000_000_00, forward: 2_000_000_00, ebitdaForward: [] })
    expect(kstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(7_000_000_00)
    // Zinsen, die den Gewinn nicht mindern, werden nicht hinzugerechnet: 7 Mio. + (3 Mio. - 200.000) / 4
    expect(gewstForYear(w.db, c.id, 2026)!.taxableIncome).toBe(7_700_000_00)
    // Alte und neue Zinsen von 3 Mio. passen in 30 % von 20 Mio.
    expect((await read(c, 'kst', 2027)).outcome.interest).toMatchObject({ adjustment: -2_000_000_00, forward: 0, ebitdaForward: [{ year: 2027, amount: 3_000_000_00 }] })
    expect(kstForYear(w.db, c.id, 2027)!.taxableIncome).toBe(17_000_000_00)
    // 30 % von 8 Mio. und 2,6 Mio. aus dem Vortrag
    expect((await read(c, 'kst', 2028)).outcome.interest).toMatchObject({ adjustment: 0, ebitdaForward: [{ year: 2027, amount: 400_000_00 }] })
  })
  test('unter 3 Mio. € bleibt alles, wie es ist', async () => {
    const c = gmbh('Klein GmbH')
    book(c, 2026, ['8400', 100_000, 'H'], ['2100', 90_000, 'S'])
    const { outcome, suggestions } = await read(c, 'kst')
    expect(outcome.interest).toBeUndefined()
    expect(suggestions['interest/1/expenses']).toBeUndefined()
  })
  test('Mutter und Tochter sind ein Betrieb: eine Freigrenze, ein EBITDA, § 15 Satz 1 Nr. 3 KStG', async () => {
    const parent = gmbh('Mutter GmbH')
    book(parent, 2026, ['8400', 3_000_000, 'H'], ['2100', 2_000_000, 'S'], ['2794', 1_000_000, 'H'])
    const child = await daughter(parent, 3_000_000, 1_000_000)
    book(child, 2026, ['2100', 2_000_000, 'S'])
    // 4 Mio. Zinsen, EBITDA 6 Mio., 1,8 Mio. abziehbar
    expect((await read(parent, 'kst')).outcome.interest).toMatchObject({ net: 4_000_000_00, ebitda: 1_800_000_00, adjustment: 2_200_000_00 })
    expect(kstForYear(w.db, parent.id, 2026)!.taxableIncome).toBe(4_200_000_00)
    expect((await read(child, 'kst')).outcome.interest).toBeUndefined()
    // Hinzugerechnet wird nur, was den Gewinn gemindert hat: bei beiden (900.000 - 200.000) / 4
    expect(gewstForYear(w.db, child.id, 2026)!.attributed).toBe(1_175_000_00)
    expect(gewstForYear(w.db, parent.id, 2026)!.tradeIncome).toBe(4_550_000_00)
  })
})
