import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { addFiscalYear, type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { autoCheck } from '../../src/server/modules/closing/checks.ts'
import { closeChecks, closeYear } from '../../src/server/modules/closing/close.ts'
import { helperOverview } from '../../src/server/modules/closing/helpers/index.ts'
import { employeeAverage } from '../../src/server/modules/closing/size.ts'
import { statementOf } from '../../src/server/modules/closing/workbench.ts'
import { type EntryInput } from '../../src/core/ledger/types.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { createEmployee } from '../../src/server/modules/payroll/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))
const yearOf = (c: Client, start = '2026-01-01'): FiscalYear => fiscalYears(w.db, c.id).find((y) => y.start === start)!
const check = (c: Client, name: string, fy = yearOf(c)) => autoCheck(name, { db: w.db, client: c, fy, statement: statementOf(w.db, fy), size: null })
const sale = (date: string, net: number, extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: Math.round(net * 1.19), side: 'S', account: '1200', contra: '8400', ...extra })
const vat = (c: Client, fy = yearOf(c)) => helperOverview(w.db, c, fy).find((h) => h.key === 'vat')!

describe('Steuerkonto = Buchhaltung', () => {
  test('eine gezahlte, aber nicht gebuchte Vorauszahlung sperrt den Abschluss, bis sie gebucht ist', async () => {
    const c = testClient(w.db, { tradeTaxRate: 400 })
    await w.call('taxes.savePrepayments', { clientId: c.id, tax: 'gewst', year: 2026, quarters: [{ quarter: 1, due: '2026-02-16', main: 1_500_00, soli: 0, church: 0 }] })
    const [due] = (await w.call('taxes.account', { clientId: c.id })).dues
    await w.call('taxes.pay', { clientId: c.id, id: due.id, date: '2026-02-16', amount: 1_500_00, note: null, book: false })
    const state = () => closeChecks(w.db, c, yearOf(c)).find((x) => x.key === 'taxAccount')
    expect(state()).toMatchObject({ label: 'Steuerkonto gleich Buchhaltung', state: 'block', page: 'steuerkonto' })
    expect(state()!.text).toContain('Gewerbesteuer 2026')
    expect(state()!.text).toContain('1.500,00')
    expect(() => closeYear(w.db, c, yearOf(c), null)).toThrow('Gewerbesteuer 2026')
    post(w.db, c.id, [{ date: '2026-02-16', amount: 1_500_00, side: 'S', account: '4320', contra: '1200', taxKey: '40' }])
    expect(state()).toMatchObject({ state: 'ok' })
  })
  test('ohne Zahlungen gibt es nichts abzugleichen', () => {
    const c = testClient(w.db)
    expect(closeChecks(w.db, c, yearOf(c)).some((x) => x.key === 'taxAccount')).toBe(false)
  })
})

describe('Verrechnungskonten', () => {
  const state = (c: Client) => closeChecks(w.db, c, yearOf(c)).find((x) => x.key === 'clearing')
  test('Geldtransit mit Saldo fällt auf und führt zum Konto, sperrt aber nicht', () => {
    const c = testClient(w.db)
    expect(state(c)).toMatchObject({ state: 'ok' })
    post(w.db, c.id, [{ date: '2026-12-30', amount: 1_250_00, side: 'S', account: '1360', contra: '1200' }])
    expect(state(c)).toMatchObject({ state: 'hint', page: 'konten/1360', text: 'Nicht ausgeglichen: 1360 Geldtransit 1.250,00 €' })
    expect(check(c, 'verrechnungskonten_null')).toEqual({ ok: false, text: 'Nicht ausgeglichen: 1360 Geldtransit 1.250,00 €' })
    post(w.db, c.id, [{ date: '2026-12-31', amount: 1_250_00, side: 'H', account: '1360', contra: '1000' }])
    expect(state(c)).toMatchObject({ state: 'ok' })
  })
  test('eigene Verrechnungskonten zählen mit, das eines Gesellschafters ist eine Forderung', async () => {
    const c = testClient(w.db)
    await w.call('ledger.saveAccount', { clientId: c.id, nr: '1378', name: 'Verrechnungskonto PayPal', basedOn: '1360' })
    await w.call('ledger.saveAccount', { clientId: c.id, nr: '1379', name: 'Verrechnungskonto Gesellschafter Muster', basedOn: '1500' })
    post(w.db, c.id, [{ date: '2026-12-30', amount: 80_00, side: 'S', account: '1378', contra: '1200' }, { date: '2026-12-30', amount: 90_00, side: 'S', account: '1379', contra: '1200' }])
    expect(state(c)!.text).toBe('Nicht ausgeglichen: 1378 Verrechnungskonto PayPal 80,00 €')
  })
})

describe('Altersstruktur der Forderungen', () => {
  test('älter als drei Monate zählt vom Ende des Wirtschaftsjahres, nicht vom 1. Oktober', () => {
    const c = testClient(w.db, { fiscalYearStart: '2026-07-01' })
    const fy = yearOf(c, '2026-07-01')
    const claim = (doc1: string, dueDate: string) => post(w.db, c.id, [{ date: '2027-02-01', amount: 1_190_00, side: 'S', account: '10001', contra: '8400', doc1, dueDate }])
    claim('A1', '2027-04-01')
    expect(check(c, 'altersstruktur', fy)).toMatchObject({ ok: true })
    claim('A2', '2027-03-31')
    expect(check(c, 'altersstruktur', fy)).toEqual({ ok: false, text: '1 Forderung älter als drei Monate, 1.190,00 €' })
  })
})

describe('Umsatzsteuer-Verprobung', () => {
  test('mehrere Konten mit einem Steuerschlüssel werden zusammen geprüft', () => {
    const c = testClient(w.db)
    post(w.db, c.id, [sale('2026-03-01', 565_755_36), sale('2026-04-01', 4_318_49, { contra: '8611' }), sale('2026-05-01', 627_39, { side: 'H', contra: '8736' })])
    expect(check(c, 'ust_verprobung')).toMatchObject({ ok: true })
    expect(vat(c)).toMatchObject({ state: 'booked' })
  })
  test('eine falsche Steuer fällt auf, mit Betrag', () => {
    const c = testClient(w.db)
    post(w.db, c.id, [sale('2026-03-01', 10_000_00)])
    w.db.run("UPDATE postings SET credit = credit - 5000 WHERE clientId = ? AND vatRole = 'out'", [c.id])
    expect(check(c, 'ust_verprobung')).toMatchObject({ ok: false })
    expect(check(c, 'ust_verprobung')!.text).toContain('50,00')
  })
  test('es zählt das Wirtschaftsjahr, nicht das Kalenderjahr', () => {
    const c = testClient(w.db, { fiscalYearStart: '2026-07-01' })
    addFiscalYear(w.db, c.id, '2027-07-01')
    post(w.db, c.id, [sale('2026-08-01', 10_000_00), sale('2027-08-01', 1_000_00, { taxKey: '40' })])
    expect(check(c, 'ust_verprobung', yearOf(c, '2026-07-01'))).toMatchObject({ ok: true })
    expect(check(c, 'ust_verprobung', yearOf(c, '2027-07-01'))).toMatchObject({ ok: false })
  })
  test('Ist-Versteuerung: am Jahresende offene Rechnungen sind kein Fehler', () => {
    const c = testClient(w.db, { vatMethod: 'ist' })
    post(w.db, c.id, [sale('2026-12-20', 1_350_00, { account: '10001' })])
    expect(check(c, 'ust_verprobung')).toMatchObject({ ok: true })
  })
  test('Auflösungen, Zuschüsse und Zinsen ohne Steuerschlüssel sind keine Umsätze', () => {
    const c = testClient(w.db)
    post(w.db, c.id, [{ date: '2026-12-31', amount: 400_00, side: 'S', account: '0970', contra: '2735' }, { date: '2026-06-30', amount: 178_20, side: 'S', account: '1200', contra: '2743', taxKey: '40' }])
    expect(check(c, 'ust_verprobung')).toMatchObject({ ok: true })
  })
})

describe('Arbeitnehmer nach § 267 Abs. 5 HGB', () => {
  test('Geschäftsführer und Auszubildende zählen nicht, Werkstudenten und Minijobs schon', () => {
    const c = testClient(w.db)
    const person = (kind: string, start = '2026-01-01', extra = {}) => createEmployee(w.db, c.id, { firstName: 'Kim', lastName: kind, birthDate: '1995-04-02', start, kind, salary: 2_000_00, taxClass: 1, insurer: '67450665', ...extra } as never)
    for (const kind of ['employee', 'minijob', 'director', 'owner', 'trainee', 'intern']) person(kind)
    person('student', '2026-07-01')
    expect(employeeAverage(w.db, yearOf(c))).toEqual({ quarters: [2, 2, 3, 3], average: 2.5 })
  })
})

test('Offene Posten und Kasse werden auch vor dem Saldenvortrag mit den Salden des Vorjahres verglichen', () => {
  const c = testClient(w.db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(w.db, c.id, '2026-01-01')
  post(w.db, c.id, [
    { date: '2025-12-10', amount: 1_190_00, side: 'S', account: '10001', contra: '8400', doc1: 'A1' },
    { date: '2025-12-11', amount: 500_00, side: 'S', account: '1000', contra: '1200' },
    { date: '2026-01-05', amount: 200_00, side: 'H', account: '1000', contra: '1200' },
  ])
  expect(check(c, 'opos_gleich_sammelkonto')).toMatchObject({ ok: true })
  expect(check(c, 'kasse_negativ')).toMatchObject({ ok: true })
})
