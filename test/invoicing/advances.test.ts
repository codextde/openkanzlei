import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { type FiscalYear, fiscalYears } from '../../src/server/modules/clients/index.ts'
import { bookHelper, helperView } from '../../src/server/modules/closing/helpers/index.ts'
import { carryForward } from '../../src/server/modules/closing/service.ts'
import { closingStatement } from '../../src/server/modules/closing/statement.ts'
import { balances, commitBatch, post, reverseEntry } from '../../src/server/modules/ledger/service.ts'
import { pendingTax } from '../../src/server/modules/opos/accounts.ts'
import { eur } from '../../src/server/modules/reports/cashBasis.ts'
import { vatOf } from '../../src/server/modules/vat/service.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
beforeAll(async () => void (w = await world()))

const master = { street: 'Industriestraße 8', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '84/081/50815', vatId: 'DE811128135', contact: 'Jonas Brandt', phone: '0791 5550210', email: 'buero@brandt.example', iban: 'DE02120300000000202051' }
const accounts = {
  skr03: { bank: '1200', clearing: '1593', received: '1718', due: '1776', pending: '1766', contra: '1498' },
  skr04: { bank: '1800', clearing: '1495', received: '3272', due: '3806', pending: '3816', contra: '1258' },
} as const
const item = (name: string, unitPrice: number, rate = 19) => ({ name, quantity: 1, unit: 'H87', unitPrice, rate })

/** An order over 10,000.00 net with a down payment invoice of 30 %, dated 1 November. */
async function site(chart: 'skr03' | 'skr04', vatMethod: 'ist' | 'soll', lines = [item('Treppe', 1_000_000)], more: Parameters<typeof testClient>[1] = {}) {
  const c: Client = testClient(w.db, { ...master, chart, vatMethod, ...more })
  const nr = accounts[chart]
  const call = <T = any>(name: string, input = {}) => w.call<T>(`invoicing.${name}`, { clientId: c.id, ...input })
  const partnerId = (await call('saveCustomer', { customer: { name: 'Hotel Adler KG', street: 'Marktplatz 11', zip: '74523', city: 'Schwäbisch Hall', email: 'einkauf@adler.example', termDays: 14 } })).id
  const finish = async (id: number, date: string) => {
    const { doc } = await call('get', { id })
    await call('save', { id, doc: { ...doc, date, dueDate: date, deliveryDate: doc.kind === 'advance' ? null : date } })
    return call<{ id: number; number: string }>('finalize', { id })
  }
  const order = await call('save', { kind: 'order', doc: { date: '2026-10-20', partnerId, lines } })
  await call('finalize', { id: order.id })
  const advance = await finish((await call('createFrom', { ids: [order.id], kind: 'advance', percent: 30 })).id, '2026-11-01')
  const year = (name = '2026'): FiscalYear => fiscalYears(w.db, c.id).find((y) => y.name === name)!
  return {
    c, nr, call, advance, year, orderId: order.id,
    pay: (amount: number, date: string, doc1 = advance.number) => post(w.db, c.id, [{ date, amount, side: 'S', account: nr.bank, contra: '10000', doc1 }], { origin: 'bank' })[0]!,
    final: async (date: string) => finish((await call('createFrom', { ids: [order.id], kind: 'final' })).id, date),
    /** Kz 81 and Kz 83 of the advance return of a month. */
    vat: (month: string) => {
      const { values, payable } = vatOf(w.db, c, month)
      return { base: values['81'] ?? 0, payable }
    },
    balance: (account: string, name = '2026') => balances(w.db, c.id, year(name), { book: 'hgb' }).get(account)?.balance ?? 0,
    pending: () => pendingTax(w.db, c, '2026-12-31'),
    items: (account: string) => w.db.value<number>('SELECT COUNT(*) FROM opItems WHERE clientId = ? AND account = ?', [c.id, account]),
  }
}

describe('Umsatzsteuer auf Anzahlungen', () => {
  for (const chart of ['skr03', 'skr04'] as const) {
    for (const method of ['ist', 'soll'] as const) {
      // § 13 Abs. 1 Nr. 1 Buchst. a Satz 4 UStG (Soll) and Buchst. b with § 20 UStG (Ist): 3,570.00 / 1.19 = 3,000.00 + 570.00
      test(`${chart}, ${method}: 570,00 € mit dem Geld im November, 1.330,00 € danach, zusammen 1.900,00 €`, async () => {
        const s = await site(chart, method)
        expect(s.vat('2026-11')).toEqual({ base: 0, payable: 0 })
        s.pay(357_000, '2026-11-15')
        expect(s.vat('2026-11')).toEqual({ base: 300_000, payable: 57_000 })
        expect([s.balance(s.nr.received), s.balance(s.nr.due), s.balance(s.nr.pending), s.balance(s.nr.clearing)]).toEqual([-300_000, -57_000, 0, 0])
        const { number } = await s.final('2026-12-05')
        expect(s.vat('2026-12').payable).toBe(method === 'ist' ? 0 : 133_000)
        expect(s.balance(s.nr.pending)).toBe(method === 'ist' ? -133_000 : 0)
        s.pay(833_000, '2026-12-20', number)
        expect([s.vat('2026-11'), s.vat('2026-12')]).toEqual([{ base: 300_000, payable: 57_000 }, { base: 700_000, payable: 133_000 }])
        expect([s.balance(s.nr.due), s.balance(s.nr.pending), s.balance(s.nr.received), s.balance('10000')]).toEqual([-190_000, 0, 0, 0])
        // Nothing waits a second time in the open items.
        expect(s.items(s.nr.clearing)).toBe(0)
        expect(s.pending()).toEqual(method === 'ist' ? { ledger: 0, items: 0 } : null)
      })
    }
  }

  test('Teilzahlung: jede Zahlung bringt ihren Anteil in ihren Monat', async () => {
    const s = await site('skr03', 'ist')
    s.pay(119_000, '2026-11-15')
    s.pay(238_000, '2026-12-03')
    expect([s.vat('2026-11').payable, s.vat('2026-12').payable, s.balance('1766')]).toEqual([19_000, 38_000, 0])
  })

  for (const profitMethod of ['bilanz', 'euer'] as const) test(`zwei Steuersätze, ${profitMethod}: die Schlussrechnung lässt nichts vorzeitig fällig werden`, async () => {
    const s = await site('skr03', 'ist', [item('Treppe', 1_000_000), item('Fachbuch', 1_000_000, 7)], { profitMethod })
    s.pay(678_000, '2026-11-15')
    expect([s.balance('1776'), s.balance('1771')]).toEqual([-57_000, -21_000])
    const { number } = await s.final('2026-12-05')
    expect([s.balance('1776'), s.balance('1771')]).toEqual([-57_000, -21_000])
    s.pay(1_582_000, '2026-12-20', number)
    expect([s.balance('1776'), s.balance('1771'), s.balance('1766'), s.balance('1761')]).toEqual([-190_000, -70_000, 0, 0])
  })

  for (const method of ['ist', 'soll'] as const) {
    test(`${method}: das Storno der Abschlagsrechnung nimmt die Steuer im Monat des Stornos zurück`, async () => {
      const s = await site('skr04', method)
      s.pay(357_000, '2026-11-15')
      await s.call('cancel', { id: s.advance.id, date: '2026-12-02' })
      expect([s.vat('2026-11').payable, s.vat('2026-12').payable]).toEqual([57_000, -57_000])
      expect([s.balance('3272'), s.balance('3806'), s.balance('3816'), s.balance('1495'), s.balance('10000')]).toEqual([0, 0, 0, 0, -357_000])
      expect(s.pending()).toEqual(method === 'ist' ? { ledger: 0, items: 0 } : null)
    })
    test(`${method}: eine stornierte Zahlung nimmt die Steuer mit`, async () => {
      const s = await site('skr03', method)
      const id = s.pay(357_000, '2026-11-15')
      for (const { id: batch } of w.db.all<{ id: number }>("SELECT id FROM batches WHERE clientId = ? AND status = 'open'", [s.c.id])) commitBatch(w.db, s.c.id, batch)
      reverseEntry(w.db, s.c.id, id, { date: '2026-12-01' })
      expect([s.vat('2026-11').payable, s.vat('2026-12').payable]).toEqual([57_000, -57_000])
      expect([s.balance('1718'), s.balance('1776'), s.balance('1766'), s.balance('1593'), s.balance('10000')]).toEqual([0, 0, 0, -357_000, 357_000])
    })
  }
})

describe('Schlussrechnung: jeder Euro Steuer genau einmal, im richtigen Monat', () => {
  for (const method of ['ist', 'soll'] as const) {
    test(`${method}: eine Teilzahlung auf den Rest`, async () => {
      const s = await site('skr03', method)
      s.pay(357_000, '2026-11-15')
      const { number } = await s.final('2026-12-05')
      s.pay(416_500, '2026-12-20', number)
      // Half of the rest: 665.00 of 1,330.00
      expect([s.balance('1776'), s.balance('1766')]).toEqual(method === 'ist' ? [-123_500, -66_500] : [-190_000, 0])
    })
    test(`${method}: storniert und neu geschrieben`, async () => {
      const s = await site('skr03', method)
      s.pay(357_000, '2026-11-15')
      const first = await s.final('2026-12-05')
      await s.call('cancel', { id: first.id, date: '2026-12-06' })
      expect([s.balance('1718'), s.balance('1776'), s.balance('1766'), s.balance('8400'), s.balance('10000')]).toEqual([-300_000, -57_000, 0, 0, 0])
      const { number } = await s.final('2026-12-07')
      s.pay(833_000, '2026-12-20', number)
      expect([s.vat('2026-11').payable, s.vat('2026-12').payable]).toEqual([57_000, 133_000])
      expect([s.balance('1718'), s.balance('1776'), s.balance('1766'), s.balance('8400'), s.balance('10000')]).toEqual([0, -190_000, 0, -1_000_000, 0])
      expect(s.pending()).toEqual(method === 'ist' ? { ledger: 0, items: 0 } : null)
    })
    test(`${method}: ein zu viel bezahlter Abschlag wird nicht zweimal versteuert`, async () => {
      const s = await site('skr03', method)
      s.pay(400_000, '2026-11-15')
      const { number } = await s.final('2026-12-05')
      s.pay(790_000, '2026-12-20', number)
      // The surplus of 430.00 stays with the customer until somebody uses it for the rest.
      const ids = w.db.all<{ id: number; rest: number }>("SELECT id, rest FROM opItems WHERE clientId = ? AND account = '10000' AND rest <> 0 ORDER BY rest", [s.c.id])
      expect(ids.map((i) => i.rest)).toEqual([-43_000, 43_000])
      await w.call('opos.clear', { clientId: s.c.id, account: '10000', ids: ids.map((i) => i.id), date: '2026-12-20', difference: 'open' })
      expect([s.balance('1718'), s.balance('1593'), s.balance('1776'), s.balance('8400'), s.balance('10000')]).toEqual([0, 0, -190_000, -1_000_000, 0])
    })
    test(`${method}: in zwei Raten zu viel bezahlt, der Rest erstattet`, async () => {
      const s = await site('skr03', method)
      s.pay(300_000, '2026-11-15')
      s.pay(100_000, '2026-11-20')
      post(w.db, s.c.id, [{ date: '2026-11-25', amount: 43_000, side: 'S', account: '10000', contra: '1200', doc1: s.advance.number }], { origin: 'bank' })
      expect([s.balance('1718'), s.balance('1593'), s.balance('1776'), s.balance('10000')]).toEqual([-300_000, 0, -57_000, 0])
    })
    test(`${method}: eine Zahlung ohne Rechnungsnummer zählt in ihrem Monat, sobald sie zugeordnet ist`, async () => {
      const s = await site('skr03', method)
      const booked = () => [s.vat('2026-11').payable, s.balance('1718'), s.balance('1593'), s.balance('1776')]
      // Another open invoice of the customer: the program does not guess.
      post(w.db, s.c.id, [{ date: '2026-11-02', amount: 50_000, side: 'S', account: '10000', contra: '8100', doc1: 'ALT-1' }])
      s.pay(357_100, '2026-11-15', '')
      const items = w.db.all<{ id: number; rest: number }>("SELECT id, rest FROM opItems WHERE clientId = ? AND account = '10000' AND rest IN (357000, -357100)", [s.c.id])
      expect(items).toHaveLength(2)
      expect(booked()).toEqual([0, 0, -357_000, 0])
      await w.call('opos.clear', { clientId: s.c.id, account: '10000', ids: items.map((i) => i.id), date: '2026-12-10', difference: 'open' })
      expect(booked()).toEqual([57_000, -300_000, 0, -57_000])
      // Taken apart again: nothing was received for it.
      await w.call('opos.unclear', { clientId: s.c.id, matchId: w.db.value('SELECT MAX(id) FROM opMatches WHERE clientId = ?', [s.c.id]) })
      expect(booked()).toEqual([0, 0, -357_000, 0])
    })
    test(`${method}: eine ausgebuchte Abschlagsrechnung ist kein Geldeingang`, async () => {
      const s = await site('skr03', method)
      post(w.db, s.c.id, [{ date: '2026-12-10', amount: 7000, side: 'H', account: '10000', contra: '4900', doc1: s.advance.number }])
      expect([s.balance('1718'), s.balance('1776')]).toEqual([0, 0])
    })
    test(`${method}, Einnahmenüberschussrechnung: vor der Zahlung ist keine Steuer fällig`, async () => {
      const s = await site('skr03', method, undefined, { profitMethod: 'euer', legalForm: 'einzelunternehmen' })
      expect(s.vat('2026-11').payable).toBe(0)
      s.pay(357_000, '2026-12-03')
      expect([s.vat('2026-11').payable, s.vat('2026-12').payable]).toEqual([0, 57_000])
      // On a cash basis the money is income: 3,000.00 net and the tax with it, the final invoice adds only what is paid of it.
      expect([s.balance('8400'), s.balance('1593'), s.balance('1718')]).toEqual([-300_000, 0, 0])
      const income = () => eur(w.db, s.c.id, s.year()).income
      expect(income()).toBe(357_000)
      const { number } = await s.final('2026-12-10')
      expect(income()).toBe(357_000)
      s.pay(833_000, '2026-12-20', number)
      expect([income(), s.balance('8400'), s.balance('1776'), s.vat('2026-12').payable]).toEqual([1_190_000, -1_000_000, -190_000, 190_000])
    })
  }
})

describe('unbezahlte Abschlagsrechnung in der Bilanz (§ 252 Abs. 1 Nr. 4 HGB)', () => {
  for (const chart of ['skr03', 'skr04'] as const) {
    test(`${chart}: schwebendes Geschäft, weder Forderung noch Verbindlichkeit`, async () => {
      const s = await site(chart, 'soll')
      const position = (id: string) => {
        const find = (nodes: { id: string; amount: number; children: any[] }[]): number => nodes.reduce((t, n) => t + (n.id === id ? n.amount : find(n.children)), 0)
        const { aktiva, passiva } = closingStatement(w.db, s.c, s.year(), { size: 'gross' })
        return find([...aktiva, ...passiva] as never)
      }
      s.pay(100_000, '2026-12-10')
      expect([position('aktiva.B.II.1'), position('passiva.C.8')]).toEqual([257_000, 257_000 + position('passiva.C.8.st')])
      expect(bookHelper(w.db, s.c, s.year(), 'advances', null)).toBe(1)
      expect([position('aktiva.B.II.1'), position('passiva.C.8')]).toEqual([0, position('passiva.C.8.st')])
      expect([s.balance('10000'), s.balance(s.nr.clearing), s.balance(s.nr.contra)]).toEqual([257_000, 0, -257_000])
      expect([bookHelper(w.db, s.c, s.year(), 'advances', null), helperView(w.db, s.c, s.year(), 'advances').state]).toEqual([0, 'booked'])
      // The customer still owes it: open items stay as they are.
      expect((await s.call('get', { id: s.advance.id })).payment.open).toBe(257_000)
    })
  }

  test('Folgejahr: nach der Zahlung löst sich die Verrechnung auf', async () => {
    const s = await site('skr03', 'ist')
    bookHelper(w.db, s.c, s.year(), 'advances', null)
    carryForward(w.db, s.c.id, s.year().id)
    bookHelper(w.db, s.c, s.year('2027'), 'advances', null)
    expect([s.balance('1593', '2027'), s.balance('1498', '2027')]).toEqual([0, -357_000])
    s.pay(357_000, '2027-01-10')
    expect(s.vat('2027-01')).toEqual({ base: 300_000, payable: 57_000 })
    bookHelper(w.db, s.c, s.year('2027'), 'advances', null)
    expect([s.balance('1593', '2027'), s.balance('1498', '2027'), s.balance('10000', '2027'), s.balance('1718', '2027')]).toEqual([0, 0, 0, -300_000])
  })
})
