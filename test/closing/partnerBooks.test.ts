import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { addFiscalYear, type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { partnerBooks, partnerIncome, partnerYear } from '../../src/server/modules/closing/partnerBooks.ts'
import { partnerCapital } from '../../src/server/modules/closing/partnerSections.ts'
import { partsOf, reportSettings } from '../../src/server/modules/closing/reportParts.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { businessProfit } from '../../src/server/modules/taxes/books.ts'
import { allocateYear } from '../../src/server/modules/taxes/fest.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let c: Client
let fy: FiscalYear
let ids: number[]
const key = (year = fy) => ({ clientId: c.id, fiscalYearId: year.id })
const entry = (debit: string, credit: string, amount: number, more: object = {}) => ({ shareholderId: ids[0], kind: 'special', date: '2026-12-31', debit, credit, amount, opening: false, text: 'Testbuchung', ...more })
const goods = (more: object) => ({ shareholderId: ids[0], kind: 'special', account: '0200', name: 'Halle', acquired: '2026-01-01', cost: 200_000_00, months: null, rate: 300, takenValue: null, leftOn: null, ...more })

beforeAll(async () => {
  w = await world()
  c = testClient(w.db, { name: 'Muster OHG', legalForm: 'ohg' })
  fy = fiscalYears(w.db, c.id)[0]!
  for (const [name, capitalAccount] of [['Anna', '0880'], ['Bernd', '0890']]) {
    await w.call('closing.saveShareholder', { clientId: c.id, name, firstName: null, role: 'unlimited', person: 'natural', manager: true, numerator: 1, denominator: 2, nominal: null, advance: 0, interest: 0, capitalAccount, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null })
  }
  ids = w.db.all<{ id: number }>('SELECT id FROM shareholders WHERE clientId = ? ORDER BY id', [c.id]).map((r) => r.id)
  post(w.db, c.id, [{ date: '2026-05-01', amount: 100_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' }])
})

describe('Sonder- und Ergänzungsbilanzen', () => {
  test('Halle an die OHG vermietet: Abschreibung kommt von selbst, das Ergebnis geht in die Feststellung', async () => {
    await w.call('closing.savePartnerAsset', { ...key(), item: goods({}) })
    for (const item of [entry('2200', '4100', 18_000_00), entry('5100', '2100', 5_000_00)]) await w.call('closing.savePartnerEntry', { ...key(), item })
    // A buyer paid 30,000 more than the books show, for the goodwill.
    await w.call('closing.savePartnerAsset', { ...key(), item: goods({ shareholderId: ids[1], kind: 'supplement', account: '0100', name: 'Firmenwert', cost: 30_000_00, months: 180, rate: null }) })
    const { books } = await w.call('closing.partnerBooks', key())
    expect(books[0].special).toMatchObject({ income: 18_000_00, costs: 11_000_00, result: 7_000_00 })
    expect(books[1].supplement).toMatchObject({ result: -2_000_00, capital: { deposits: 30_000_00, closing: 28_000_00 } })
    const { partners, total } = allocateYear(w.db, c, 2026)
    expect(partners.map((p) => [p.share, p.special, p.costs, p.supplement, p.total])).toEqual([[50_000_00, 18_000_00, 11_000_00, 0, 57_000_00], [50_000_00, 0, 0, -2_000_00, 48_000_00]])
    expect(total).toBe(105_000_00)
  })

  test('Kapital je Gesellschafter: Gesamthand, Ergänzung und Sonder zusammen', () => {
    // Special capital: 200,000 + 5,000 - 18,000 + 7,000.
    expect(partnerCapital(w.db, c, fy, partnerBooks(w.db, c, fy))).toEqual([
      { name: 'Anna', joint: 50_000_00, supplement: 0, special: 194_000_00, total: 244_000_00 }, { name: 'Bernd', joint: 50_000_00, supplement: 28_000_00, special: 0, total: 78_000_00 },
    ])
  })

  test('Das nächste Jahr läuft weiter; ein abgeschlossenes Jahr lässt sich nicht mehr ändern', async () => {
    addFiscalYear(w.db, c.id, '2027-01-01')
    const next = fiscalYears(w.db, c.id)[0]!
    expect(partnerYear(w.db, c, next, ids[0]!, 'special').capital).toMatchObject({ opening: 194_000_00, result: -6_000_00, closing: 188_000_00 })
    w.db.run("UPDATE fiscalYears SET status = 'closed' WHERE id = ?", [fy.id])
    const { books } = await w.call('closing.partnerBooks', key(next))
    const [hall] = books[0].special.goods
    await expect(w.call('closing.savePartnerAsset', { ...key(next), id: hall.id, item: goods({ cost: 210_000_00 }) })).rejects.toThrow('abgeschlossen')
    await expect(w.call('closing.savePartnerEntry', { ...key(), item: entry('2200', '4100', 100) })).rejects.toThrow('abgeschlossen')
    // Taken out in the open year: five full months of depreciation, the rest is a withdrawal.
    await w.call('closing.savePartnerAsset', { ...key(next), id: hall.id, item: goods({ leftOn: '2027-06-15' }) })
    expect(partnerYear(w.db, c, next, ids[0]!, 'special').capital).toMatchObject({ withdrawals: 191_500_00, result: -2_500_00, closing: 0 })
    w.db.run("UPDATE fiscalYears SET status = 'open' WHERE id = ?", [fy.id])
  })

  test('ist alles abgeschrieben, bleibt der Buchwert null', async () => {
    const next = fiscalYears(w.db, c.id).find((y) => y.start > fy.start)!
    const id = await w.call('closing.savePartnerAsset', { ...key(), item: goods({ shareholderId: ids[1], account: '0300', name: 'Rechner', cost: 1_200_00, months: 12, rate: null }) })
    const [now, later] = [fy, next].map((y) => partnerYear(w.db, c, y, ids[1]!, 'special').goods.find((g) => g.id === id)!.year)
    expect([now!.depreciation, now!.closing, later!.opening, later!.closing]).toEqual([1_200_00, 0, 0, 0])
    await w.call('closing.removePartnerAsset', { ...key(), id })
  })

  test('Älteres Gut braucht den Buchwert, Anfangsbestände gibt es nur im ersten Jahr', async () => {
    await expect(w.call('closing.savePartnerAsset', { ...key(), item: goods({ acquired: '2016-03-01' }) })).rejects.toThrow('Buchwert am 01.01.2026')
    const next = fiscalYears(w.db, c.id).find((y) => y.start > fy.start)!
    await expect(w.call('closing.savePartnerEntry', { ...key(next), item: entry('2000', '3100', 100_00, { opening: true, date: '2027-01-01' }) })).rejects.toThrow('ersten Jahr')
  })

  test('Nur bei Personengesellschaften, nur eigene Gesellschafter; wer eine Sonderbilanz hat, lässt sich nicht löschen', async () => {
    const other = testClient(w.db, { name: 'Fremd GmbH' })
    const year = fiscalYears(w.db, other.id)[0]!
    await expect(w.call('closing.partnerBooks', { clientId: other.id, fiscalYearId: year.id })).rejects.toThrow('Personengesellschaften')
    await expect(w.call('closing.savePartnerEntry', { ...key(), item: entry('2200', '4100', 100, { shareholderId: 9999 }) })).rejects.toThrow('Diese Person')
    await expect(w.call('closing.removeShareholder', { clientId: c.id, id: ids[0] })).rejects.toThrow('Austrittsdatum')
  })

  test('Teil des Jahresabschlusses', () => {
    expect(partsOf(c, 'klein', reportSettings(w.db, fy)).partner).toMatchObject({ on: true, possible: true })
  })
})

test('Einnahmenüberschussrechnung: eine offene Miete zählt erst, wenn sie bezahlt ist (§ 11 EStG)', async () => {
  const farm = testClient(w.db, { legalForm: 'gbr', profitMethod: 'euer' })
  const year = fiscalYears(w.db, farm.id)[0]!
  const id = await w.call('closing.saveShareholder', { clientId: farm.id, name: 'Clara', firstName: null, role: 'unlimited', person: 'natural', manager: true, numerator: 1, denominator: 2, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null })
  const at = { clientId: farm.id, fiscalYearId: year.id }
  for (const item of [entry('2200', '4100', 900_00, { shareholderId: id }), entry('0600', '4100', 100_00, { shareholderId: id }), entry('5300', '2100', 50_00, { shareholderId: id })]) await w.call('closing.savePartnerEntry', { ...at, item })
  expect(partnerIncome(w.db, farm, year).map((p) => p.special.rows.filter((r) => r.end).map((r) => [r.nr, r.end]))).toEqual([[['4100', 900_00], ['5300', 50_00]]])
})

test('§ 4 Abs. 4a EStG: der nicht abziehbare Zins erhöht den Gewinn der EÜR in der Steuererklärung', () => {
  const sole = testClient(w.db, { legalForm: 'einzelunternehmen', profitMethod: 'euer' })
  const year = fiscalYears(w.db, sole.id)
  post(w.db, sole.id, [
    { date: '2026-03-01', amount: 50_000_00, side: 'S', account: '1200', contra: '8200', taxKey: '40' }, { date: '2026-06-30', amount: 5_000_00, side: 'S', account: '2110', contra: '1200', taxKey: '40' },
    { date: '2026-07-01', amount: 145_000_00, side: 'S', account: '1800', contra: '1200' },
  ])
  // Drawn 145,000 against a profit of 45,000: 6 % of 100,000 is more than 5,000 - 2,050, so 2,950 are refused.
  expect(businessProfit(w.db, sole, year)?.profit).toBe(47_950_00)
})
