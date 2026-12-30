import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { addFiscalYear } from '../../src/server/modules/clients/index.ts'
import { saveShareholder, type ShareholderInput } from '../../src/server/modules/closing/shareholders.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { gewstForYear } from '../../src/server/modules/taxes/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const holder = (name: string, more: Partial<ShareholderInput> = {}): ShareholderInput => ({ name, firstName: null, role: 'unlimited', person: 'natural', manager: false, numerator: 1, denominator: 2, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null, ...more })
const book = (c: Client, date: string, account: string, amount: number, side: 'S' | 'H' = 'S') => post(w.db, c.id, [{ date, amount, side, account, contra: '1200', taxKey: '40' }])
const open = async (c: Client, year: number, kind = 'fest'): Promise<number> => (await w.call('taxes.open', { clientId: c.id, year, kind })).id
const read = (c: Client, id: number) => w.call('taxes.return', { clientId: c.id, id })
const save = (c: Client, id: number, values: Record<string, unknown>) => w.call('taxes.save', { clientId: c.id, id, changes: Object.entries(values).map(([path, value]) => ({ path, value })) })
const add = async (c: Client, id: number, key: string, values: Record<string, unknown>): Promise<string> => {
  const { item } = await w.call('taxes.addEntry', { clientId: c.id, id, key })
  await save(c, id, Object.fromEntries(Object.entries(values).map(([field, value]) => [`${key}/${item}/${field}`, value])))
  return item
}

describe('Vermögensverwaltende GbR mit mehreren Einkunftsarten, § 180 Abs. 1 Nr. 2 Buchst. a AO', () => {
  test('jede Art für sich verteilt und in die eigene Anlage übergeben', async () => {
    const c = testClient(w.db, { name: 'Haus GbR', legalForm: 'gbr', profitMethod: 'euer', tradeTaxRate: null })
    const owner = testClient(w.db, { name: 'Ina Haus', legalForm: 'privat' })
    const [ina] = [saveShareholder(w.db, c, holder('Ina', { numerator: 1, denominator: 4 })), saveShareholder(w.db, c, holder('Udo', { numerator: 3, denominator: 4 }))]
    const id = await open(c, 2026)
    await save(c, id, { 'result/1/kind': 'rent', 'result/1/profit': 40_000_00, [`partner/s${ina}/client`]: owner.id })
    await add(c, id, 'income', { kind: 'capital', name: 'Festgeld', taxed: 8_000_00, tax: 2_000_00, soli: 110_00 })
    await add(c, id, 'income', { kind: 'sale', name: 'Verkauf Garage', amount: -6_000_00 })
    await add(c, id, 'special', { partner: `s${ina}`, kind: 'costs', what: 'Kreditzinsen', amount: 1_500_00 })
    const { outcome } = await read(c, id)
    expect(outcome.partners[0].incomes).toEqual([{ kind: 'rent', amount: 8_500_00 }, { kind: 'capital', amount: 2_000_00 }, { kind: 'sale', amount: -1_500_00 }])
    expect(outcome.incomes).toEqual([{ kind: 'rent', amount: 38_500_00 }, { kind: 'capital', amount: 8_000_00 }, { kind: 'sale', amount: -6_000_00 }])
    expect(outcome.warnings).toEqual([])

    const partner = `s${ina}`
    const { returnId } = await w.call('taxes.handOver', { clientId: c.id, id, partner })
    const { suggestions } = await read(owner, returnId)
    const of = (path: string) => suggestions[path]?.value
    expect([of(`partnership:A/p${c.id}/profit`), of(`partnership:A/p${c.id}-sale/profit`), of(`sharedCapital:A/p${c.id}/income`), of(`sharedCapital:A/p${c.id}/tax`), of(`sharedCapital:A/p${c.id}/soli`)]).toEqual([8_500_00, -1_500_00, 2_000_00, 500_00, 27_50])
    // A new kind of income has not arrived yet.
    expect((await w.call('taxes.handedOver', { clientId: c.id, id }))[0].returnId).toBe(returnId)
    await add(c, id, 'income', { kind: 'service', name: 'Dachmiete', amount: 400_00 })
    expect((await w.call('taxes.handedOver', { clientId: c.id, id }))[0].returnId).toBeNull()
    expect((await w.call('taxes.handOver', { clientId: c.id, id, partner })).already).toBe(false)
    expect((await read(owner, returnId)).suggestions[`partnership:A/p${c.id}-service/profit`].value).toBe(100_00)
  })
  test('Posten ohne beteiligte Person zählen nicht und fallen auf', async () => {
    const c = testClient(w.db, { legalForm: 'gbr', tradeTaxRate: null })
    for (const name of ['Ina', 'Udo']) saveShareholder(w.db, c, holder(name))
    const id = await open(c, 2026)
    await add(c, id, 'special', { kind: 'pay', amount: 5_000_00 })
    const { outcome } = await read(c, id)
    expect(outcome.partners.map((p: { total: number }) => p.total)).toEqual([0, 0])
    expect(outcome.warnings).toEqual([expect.stringContaining('fehlt bei einem Posten die beteiligte Person')])
  })
})

test('Sonder- und Ergänzungsbilanz stehen als einzelne Posten da und folgen dem Abschluss', async () => {
  const c = testClient(w.db, { legalForm: 'ohg', tradeTaxRate: 400, fiscalYearStart: '2026-01-01' })
  const [ina, udo] = ['Ina', 'Udo'].map((name) => saveShareholder(w.db, c, holder(name))) as [number, number]
  book(c, '2026-05-01', '8400', 100_000_00, 'H')
  const fiscalYearId = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
  const entry = (shareholderId: number, kind: string, debit: string, credit: string, amount: number) => w.call('closing.savePartnerEntry', { clientId: c.id, fiscalYearId, item: { shareholderId, kind, date: '2026-12-31', debit, credit, amount, opening: false, text: 'Buchung' } })
  await entry(ina, 'special', '2200', '4100', 18_000_00)
  await entry(ina, 'special', '5100', '2100', 5_000_00)
  await entry(udo, 'supplement', '5500', '0600', 2_000_00)
  const id = await open(c, 2026)
  const { data, suggestions, outcome } = await read(c, id)
  expect(data.special.map((i: { id: string }) => [suggestions[`special/${i.id}/what`].value, suggestions[`special/${i.id}/kind`].value, suggestions[`special/${i.id}/amount`].value])).toEqual([['Miete und Pacht', 'rent', 18_000_00], ['Schuldzinsen', 'costs', 5_000_00]])
  // 50,000 + 18,000 - 5,000 and 50,000 - 2,000; trade tax counts it all (§ 7 GewStG)
  expect(outcome.partners.map((p: { total: number }) => p.total)).toEqual([63_000_00, 48_000_00])
  expect(gewstForYear(w.db, c.id, 2026)!.steps[0]!.amount).toBe(111_000_00)
  // A later booking arrives, a typed value stays, and the entry cannot be thrown away here.
  const rent = data.special[0].id
  await save(c, id, { [`special/${rent}/amount`]: 17_000_00 })
  await entry(ina, 'special', '5300', '2100', 300_00)
  const after = await read(c, id)
  expect(after.data.special).toHaveLength(3)
  expect(after.outcome.partners[0].total).toBe(50_000_00 + 17_000_00 - 5_000_00 - 300_00)
  await expect(w.call('taxes.removeEntry', { clientId: c.id, id, key: 'special', item: rent })).rejects.toThrow('Jahresabschluss')
})

test('Einnahmenüberschussrechnung: eine offene Miete zählt noch nicht (§ 11 EStG)', async () => {
  const c = testClient(w.db, { legalForm: 'gbr', profitMethod: 'euer', tradeTaxRate: null })
  const [ina] = ['Ina', 'Udo'].map((name) => saveShareholder(w.db, c, holder(name)))
  const fiscalYearId = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
  for (const [debit, amount] of [['2200', 900_00], ['0600', 100_00]]) await w.call('closing.savePartnerEntry', { clientId: c.id, fiscalYearId, item: { shareholderId: ina, kind: 'special', date: '2026-12-31', debit, credit: '4100', amount, opening: false, text: 'Miete' } })
  expect((await read(c, await open(c, 2026))).outcome.partners[0].total).toBe(900_00)
})

describe('Kommanditgesellschaft, § 15a EStG über die Jahre', () => {
  let kg: Client
  let limited: string
  beforeAll(() => {
    kg = testClient(w.db, { name: 'Wind KG', legalForm: 'kg', tradeTaxRate: 400, fiscalYearStart: '2025-01-01' })
    addFiscalYear(w.db, kg.id, '2026-01-01')
    saveShareholder(w.db, kg, holder('Vera', { numerator: 1, denominator: 5, capitalAccount: '0870' }))
    limited = `s${saveShareholder(w.db, kg, holder('Kurt', { role: 'limited', numerator: 4, denominator: 5, nominal: 50_000_00, capitalAccount: '0900' }))}`
    post(w.db, kg.id, [{ date: '2025-01-10', amount: 50_000_00, side: 'H', account: '0900', contra: '1200', taxKey: '40' }])
    book(kg, '2025-06-01', '4900', 100_000_00)
    book(kg, '2026-06-01', '8400', 60_000_00, 'H')
  })
  const partner = (r: { outcome: { partners: { id: string }[] } }) => r.outcome.partners.find((p) => p.id === limited) as any

  test('Verlust über der Einlage wartet, der Gewinn des nächsten Jahres verbraucht ihn', async () => {
    const id = await open(kg, 2025)
    const first = await read(kg, id)
    // 80,000 of the loss, contribution 50,000 paid in this year
    expect(partner(first)).toMatchObject({ total: -80_000_00, incomes: [{ kind: 'trade', amount: -50_000_00 }], limited: { opening: 0, closing: -30_000_00, deductible: 50_000_00, restricted: 30_000_00, forward: 30_000_00 } })
    expect(first.outcome.warnings).toContainEqual(expect.stringContaining('30.000,00 € verrechenbarer Verlust sind gesondert festzustellen'))
    // Trade tax knows no § 15a
    expect(gewstForYear(w.db, kg.id, 2025)!.lossForward).toBe(100_000_00)

    const next = await open(kg, 2026)
    const second = await read(kg, next)
    const item = second.data.limited[0].id
    expect(second.suggestions[`limited/${item}/forward`]).toEqual({ value: 30_000_00, source: 'Eigene Berechnung 2025, vorläufig', provisional: true })
    // 48,000 profit less 30,000
    expect(partner(second)).toMatchObject({ total: 48_000_00, incomes: [{ kind: 'trade', amount: 18_000_00 }], limited: { closing: 18_000_00, offset: 30_000_00, forward: 0 } })
    expect(partner(second).limited.history).toEqual([{ year: 2025, amount: 50_000_00 }, { year: 2026, amount: 0 }])
  })
  test('Konto je Kommanditist über die Jahre', async () => {
    expect(await w.call('taxes.limitedAccounts', { clientId: kg.id })).toEqual([{
      id: limited, name: 'Kurt', years: [
        expect.objectContaining({ year: 2026, before: 30_000_00, restricted: 0, offset: 30_000_00, attributed: 0, forward: 0, assessed: false }),
        expect.objectContaining({ year: 2025, before: 0, deducted: 50_000_00, restricted: 30_000_00, offset: 0, forward: 30_000_00, closing: -30_000_00 }),
      ],
    }])
  })
  test('abgegeben: das nächste Jahr rechnet mit der Feststellung weiter', async () => {
    const id = await open(kg, 2025)
    await w.call('taxes.markFiled', { clientId: kg.id, id, date: '2026-12-01', ticket: null })
    const second = await read(kg, await open(kg, 2026))
    expect(second.suggestions[`limited/${second.data.limited[0].id}/forward`]).toEqual({ value: 30_000_00, source: 'Feststellung 2025' })
    expect(partner(second).limited.history[0]).toEqual({ year: 2025, amount: 50_000_00 })
  })
})
