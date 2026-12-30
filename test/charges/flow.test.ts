import { beforeAll, describe, expect, test } from 'bun:test'
import type { Client } from '../../src/server/module.ts'
import { testClient, type World, world } from '../helpers.ts'

let w: World
let owner: Client
let other: Client
const euro = (n: number) => Math.round(n * 100)
const call = (name: string, input: object = {}) => w.call(`charges.${name}`, { clientId: owner.id, ...input })
const late = { kind: 'latePayment', amount: euro(6_180), due: '2026-07-10', filed: null, payments: [{ date: '2026-08-14', amount: euro(6_180) }], asOf: '2026-08-14', cash: false }

beforeAll(async () => {
  w = await world()
  owner = testClient(w.db, { name: 'Musterbau GmbH', taxNumber: '9198011310010', taxOffice: '2884' })
  other = testClient(w.db, { name: 'Fremde GmbH' })
})

describe('interest and surcharges', () => {
  test('calculate, compare with the notice, print, dispute and ask for remission', async () => {
    // Two started months, 1 % of 6,150 each.
    expect(await call('calculate', { input: late, assessedOn: '2026-10-06' })).toMatchObject({ amount: euro(123), label: 'Säumniszuschläge', objectionEnd: '2026-11-12' })
    const { id } = await call('save', { title: 'Umsatzsteuer Juni 2026', input: late, assessed: euro(184.5), assessedOn: '2026-10-06', note: 'Prüfen' })
    expect(await call('list')).toMatchObject([{ id, amount: euro(123), assessed: euro(184.5), difference: euro(61.5), letters: 0 }])

    const settlement = await call('draft', { id, letter: 'settlement' })
    expect(settlement.subject).toContain('Abrechnungsbescheid')
    expect(settlement.body).toContain('Angefordert sind 184,50')
    expect(settlement.body).toContain('123,00')
    await expect(call('draft', { id, letter: 'objection' })).rejects.toThrow('Abrechnungsbescheid')
    // AEAO zu § 240 Nr. 5 Buchst. c: half
    expect((await call('draft', { id, letter: 'remission', ground: 'insolvent' })).body).toContain('92,25')

    const open = await call('draft', { id, letter: 'remission', ground: 'other' })
    await expect(call('send', { id, letter: 'remission', ...open, channel: 'post', to: null })).rejects.toThrow('Begründung')
    const { documentId } = await call('send', { id, letter: 'settlement', ...settlement, channel: 'post', to: null })
    const { letters } = await call('get', { id })
    expect(letters).toMatchObject([{ kind: 'settlement', documentId }])
    expect(w.db.one<{ partner: string }>('SELECT partner FROM postItems WHERE documentId = ?', [documentId])!.partner).toBe('Finanzamt Schwäbisch Hall')
    const town = await call('send', { id, letter: 'settlement', ...settlement, channel: 'post', to: { name: 'Stadt Musterstadt, Steueramt', street: 'Am Markt 1', zip: '12345', city: 'Musterstadt' } })
    expect(w.db.one<{ partner: string }>('SELECT partner FROM postItems WHERE documentId = ?', [town.documentId])!.partner).toBe('Stadt Musterstadt, Steueramt')

    const pdf = new Uint8Array(await (await w.fetch(`charges/${owner.id}/${id}/report.pdf`)).arrayBuffer())
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-')
    await call('remove', { id })
    expect(await call('list')).toEqual([])
  })

  test('an objection carries the calculation; voluntary payments are waived (AEAO zu § 233a, Beispiel 14)', async () => {
    const input = { kind: 'full', taxYear: 2018, farming: false, prepayments: euro(13_000), payments: [{ date: '2018-12-10', amount: euro(13_000) }, { date: '2020-04-27', amount: euro(4_025) }], steps: [{ effective: '2020-12-11', target: euro(20_000), special: [] }] }
    const report = await call('calculate', { input })
    expect(report).toMatchObject({ amount: euro(84), waived: euro(42), label: 'Nachzahlungszinsen' })
    expect(report.groups[0].lines).toMatchObject([{ text: 'Nachzahlung', from: '2020-04-01', months: 8, base: euro(7_000), rate: 15, cents: euro(84) }])
    const { id } = await call('save', { title: 'Einkommensteuer 2018', input, assessed: euro(280), assessedOn: '2020-12-08', note: null })
    const objection = await call('draft', { id, letter: 'objection' })
    expect(objection.body).toContain('Festgesetzt sind 280,00')
    expect(objection.body).toContain('auf 84,00')
    expect((await call('draft', { id, letter: 'remission', ground: 'voluntary' })).body).toContain('42,00')
  })

  test('every kind gives a report; the monthly return has no figure', async () => {
    const paid = [{ date: '2024-08-10', amount: euro(10_000) }]
    const inputs = [
      { kind: 'deferral', due: '2024-03-10', instalments: paid, credited: 0 }, { kind: 'evasion', start: '2022-03-10', instalments: paid, credited: 0 },
      { kind: 'litigation', pending: '2024-02-01', refunded: '2024-09-30', payments: [{ date: '2023-05-02', amount: euro(10_000) }], credited: 0 },
      { kind: 'suspension', amount: euro(10_000), objection: '2020-01-15', due: '2020-02-03', effectiveFrom: null, end: '2021-02-20', credited: 0 },
    ]
    const reports = await Promise.all(inputs.map((input) => call('calculate', { input })))
    // 12.3. to 12.8.2024 (the 10th is a Saturday): 5 months; 10.3.2022 to 10.8.2024: 29 months; 1.2. to 30.9.2024: 8 months; 3.2.2020 to 20.2.2021: 12 months
    expect(reports.map((r) => r.amount)).toEqual([euro(250), euro(1_450), euro(-400), euro(600)])
    expect(reports[3].notes.join()).toContain('1 BvL 8/24')
    const fee = { kind: 'lateFee', of: 'periodic', taxYear: 2026, advised: true, farming: false, due: '2026-11-10', ordered: null, extended: null, requested: null, filed: '2026-12-20', effective: null, tax: euro(9_000), credited: 0, income: 0 }
    expect(await call('calculate', { input: fee })).toMatchObject({ amount: null })
  })

  test('another client sees and changes nothing', async () => {
    const { id } = await call('save', { title: '', input: late, assessed: null, assessedOn: null, note: null })
    const foreign = (name: string, input: object) => w.call(`charges.${name}`, { clientId: other.id, ...input })
    for (const attempt of [foreign('get', { id }), foreign('remove', { id }), foreign('draft', { id, letter: 'remission' }), foreign('save', { id, title: 'X', input: late, assessed: null, assessedOn: null, note: null }), foreign('send', { id, letter: 'remission', subject: 'Antrag', body: 'Bitte erlassen Sie.', channel: 'post', to: null })]) await expect(attempt).rejects.toThrow('gibt es nicht')
    expect((await w.fetch(`charges/${other.id}/${id}/report.pdf`)).status).toBe(404)
    expect(await foreign('list', {})).toEqual([])
  })
})
