import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test'
import { validate } from '../../src/core/einvoice/validate.ts'
import type { Client } from '../../src/server/module.ts'
import { balances, post } from '../../src/server/modules/ledger/service.ts'
import { fiscalYears } from '../../src/server/modules/clients/index.ts'
import { vatOf } from '../../src/server/modules/vat/service.ts'
import { testClient, type World, world } from '../helpers.ts'
import { signIn } from '../hr/helpers.ts'

let w: World
let c: Client
let customer: number
const master = { street: 'Industriestraße 8', zip: '74523', city: 'Schwäbisch Hall', taxNumber: '84/081/50815', vatId: 'DE811128135', contact: 'Jonas Brandt', phone: '0791 5550210', email: 'buero@brandt.example', iban: 'DE02120300000000202051' }
const call = <T = any>(name: string, input = {}, clientId = c.id) => w.call<T>(`invoicing.${name}`, { clientId, ...input })
const at = (day: string) => void setSystemTime(new Date(`${day}T10:00:00Z`))
const advance = (name: string, more: Record<string, unknown>) => ({ kind: 'advance', name, ...more })
const save = async (instalments: Record<string, unknown>[], more: Record<string, unknown> = {}, id?: number) =>
  (await call('saveProject', { id, project: { name: 'Umbau Empfang', partnerId: customer, billable: false }, plan: { price: 1_000_000, rate: 19, orderId: null, instalments, ...more } })).id as number
const plan = (id: number) => call('projectPlan', { id })
const doc = async (id: number) => (await call('get', { id })).doc
/** Writes the invoice of the nth instalment and finishes it. */
const issue = async (project: number, n: number) => {
  const { id } = await call('billInstalment', { id: (await plan(project)).instalments[n].id })
  return call<{ id: number; number: string }>('finalize', { id })
}
/** On the day it comes in. */
const pay = (amount: number, date: string, doc1: string) => (at(date), post(w.db, c.id, [{ date, amount, side: 'S', account: '1200', contra: '10000', doc1 }], { origin: 'bank' }))
const vat = (month: string) => vatOf(w.db, c, month).payable

beforeEach(async () => {
  w = await world()
  c = testClient(w.db, master)
  customer = (await call('saveCustomer', { customer: { name: 'Hotel Adler KG', street: 'Marktplatz 11', zip: '74523', city: 'Schwäbisch Hall', email: 'einkauf@adler.example', termDays: 14 } })).id
  at('2026-10-20')
})
afterEach(() => void setSystemTime())

describe('Zahlungsplan zum Festpreis', () => {
  // § 14 Abs. 5 Satz 2 UStG: the final invoice takes off what was received and the tax on it. 10,000.00 + 1,900.00.
  test('Abschlag nach Datum, Teilrechnung nach Meilenstein, Schlussrechnung zieht nur den Abschlag ab', async () => {
    const id = await save([advance('Bei Auftrag', { percent: 30, due: '2026-11-01' }), { kind: 'part', name: 'Theke, geliefert und abgenommen', amount: 200_000, milestone: true }])
    expect(await plan(id)).toMatchObject({ price: 1_000_000, planned: 500_000, rest: 500_000, order: null, instalments: [{ value: 300_000, state: 'later' }, { value: 200_000, state: 'later' }], final: null })
    expect(await call('dueInstalments', { until: '2026-10-31' })).toEqual([])
    at('2026-11-02')
    expect(await call('dueInstalments', { until: '2026-11-02' })).toMatchObject([{ projectId: id, name: 'Bei Auftrag', value: 300_000 }])

    const first = await issue(id, 0)
    expect(await doc(first.id)).toMatchObject({ kind: 'advance', net: 300_000, tax: 57_000, gross: 357_000, dueDate: '2026-11-16', lines: [{ name: '1. Abschlag 30 % zum Auftrag AB-2026-0001', details: 'Bei Auftrag' }] })
    pay(357_000, '2026-11-15', first.number)
    expect((await plan(id)).instalments[0]).toMatchObject({ state: 'paid', doc: { number: 'RE-2026-0001' } })
    await expect(call('billInstalment', { id: (await plan(id)).instalments[0].id })).rejects.toThrow('RE-2026-0001')

    // A part of the work with its own price is taxed when it is done (§ 13 Abs. 1 Nr. 1 Buchst. a Satz 2 und 3 UStG), paid or not.
    at('2026-12-03')
    const part = await issue(id, 1)
    expect(await doc(part.id)).toMatchObject({ kind: 'invoice', title: 'Teilrechnung', net: 200_000, tax: 38_000, deliveryDate: '2026-12-03', prepaid: 0 })

    at('2026-12-20')
    const final = await call('billFinal', { projectId: id })
    const issued = await call('finalize', { id: final.id })
    expect(await doc(final.id)).toMatchObject({ kind: 'final', net: 800_000, tax: 152_000, gross: 952_000, prepaid: 357_000, advances: [{ number: first.number, gross: 357_000, taxes: [{ rate: 19, basis: 300_000, amount: 57_000 }] }] })
    pay(595_000, '2026-12-21', issued.number)
    expect([vat('2026-11'), vat('2026-12')]).toEqual([57_000, 133_000])
    const year = fiscalYears(w.db, c.id)[0]!
    expect(balances(w.db, c.id, year, { book: 'hgb' }).get('8400')?.balance).toBe(-1_000_000)
    expect(await plan(id)).toMatchObject({ final: { number: issued.number, state: 'paid' } })
    expect((await call('projects')).find((p: any) => p.id === id)).toMatchObject({ value: 1_000_000, billed: 1_000_000 })
  })

  test('die Schlussrechnung als XRechnung nennt Abschlag und Rest (BT-113, BT-115, BG-3)', async () => {
    await call('saveCustomer', { id: customer, customer: { name: 'Stadt Musterstadt', street: 'Markt 1', zip: '74523', city: 'Schwäbisch Hall', email: 'amt@stadt.example', format: 'xrechnung', buyerReference: '04011000-12345-34' } })
    const id = await save([advance('Bei Auftrag', { percent: 30, due: '2026-10-20' })])
    const first = await issue(id, 0)
    pay(357_000, '2026-11-15', first.number)
    const { id: final } = await call('billFinal', { projectId: id })
    await call('finalize', { id: final })
    const xml = await (await w.fetch(`invoicing/${c.id}/${final}/xml`)).text()
    expect(validate(xml).filter((f) => f.severity !== 'info')).toEqual([])
    expect(xml).toMatch(/<ram:TotalPrepaidAmount[^>]*>3570\.00</)
    expect(xml).toMatch(/<ram:DuePayableAmount[^>]*>8330\.00</)
    expect(xml).toContain(`<ram:IssuerAssignedID>${first.number}<`)
  })

  test('jeder Schritt braucht nur einen Klick, zweimal klicken schreibt keine zweite Rechnung', async () => {
    const id = await save([advance('Bei Auftrag', { percent: 50, due: '2026-10-20' })])
    const [{ id: row }] = (await plan(id)).instalments
    const { id: draft } = await call('billInstalment', { id: row })
    expect((await plan(id)).order).toMatchObject({ number: 'AB-2026-0001' })
    await expect(call('billInstalment', { id: row })).rejects.toThrow('Rechnungsentwurf')
    await expect(call('billFinal', { projectId: id })).rejects.toThrow('Entwurf')
    await call('remove', { id: draft })
    expect((await plan(id)).instalments[0]).toMatchObject({ state: 'due', doc: null })
    const { id: again } = await issue(id, 0)
    await call('cancel', { id: again, date: '2026-10-21' })
    expect((await plan(id)).instalments[0]).toMatchObject({ state: 'due', doc: null })
    expect(w.db.value("SELECT COUNT(*) FROM salesDocs WHERE clientId = ? AND kind = 'order'", [c.id])).toBe(1)
  })

  test('drei Drittel und ein krummer Preis: der Rest steht auf den Cent in der Schlussrechnung', async () => {
    const id = await save([1, 2].map((n) => ({ kind: 'part', name: `Abschnitt ${n}`, amount: 333_333, due: '2026-10-20' })), { price: 1_000_001 })
    for (const n of [0, 1]) await issue(id, n)
    const { id: final } = await call('billFinal', { projectId: id })
    expect(await doc(final)).toMatchObject({ net: 333_335, prepaid: 0, lines: [{ name: 'Umbau Empfang', quantity: 1 }] })
  })

  test('der Plan darf den Preis nicht übersteigen und nicht ohne Betrag oder Termin sein', async () => {
    await expect(save([advance('A', { percent: 60, due: '2026-10-20' }), { kind: 'part', name: 'B', amount: 400_001, milestone: true }])).rejects.toThrow('0,01')
    await expect(save([advance('A', { due: '2026-10-20' })])).rejects.toThrow('Anteil')
    await expect(save([advance('A', { percent: 10 })])).rejects.toThrow('Datum')
  })

  test('was berechnet ist, bleibt: Preis und berechnete Raten sind fest, offene lassen sich ändern', async () => {
    const id = await save([advance('Bei Auftrag', { percent: 30, due: '2026-10-20' }), advance('Rohbau', { percent: 20, milestone: true })])
    await issue(id, 0)
    const [first, second] = (await plan(id)).instalments
    await expect(save([first, second], { price: 900_000 }, id)).rejects.toThrow('AB-2026-0001')
    await expect(save([{ ...first, percent: 20 }, second], {}, id)).rejects.toThrow('RE-2026-0001')
    await expect(save([second], {}, id)).rejects.toThrow('RE-2026-0001')
    await save([first, { ...second, percent: 40, name: 'Rohbau fertig' }, advance('Fenster', { amount: 100_000, due: '2026-12-01' })], {}, id)
    expect((await plan(id)).instalments).toMatchObject([{ id: first.id, state: 'open' }, { id: second.id, value: 400_000 }, { value: 100_000 }])
  })

  test('ein im Entwurf geänderter Betrag zählt im Plan', async () => {
    const id = await save([advance('Bei Auftrag', { percent: 30, due: '2026-10-20' })])
    const { id: draft } = await call('billInstalment', { id: (await plan(id)).instalments[0].id })
    const d = await doc(draft)
    await call('save', { id: draft, doc: { ...d, lines: [{ ...d.lines[0], unitPrice: 250_000 }] } })
    expect(await plan(id)).toMatchObject({ planned: 250_000, rest: 750_000, instalments: [{ value: 250_000 }] })
  })

  test('Meilenstein erreicht: die Rate wird fällig und behält den Tag', async () => {
    const id = await save([{ kind: 'part', name: 'Rohbau', amount: 100_000, milestone: true }])
    const [{ id: row }] = (await plan(id)).instalments
    await call('reachMilestone', { id: row, date: '2026-10-15' })
    expect(await call('dueInstalments', { until: '2026-10-20' })).toMatchObject([{ id: row, reachedAt: '2026-10-15' }])
    const { id: invoice } = await call('billInstalment', { id: row })
    expect((await doc(invoice)).deliveryDate).toBe('2026-10-15')
  })

  test('mit einem Auftrag, den es schon gibt: Preis und Positionen kommen von dort', async () => {
    const line = (name: string, unitPrice: number, rate = 19) => ({ name, quantity: 1, unit: 'LS', unitPrice, rate })
    const order = await call('save', { kind: 'order', doc: { date: '2026-10-01', partnerId: customer, lines: [line('Theke', 400_000), line('Regal', 600_000)] } })
    await call('finalize', { id: order.id })
    expect(await call('planOrders', { partnerId: customer })).toMatchObject([{ id: order.id, number: 'AB-2026-0001', price: 1_000_000, lines: [{ name: 'Theke', value: 400_000 }, { name: 'Regal', value: 600_000 }] }])
    const [theke] = (await call('planOrders', { partnerId: customer }))[0].lines
    const id = await save([advance('Bei Auftrag', { percent: 50, due: '2026-10-20' }), { kind: 'part', name: 'Theke', lineId: theke.id, milestone: true }], { price: 1, orderId: order.id })
    expect(await plan(id)).toMatchObject({ price: 1_000_000, instalments: [{ value: 500_000 }, { value: 400_000 }] })
    expect(await call('planOrders', { partnerId: customer })).toEqual([])
    const { id: part } = await call('billInstalment', { id: (await plan(id)).instalments[1].id })
    expect(await doc(part)).toMatchObject({ net: 400_000, lines: [{ name: 'Theke' }] })
    expect(w.db.value("SELECT COUNT(*) FROM salesDocs WHERE clientId = ? AND kind = 'order'", [c.id])).toBe(1)
  })

  test('offene Zeiten gehen auf Wunsch im Festpreis auf und werden nicht noch einmal berechnet', async () => {
    const id = (await call('saveProject', { project: { name: 'Umbau Empfang', partnerId: customer, rate: 8000 } })).id
    const worker = (await call('saveWorker', { name: 'Lena Hoff' })).id
    await call('saveWorkTime', { projectId: id, workerId: worker, date: '2026-10-19', minutes: 120 })
    await call('saveProject', { id, includeOpen: true, project: { name: 'Umbau Empfang', partnerId: customer, rate: 8000, billable: false }, plan: { price: 1_000_000, rate: 19, orderId: null, instalments: [] } })
    expect(await call('unbilled', { until: '2026-12-31' })).toEqual([])
    expect((await call('projects'))[0]).toMatchObject({ price: 1_000_000, value: 1_000_000, effort: 16_000 })
  })

  test('ein fremder Mandant kommt an keinen Plan, Lesen allein schreibt keine Rechnung', async () => {
    const id = await save([advance('Bei Auftrag', { percent: 30, due: '2026-10-20' })])
    const [{ id: row }] = (await plan(id)).instalments
    const other = testClient(w.db)
    await expect(call('projectPlan', { id }, other.id)).rejects.toThrow('gibt es nicht')
    await expect(call('billInstalment', { id: row }, other.id)).rejects.toThrow('gibt es nicht')
    await expect(call('billFinal', { projectId: id }, other.id)).rejects.toThrow('gibt es nicht')
    await expect(call('reachMilestone', { id: row, date: '2026-10-20' }, other.id)).rejects.toThrow('gibt es nicht')
    const reader = signIn(w, 'client', { client: c, perms: { auftrag: 'read' } })
    expect(await reader.call('invoicing.projectPlan', { clientId: c.id, id })).toMatchObject({ price: 1_000_000 })
    await expect(reader.call('invoicing.billInstalment', { clientId: c.id, id: row })).rejects.toThrow()
  })
})
