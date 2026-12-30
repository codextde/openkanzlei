import { expect, test } from 'bun:test'
import type { EntryInput } from '../../src/core/ledger/types.ts'
import { sum } from '../../src/core/money.ts'
import type { Db } from '../../src/server/db.ts'
import { addFiscalYear, fiscalYearAt, saveClientSetting } from '../../src/server/modules/clients/index.ts'
import { post, savePartner } from '../../src/server/modules/ledger/service.ts'
import { flatten, hgbStatement, position } from '../../src/server/modules/reports/service.ts'
import { testClient, world } from '../helpers.ts'

const { db } = await world()
const eur = (n: number) => Math.round(n * 100)
/** Debit account, credit account, euros. Key 40 switches the automatic tax off. */
const book = (account: string, contra: string, amount: number, date = '2026-03-10', extra: Partial<EntryInput> = {}): EntryInput => ({ date, amount: eur(amount), side: 'S', account, contra, ...extra })
const plain = { taxKey: '40' }
const open = (account: string, amount: number, side: 'S' | 'H'): EntryInput => ({ date: '2026-01-01', amount: eur(amount), side, account, contra: '9000', phase: 'open' })
const statement = (db: Db, id: number, q: Parameters<typeof hgbStatement>[3] = {}, day = '2026-06-30') => hgbStatement(db, id, fiscalYearAt(db, id, day)!, q)
const balanced = (s: ReturnType<typeof hgbStatement>) => {
  expect(s.difference).toBe(0)
  expect(s.previousDifference).toBe(0)
  expect(s.total.aktiva).toBe(s.total.passiva)
}

test('§ 266, § 275 HGB: a small GmbH by hand', () => {
  const c = testClient(db)
  post(db, c.id, [open('0410', 11_900, 'S'), open('1200', 20_100, 'S'), open('0800', 25_000, 'H'), open('0860', 7_000, 'H')])
  post(db, c.id, [
    book('10001', '8400', 11_900),
    book('3400', '70001', 5_950),
    book('4210', '1200', 1_190, '2026-03-11', { taxKey: '9' }),
    book('4120', '1200', 2_000),
    book('4830', '0410', 1_900, '2026-12-31'),
  ])
  const s = statement(db, c.id)
  balanced(s)
  // Turnover 10,000, goods 5,000, rent 1,000, wages 2,000, depreciation 1,900: profit 100.
  expect(s.profit).toBe(eur(100))
  expect(position(s, 'guv.1')?.amount).toBe(eur(10_000))
  expect(position(s, 'guv.5a')?.amount).toBe(eur(5_000))
  expect(position(s, 'guv.8')?.amount).toBe(eur(1_000))
  expect(position(s, 'guv.17')).toMatchObject({ amount: eur(100), label: 'Jahresüberschuss', no: '7.' })
  // VAT: 1,900 owed, 950 + 190 deductible, shown as one debt of 760.
  expect(position(s, 'passiva.C.8')?.amount).toBe(eur(760))
  expect(position(s, 'passiva.C.8.st')?.accounts.map((a) => a.nr)).toEqual(['1576', '1776'])
  expect(position(s, 'passiva.A')?.amount).toBe(eur(32_100))
  expect(s.total.aktiva).toBe(eur(10_000 + 11_900 + 16_910))
})

test('a profitable year follows without booked opening balances: last year is carried over', () => {
  const c = testClient(db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, c.id, '2026-01-01')
  post(db, c.id, [{ ...open('1200', 25_000, 'S'), date: '2025-01-01' }, { ...open('0800', 25_000, 'H'), date: '2025-01-01' }, book('1200', '8400', 1_190, '2025-05-05')])
  post(db, c.id, [book('1200', '8400', 595, '2026-02-02')])
  const s = statement(db, c.id)
  balanced(s)
  expect(s.opening).toBe('carried')
  expect(position(s, 'passiva.A.IV')).toMatchObject({ amount: eur(1_000), previous: 0, label: 'Gewinnvortrag' })
  expect(position(s, 'passiva.A.V')).toMatchObject({ amount: eur(500), previous: eur(1_000) })
  expect(s.total.previousAktiva).toBe(eur(26_190))
})

test('balances on the wrong side move: overdraft, customer with credit, supplier with debit, VAT claim', () => {
  const c = testClient(db)
  savePartner(db, c, { kind: 'customer', name: 'Adler', account: '10001' })
  post(db, c.id, [
    book('10001', '8200', 1_000, undefined, plain),
    book('1200', '10002', 300),
    book('70001', '1200', 450),
    book('3200', '70002', 800, undefined, { taxKey: '9' }),
    book('0410', '1200', 1_190, undefined, { taxKey: '9' }),
  ])
  const s = statement(db, c.id)
  balanced(s)
  expect(position(s, 'aktiva.B.IV')).toBeUndefined()
  expect(position(s, 'passiva.C.2')?.amount).toBe(eur(1_340))
  expect(position(s, 'aktiva.B.II.1')?.amount).toBe(eur(1_000))
  expect(position(s, 'passiva.C.8')?.accounts).toMatchObject([{ nr: '1400', name: 'Debitoren', amount: eur(300), members: [{ nr: '10002', amount: eur(300) }] }])
  expect(position(s, 'passiva.C.4')?.amount).toBe(eur(800))
  // 450 paid too much to a supplier plus 317.73 input tax.
  expect(position(s, 'aktiva.B.II.4')?.amount).toBe(eur(450 + 127.73 + 190))
})

test('§ 268 Abs. 3 HGB: a deficit not covered by equity stands at the end of the assets', () => {
  const c = testClient(db)
  post(db, c.id, [open('1200', 25_000, 'S'), open('0800', 25_000, 'H')])
  post(db, c.id, [book('4120', '1200', 40_000)])
  const s = statement(db, c.id)
  balanced(s)
  expect(s.profit).toBe(eur(-40_000))
  expect(position(s, 'aktiva.F')).toMatchObject({ amount: eur(15_000), label: 'Nicht durch Eigenkapital gedeckter Fehlbetrag' })
  expect(position(s, 'passiva.A')?.amount).toBe(0)
  expect(position(s, 'passiva.A.V')).toMatchObject({ amount: eur(-40_000), label: 'Jahresfehlbetrag' })
  expect(s.total.aktiva).toBe(eur(15_000))
})

test('§ 264c, § 247 HGB: equity follows the legal form', () => {
  const entries = [open('1200', 10_000, 'S'), open('0880', 10_000, 'H'), book('1800', '1200', 500), book('1200', '1890', 200), book('1200', '8200', 1_000, undefined, plain)]
  const partners = testClient(db, { legalForm: 'gbr' })
  const single = testClient(db, { legalForm: 'einzelunternehmen' })
  for (const c of [partners, single]) post(db, c.id, entries)
  const gbr = statement(db, partners.id)
  balanced(gbr)
  expect(position(gbr, 'passiva.A.KA.1')?.amount).toBe(eur(9_700))
  expect(position(gbr, 'passiva.A.V')?.no).toBe('II.')
  const sole = statement(db, single.id)
  balanced(sole)
  expect(['1', '2', '3'].map((n) => position(sole, `passiva.A.EK.${n}`)?.amount)).toEqual([eur(10_000), eur(200), eur(-500)])
  const wrong = testClient(db)
  post(db, wrong.id, [book('1800', '1200', 500)])
  expect(statement(db, wrong.id).notes.join()).toContain('1800')
})

test('§ 268 Abs. 1 HGB: with an appropriation the balance sheet ends in the Bilanzgewinn', () => {
  const c = testClient(db)
  post(db, c.id, [open('1200', 40_000, 'S'), open('0800', 25_000, 'H'), open('0860', 15_000, 'H')])
  post(db, c.id, [book('1200', '8200', 9_000, undefined, plain), book('0860', '2860', 15_000, '2026-12-31'), book('2499', '0855', 4_000, '2026-12-31')])
  const s = statement(db, c.id)
  balanced(s)
  expect(position(s, 'passiva.A.V')).toBeUndefined()
  expect(position(s, 'passiva.A.BG')).toMatchObject({ amount: eur(20_000), label: 'Bilanzgewinn' })
  expect(position(s, 'passiva.A.III.4')?.amount).toBe(eur(4_000))
  expect(position(s, 'guv.17')?.amount).toBe(eur(9_000))
  expect(position(s, 'guv.verwendung')?.amount).toBe(eur(11_000))
  expect(position(s, 'guv.bilanzgewinn')?.amount).toBe(eur(20_000))
})

test('§ 158 Abs. 1 AktG: profit brought forward leads to the same Bilanzgewinn in both statements', () => {
  const c = testClient(db, { legalForm: 'ag' })
  post(db, c.id, [open('1200', 65_000, 'S'), open('0800', 50_000, 'H'), open('0860', 15_000, 'H')])
  post(db, c.id, [book('1200', '8200', 9_000, undefined, plain), book('2499', '0855', 4_000, '2026-12-31')])
  const s = statement(db, c.id)
  balanced(s)
  // 9,000 of the year, 15,000 brought forward, 4,000 into reserves.
  expect(position(s, 'passiva.A.BG')?.amount).toBe(eur(20_000))
  expect(position(s, 'guv.verwendung.1')?.amount).toBe(eur(15_000))
  expect(position(s, 'guv.bilanzgewinn')?.amount).toBe(eur(20_000))
})

test('§§ 266 Abs. 1, 275 Abs. 5, 276 HGB: smaller companies see fewer rows with the same sums', () => {
  const c = testClient(db)
  post(db, c.id, [open('1200', 30_000, 'S'), open('0800', 25_000, 'H'), open('0650', 5_000, 'H')])
  post(db, c.id, [book('10001', '8400', 11_900), book('3400', '1200', 1_190), book('4120', '1200', 3_000), book('4130', '1200', 600), book('2120', '1200', 50), book('2700', '1200', 20, undefined, { side: 'H' })])
  const full = statement(db, c.id)
  for (const size of ['mittel', 'klein', 'kleinst'] as const) {
    const s = statement(db, c.id, { size })
    balanced(s)
    expect(s.total).toEqual(full.total)
    const last = s.guv.at(-1)!
    expect(last.amount).toBe(full.profit)
  }
  const micro = statement(db, c.id, { size: 'kleinst' })
  expect(micro.aktiva.every((n) => n.children.length === 0)).toBe(true)
  expect(micro.guv.map((n) => n.id)).toEqual(['kst.1', 'kst.2', 'kst.3', 'kst.4', 'kst.6', 'kst.8'])
  expect(flatten(statement(db, c.id, { size: 'klein' }).passiva).some((r) => /^\d/.test(r.node.no))).toBe(false)
  const gross = statement(db, c.id, { size: 'klein', grossResult: true })
  expect(gross.guv[0]).toMatchObject({ label: 'Rohergebnis', amount: eur(9_020) })
  expect(gross.guv.at(-1)?.amount).toBe(full.profit)
  expect(sum(gross.guv[0]!.accounts.map((a) => a.amount))).toBe(eur(9_020))
})

test('§ 275 Abs. 3 HGB: cost of sales format by cost centre, then by kind of cost', () => {
  const c = testClient(db)
  saveClientSetting(db, c.id, 'ukv', { rows: { material: 'ukv.2', personal: 'ukv.2', raum: 'ukv.5' }, cost1: { V: 'ukv.4' } })
  post(db, c.id, [book('1200', '8200', 10_000, undefined, plain), book('3200', '1200', 2_000), book('4120', '1200', 3_000), book('4120', '1200', 1_000, undefined, { cost1: 'V' }), book('4210', '1200', 500), book('4900', '1200', 100), book('2120', '1200', 40)])
  const gkv = statement(db, c.id)
  const ukv = statement(db, c.id, { method: 'ukv' })
  expect(['2', '3', '4', '5', '7', '12', '16'].map((n) => position(ukv, `ukv.${n}`)?.amount)).toEqual([eur(5_000), eur(5_000), eur(1_000), eur(500), eur(100), eur(40), eur(3_360)])
  expect(ukv.guv.at(-1)?.amount).toBe(gkv.guv.at(-1)!.amount)
})

test('§ 268 Abs. 5 HGB: remaining terms; accounts without a position are named', () => {
  const c = testClient(db)
  post(db, c.id, [book('1200', '0650', 5_000), book('1200', '0640', 3_000), book('1200', '0631', 1_000), book('1200', '9000', 77)])
  const s = statement(db, c.id)
  expect(s.terms).toMatchObject([{ id: 'passiva.C.2', total: eur(9_000), short: eur(1_000), long: eur(8_000), over5: eur(5_000) }])
  expect(s.difference).toBe(eur(77))
  expect(s.unassigned).toMatchObject([{ nr: '9000', amount: eur(-77) }])
  expect(s.notes.join()).toContain('9000')
})

test('interim report: figures up to the day, last year up to the same day', () => {
  const c = testClient(db, { fiscalYearStart: '2025-01-01' })
  addFiscalYear(db, c.id, '2026-01-01')
  post(db, c.id, [book('1200', '8200', 100, '2025-02-01', plain), book('1200', '8200', 900, '2025-10-01', plain), book('1200', '8200', 40, '2026-02-28', plain), book('1200', '8200', 60, '2026-07-01', plain)])
  const s = statement(db, c.id, { to: '2026-06-30' })
  balanced(s)
  expect(position(s, 'guv.1')).toMatchObject({ amount: eur(40), previous: eur(100) })
  expect(position(s, 'passiva.A.V')).toMatchObject({ amount: eur(40), previous: eur(1_000), label: 'Überschuss des Zeitraums' })
  expect(() => statement(db, c.id, { to: '2027-01-01' })).toThrow('Stichtag')
})

test('books: an entry only for the tax balance sheet stays out of the commercial one', () => {
  const c = testClient(db)
  post(db, c.id, [book('1200', '8200', 100, undefined, plain), book('4830', '0410', 30, '2026-12-31', { book: 'tax' })])
  expect(statement(db, c.id).profit).toBe(eur(100))
  expect(statement(db, c.id, { book: 'tax' }).profit).toBe(eur(70))
})
