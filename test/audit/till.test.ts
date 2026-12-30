import { beforeEach, describe, expect, test } from 'bun:test'
import { byOperator, type DrawerDay, drawerFindings, lateVoids, oddOperators, type Receipt } from '../../src/core/audit/till.ts'
import { addDays } from '../../src/core/dates.ts'
import { openDsfinvk } from '../../src/core/cash/dsfinvk.ts'
import type { TillReceipt } from '../../src/core/cash/export.ts'
import { writeDsfinvk } from '../../src/core/cash/write.ts'
import type { Client } from '../../src/server/module.ts'
import { archiveExport } from '../../src/server/modules/cash/archive.ts'
import { saveDocument } from '../../src/server/modules/files/service.ts'
import { post } from '../../src/server/modules/ledger/service.ts'
import { sale, till } from '../cash/tills.ts'
import { testClient, type World, world } from '../helpers.ts'

const receipt = (more: Partial<Receipt> = {}): Receipt => ({ type: 'Beleg', operator: 'Marta', gross: 1000, cash: 1000, discount: 0, void: false, voids: null, start: '2026-12-01T09:00:00', end: '2026-12-01T09:01:00', ...more })

describe('receipts person by person', () => {
  test('sales, voids, discounts, zero receipts and training are kept apart', () => {
    const { operators, hours, sales } = byOperator([receipt(), receipt({ gross: 500, discount: 500 }), receipt({ gross: 0 }), receipt({ gross: -1000, voids: 'x' }), receipt({ type: 'AVBelegabbruch', gross: 700 }), receipt({ operator: '', type: 'AVTraining' }), receipt({ operator: 'Ben', start: '2026-12-01T23:10:00' })])
    expect(operators).toEqual([
      { operator: 'Marta', receipts: 3, gross: 500, voids: 2, voidGross: 1700, discounts: 500, zero: 1, training: 0 }, { operator: 'Ben', receipts: 1, gross: 1000, voids: 0, voidGross: 0, discounts: 0, zero: 0, training: 0 },
      { operator: 'Ohne Bediener', receipts: 0, gross: 0, voids: 0, voidGross: 0, discounts: 0, zero: 0, training: 1 },
    ])
    expect(hours).toEqual([{ hour: 9, receipts: 3, gross: 1500 }, { hour: 23, receipts: 1, gross: 1000 }])
    expect(sales).toBe(4)
  })
  test('three times as many voids as the others stand out, four voids do not', () => {
    const row = (operator: string, receipts: number, voids: number) => ({ operator, receipts, voids, gross: 0, voidGross: 0, discounts: 0, zero: 0, training: 0 })
    expect(oddOperators([row('A', 95, 5), row('B', 990, 10)]).map((o) => [o.row.operator, o.own, o.others])).toEqual([['A', 0.05, 0.01]])
    expect(oddOperators([row('A', 96, 4), row('B', 990, 10)])).toEqual([])
    expect(oddOperators([row('A', 50, 50)])).toEqual([])
  })
  test('a void long after a cash payment', () => {
    const original = receipt()
    const pair = (start: string, more: Partial<Receipt> = {}) => ({ receipt: receipt({ gross: -1000, start }), original: { ...original, ...more } })
    expect(lateVoids([pair('2026-12-01T09:31:00'), pair('2026-12-01T09:32:00'), pair('2026-12-01T12:00:00', { cash: 0 }), { receipt: receipt(), original: null }]).map((v) => v.minutes)).toEqual([31])
  })
  test('large differences of the drawer, and months without any', () => {
    const days = (n: number, difference = 0): DrawerDay[] => Array.from({ length: n }, (_, i) => ({ register: 'K1', number: String(i + 1), date: addDays('2026-01-01', i), difference, cash: true }))
    expect(drawerFindings(days(61)).silent).toEqual([{ register: 'K1', closings: 61, from: '2026-01-01', to: '2026-03-02' }])
    expect(drawerFindings(days(59)).silent).toEqual([])
    expect(drawerFindings([...days(61), { ...days(1)[0]!, difference: -999 }])).toEqual({ large: [], silent: [] })
    expect(drawerFindings(days(1, -1000)).large).toHaveLength(1)
  })
})

describe('till in the data analysis', () => {
  let w: World
  let c: Client
  let year: number
  beforeEach(async () => {
    w = await world()
    c = testClient(w.db)
    year = w.db.value<number>('SELECT id FROM fiscalYears WHERE clientId = ?', [c.id])!
    post(w.db, c.id, [{ date: '2026-12-01', amount: 10_000, side: 'S', account: '1200', contra: '0800' }])
  })
  const load = (receipts: TillReceipt[], number = '7', date = '2026-12-01') => {
    const documentId = saveDocument(w.db, { clientId: c.id, name: 'kasse.zip', mime: 'application/zip', bytes: new TextEncoder().encode(number) })
    archiveExport(w.db, c, openDsfinvk(new Map([...writeDsfinvk({ ...till, unit: undefined as never, closings: [{ number, createdAt: `${date}T22:00:00+01:00`, date, receipts }] })].map(([name, text]) => [name, () => new TextEncoder().encode(text)]))), 'kasse.zip', { documentId, userId: null }, false)
  }
  const day = '2026-12-01'

  test('findings of single receipts stand in the list and keep their notes', async () => {
    const ben = Array.from({ length: 6 }, (_, i) => [sale(day, `1${i}:00`, 10 + i * 2, { operator: 'Ben' }), sale(day, `1${i}:45`, 11 + i * 2, { operator: 'Ben', lines: [{ text: 'Kaffee', quantity: -2, price: 3_20, rate: 19 }, { text: 'Kuchen', quantity: -1, price: 4_10, rate: 7 }], voids: `${day}/${10 + i * 2}` })]).flat()
    // Number 9 is missing.
    load([...Array.from({ length: 8 }, (_, i) => sale(day, `09:0${i}`, i + 1)), ...ben])
    await w.call('audit.runAnalysis', { clientId: c.id, fiscalYearId: year })
    const { findings, run } = await w.call('audit.analysis', { clientId: c.id, fiscalYearId: year })
    const titles = Object.fromEntries(findings.filter((f: any) => f.kind.startsWith('till')).map((f: any) => [f.kind, f.title]))
    expect(titles.tillNumbers).toBe('Lücken in den Belegnummern: 1')
    expect(findings.filter((f: any) => f.kind === 'tillVoid').map((f: any) => [f.key, f.title]).sort()).toEqual([['late', '6 Barverkäufe mehr als 30 Minuten später storniert'], ['operator:Ben', 'Ben: 6 Stornos über 63,00 €']])
    expect(run.checks.find((x: any) => x.key === 'tillVoid')).toMatchObject({ looked: 20, unit: 'Kassenbelege', found: 2 })
    const id = findings.find((f: any) => f.kind === 'tillNumbers').id
    await w.call('audit.decide', { clientId: c.id, ids: [id], status: 'clear', note: 'Testbon beim Einrichten' })
    await w.call('audit.runAnalysis', { clientId: c.id, fiscalYearId: year })
    expect((await w.call('audit.analysis', { clientId: c.id, fiscalYearId: year })).findings.find((f: any) => f.id === id)).toMatchObject({ status: 'clear', note: 'Testbon beim Einrichten' })

    const view = await w.call('audit.till', { clientId: c.id, fiscalYearId: year })
    expect(view.operators.map((o: any) => [o.operator, o.receipts, o.voids])).toEqual([['Marta', 8, 0], ['Ben', 6, 6]])
    expect(view.late).toHaveLength(6)
    expect(view.registers).toMatchObject([{ name: 'K1', receipts: 20 }])
  })
  test('without a till there is nothing to say', async () => {
    await w.call('audit.runAnalysis', { clientId: c.id, fiscalYearId: year })
    expect((await w.call('audit.analysis', { clientId: c.id, fiscalYearId: year })).run.checks.filter((x: any) => x.key.startsWith('till'))).toEqual([])
    expect(await w.call('audit.till', { clientId: c.id, fiscalYearId: year })).toMatchObject({ registers: [], operators: [] })
  })
})
