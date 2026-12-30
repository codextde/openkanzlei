import { beforeAll, describe, expect, test } from 'bun:test'
import { addFiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { carryDifferences, carryForward } from '../../src/server/modules/closing/service.ts'
import { capitalDevelopment } from '../../src/server/modules/closing/capital.ts'
import { refreshCarried } from '../../src/server/modules/closing/refresh.ts'
import { closingStatement, yearNames } from '../../src/server/modules/closing/statement.ts'
import { saveShareholder, type ShareholderInput } from '../../src/server/modules/closing/shareholders.ts'
import { balances, type Batch, commitBatch, post } from '../../src/server/modules/ledger/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const opening = (clientId: number, yearId: number) => {
  const year = fiscalYears(w.db, clientId).find((y) => y.id === yearId)!
  return Object.fromEntries([...balances(w.db, clientId, year).values()].filter((b) => b.opening !== 0).map((b) => [b.account, b.opening]))
}
const only = (clientId: number) => fiscalYears(w.db, clientId)
const person = (extra: Partial<ShareholderInput>): ShareholderInput => ({ name: 'A', firstName: null, role: 'unlimited', person: 'natural', manager: false, numerator: 1, denominator: 2, nominal: null, advance: 0, interest: 0, capitalAccount: null, privateAccounts: [], loanAccount: null, taxNumber: null, taxId: null, street: null, zip: null, city: null, since: null, until: null, ...extra })

describe('Saldenvorträge, § 252 Abs. 1 Nr. 1 HGB', () => {
  test('GmbH: Jahresüberschuss kommt auf den Gewinnvortrag, Debitoren und Kreditoren je Konto', () => {
    const c = testClient(w.db)
    post(w.db, c.id, [
      { date: '2026-01-01', amount: 25_000_00, side: 'S', account: '1200', contra: '0800', phase: 'open' },
      { date: '2026-05-02', amount: 119_000_00, side: 'S', account: '10001', contra: '8400' },
      { date: '2026-06-02', amount: 11_900_00, side: 'H', account: '70001', contra: '3400' },
    ])
    const [year] = only(c.id)
    expect(carryForward(w.db, c.id, year!.id)).toBe(6)
    const next = only(c.id)[0]!
    expect(next.name).toBe('2027')
    expect(opening(c.id, next.id)).toEqual({ '0800': -25_000_00, '0860': -90_000_00, '1200': 25_000_00, '1790': -17_100_00, '10001': 119_000_00, '70001': -11_900_00, '9008': -119_000_00, '9009': 11_900_00, '9000': 107_100_00 })
    expect(carryDifferences(w.db, c.id, year!.id)).toEqual([])
    expect(carryForward(w.db, c.id, year!.id)).toBe(0)
  })

  test('Verlust der GmbH steht auf dem Verlustvortrag und wird mit dem Gewinnvortrag verrechnet', () => {
    const c = testClient(w.db, { chart: 'skr04' })
    post(w.db, c.id, [
      { date: '2026-01-01', amount: 1_000_00, side: 'S', account: '1800', contra: '2970', phase: 'open' },
      { date: '2026-05-02', amount: 4_000_00, side: 'H', account: '1800', contra: '6300', taxKey: '40' },
    ])
    carryForward(w.db, c.id, only(c.id)[0]!.id)
    expect(opening(c.id, only(c.id)[0]!.id)).toEqual({ '1800': -3_000_00, '2978': 3_000_00 })
  })

  test('Einzelunternehmen: Gewinn und Privatkonten gehen in das Kapital', () => {
    const c = testClient(w.db, { legalForm: 'einzelunternehmen' })
    post(w.db, c.id, [
      { date: '2026-02-02', amount: 10_000_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' },
      { date: '2026-03-02', amount: 3_000_00, side: 'H', account: '1200', contra: '1800' },
      { date: '2026-03-03', amount: 500_00, side: 'S', account: '1200', contra: '1890' },
    ])
    carryForward(w.db, c.id, only(c.id)[0]!.id)
    expect(opening(c.id, only(c.id)[0]!.id)).toEqual({ '0880': -7_500_00, '1200': 7_500_00 })
  })

  test('Personengesellschaft: Gewinn nach Anteilen, Privatkonten beim eigenen Kapital (§ 120 HGB, § 709 BGB)', () => {
    const c = testClient(w.db, { legalForm: 'ohg' })
    saveShareholder(w.db, c, person({ name: 'A', numerator: 1, denominator: 3, capitalAccount: '0880', privateAccounts: ['1800'] }))
    saveShareholder(w.db, c, person({ name: 'B', numerator: 2, denominator: 3, capitalAccount: '0881', privateAccounts: ['1801'], advance: 1_000_00 }))
    post(w.db, c.id, [
      { date: '2026-02-02', amount: 10_000_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' },
      { date: '2026-03-02', amount: 700_00, side: 'H', account: '1200', contra: '1800' },
      { date: '2026-03-03', amount: 300_00, side: 'H', account: '1200', contra: '1801' },
    ])
    carryForward(w.db, c.id, only(c.id)[0]!.id)
    expect(opening(c.id, only(c.id)[0]!.id)).toEqual({ '0880': -2_300_00, '0881': -6_700_00, '1200': 9_000_00 })
  })

  test('Ohne Saldenvortrag stehen die Anteile am Vorjahresergebnis schon bei den Gesellschaftern', () => {
    const c = testClient(w.db, { legalForm: 'ohg' })
    const [a, b] = [person({ name: 'A', numerator: 1, denominator: 3, capitalAccount: '0880', privateAccounts: ['1800'] }), person({ name: 'B', numerator: 2, denominator: 3, capitalAccount: '0881', privateAccounts: ['1801'], advance: 1_000_00 })].map((p) => saveShareholder(w.db, c, p))
    post(w.db, c.id, [
      { date: '2026-02-02', amount: 10_000_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' },
      { date: '2026-03-02', amount: 700_00, side: 'H', account: '1200', contra: '1800' },
      { date: '2026-03-03', amount: 300_00, side: 'H', account: '1200', contra: '1801' },
    ])
    addFiscalYear(w.db, c.id, '2027-01-01')
    const next = only(c.id)[0]!
    const rows = capitalDevelopment(w.db, c, next, 0)
    expect(rows.map((r) => [r.shareholder?.id, r.opening])).toEqual([[a, 2_300_00], [b, 6_700_00]])
    carryForward(w.db, c.id, only(c.id)[1]!.id)
    expect(capitalDevelopment(w.db, c, next, 0).map((r) => r.opening)).toEqual([2_300_00, 6_700_00])
  })

  test('Buchungen nur für die Steuerbilanz werden im selben Buch vorgetragen', () => {
    const c = testClient(w.db)
    post(w.db, c.id, [{ date: '2026-12-31', amount: 800_00, side: 'S', account: '0970', contra: '2735', book: 'tax', phase: 'close' }])
    carryForward(w.db, c.id, only(c.id)[0]!.id)
    const next = only(c.id)[0]!
    expect(balances(w.db, c.id, next).size).toBe(0)
    expect(balances(w.db, c.id, next, { book: 'tax' }).get('0970')?.balance).toBe(800_00)
    expect(balances(w.db, c.id, next, { book: 'tax' }).get('0860')?.balance).toBe(-800_00)
  })

  test('Offene Vorträge werden ersetzt, festgeschriebene mit der Differenz berichtigt (§ 146 Abs. 4 AO)', () => {
    const c = testClient(w.db)
    post(w.db, c.id, [{ date: '2026-02-02', amount: 100_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' }])
    const year = only(c.id)[0]!
    carryForward(w.db, c.id, year.id)
    const next = only(c.id)[0]!
    post(w.db, c.id, [{ date: '2026-02-03', amount: 50_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' }])
    expect(carryDifferences(w.db, c.id, year.id).map((d) => [d.account, d.target, d.opening])).toEqual([['0860', -150_00, -100_00], ['1200', 150_00, 100_00]])
    expect(carryForward(w.db, c.id, year.id)).toBe(2)
    const count = () => w.db.value("SELECT COUNT(*) FROM entries WHERE fiscalYearId = ? AND phase = 'open'", [next.id])
    expect(count()).toBe(2)
    for (const b of w.db.all<Batch>('SELECT * FROM batches WHERE fiscalYearId = ?', [next.id])) commitBatch(w.db, c.id, b.id)
    post(w.db, c.id, [{ date: '2026-02-04', amount: 25_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' }])
    carryForward(w.db, c.id, year.id)
    expect(count()).toBe(4)
    expect(opening(c.id, next.id)).toEqual({ '0860': -175_00, '1200': 175_00 })
    expect(carryDifferences(w.db, c.id, year.id)).toEqual([])
  })

  test('Automatik zieht spätere Änderungen in alle Folgejahre nach', () => {
    const c = testClient(w.db)
    saveClientSetting(w.db, c.id, 'closing', { autoCarry: true })
    post(w.db, c.id, [{ date: '2026-02-02', amount: 100_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' }])
    const first = only(c.id)[0]!
    carryForward(w.db, c.id, first.id)
    const second = only(c.id)[0]!
    carryForward(w.db, c.id, second.id)
    const third = only(c.id)[0]!
    post(w.db, c.id, [{ date: '2026-02-03', amount: 11_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' }])
    refreshCarried(w.db)
    expect(opening(c.id, third.id)).toEqual({ '0860': -111_00, '1200': 111_00 })
  })

  test('Ein fremdes Wirtschaftsjahr wird abgelehnt', () => {
    const [a, b] = [testClient(w.db), testClient(w.db)]
    expect(() => carryForward(w.db, a.id, only(b.id)[0]!.id)).toThrow('Dieses Wirtschaftsjahr gibt es nicht')
  })
})

test('§ 265 Abs. 2 HGB: übernommene Eröffnungswerte sind im ersten Jahr der Buchführung die Vorjahreszahlen der Bilanz', () => {
  const c = testClient(w.db)
  post(w.db, c.id, [
    { date: '2026-01-01', amount: 25_000_00, side: 'S', account: '1200', contra: '0800', phase: 'open' },
    { date: '2026-05-02', amount: 10_000_00, side: 'S', account: '1200', contra: '8400', taxKey: '40' },
  ])
  const [year] = only(c.id)
  const s = closingStatement(w.db, c, year!, { size: 'kleinst' })
  expect(yearNames(w.db, year!)).toEqual({ balance: ['2026', '2025'], result: ['2026', null] })
  expect(s.total).toMatchObject({ aktiva: 35_000_00, passiva: 35_000_00, previousAktiva: 25_000_00, previousPassiva: 25_000_00 })
  expect(s.guv.every((n) => n.previous === 0)).toBe(true)
  carryForward(w.db, c.id, year!.id)
  expect(yearNames(w.db, only(c.id)[0]!)).toEqual({ balance: ['2027', '2026'], result: ['2027', '2026'] })
})

test('Ein neues Unternehmen mit kurzem erstem Jahr hat keine Vorjahreszahlen', () => {
  const c = testClient(w.db)
  const [year] = only(c.id)
  w.db.update('fiscalYears', year!.id, { start: '2026-07-01' })
  post(w.db, c.id, [{ date: '2026-07-01', amount: 25_000_00, side: 'S', account: '1200', contra: '0800', phase: 'open' }])
  const short = only(c.id)[0]!
  expect(yearNames(w.db, short).balance).toEqual(['2026', null])
  expect(closingStatement(w.db, c, short, { size: 'gross' }).total.previousAktiva).toBe(0)
})
