import { zipSync } from 'fflate'
import type { TillReceipt, TillUnit } from '../../src/core/cash/export.ts'
import { p256Signer, serialOf, writeTse, type LogEvent } from '../../src/core/cash/tse/write.ts'
import { type SampleSale, sampleReceipt, type SampleTill, signReceipts, writeDsfinvk } from '../../src/core/cash/write.ts'

/** Exports of an invented till, built from the specification: no real till has written them. */
export const signer = p256Signer(20261201n)
export const unit: TillUnit = { serial: Buffer.from(serialOf(signer)).toString('hex'), algorithm: 'ecdsa-plain-SHA256' }
export const till: Omit<SampleTill, 'closings' | 'unit'> = { register: { id: 'K1', serial: 'SN-0815', brand: 'Beispielkasse', model: 'T1', software: 'Theke 1.0' }, owner: { name: 'Testladen', taxNumber: '', vatId: '' } }

const coffee = { text: 'Kaffee', quantity: 2, price: 3_20, rate: 19 }
const cake = { text: 'Kuchen', quantity: 1, price: 4_10, rate: 7 }
export const sale = (day: string, clock: string, number: number, more: Partial<SampleSale> = {}): TillReceipt =>
  sampleReceipt({ uid: `${day}/${number}`, number, start: `${day}T${clock}:00`, end: `${day}T${clock}:40`, operator: 'Marta', lines: [coffee, cake], ...more })

/** 1 December: sales, a card payment, a discount, a void, training and an order. 2 December: plain sales. Receipt numbers start again every day. */
export function twoDays(): SampleTill & { events: LogEvent[] } {
  const [one, two] = ['2026-12-01', '2026-12-02']
  const first = [
    sale(one, '09:00', 1), sale(one, '09:10', 2, { card: 10_50, place: 'Tisch 4' }), sale(one, '09:20', 3, { lines: [{ ...coffee, discount: 1_60 }, cake] }), sale(one, '09:30', 4),
    sale(one, '09:35', 5, { lines: [{ ...coffee, quantity: -2 }, { ...cake, quantity: -1 }], voids: `${one}/4` }), sale(one, '09:40', 6, { type: 'AVTraining', operator: 'Azubi' }),
    sale(one, '09:50', 7, { lines: [coffee, { ...cake, void: true }, { text: 'Trinkgeld', quantity: 1, price: 1_00, rate: 0, type: 'TrinkgeldAN' }] }), sale(one, '10:00', 8, { type: 'AVBestellung', lines: [cake] }),
  ]
  const second = [sale(two, '09:00', 1), sale(two, '09:10', 2), sale(two, '09:20', 3)]
  const events = signReceipts([...first, ...second], unit, till.register.serial, { transaction: 1, counter: 2 })
  return { ...till, unit, closings: [{ number: '7', createdAt: `${one}T18:00:00+01:00`, date: one, receipts: first }, { number: '8', createdAt: `${two}T18:00:00+01:00`, date: two, receipts: second }], events: [{ time: `${one}T07:00:00`, counter: 1, operation: 'initialize' }, ...events] }
}

const bytes = (files: Map<string, string>) => Object.fromEntries([...files].map(([name, text]) => [name, new TextEncoder().encode(text)]))
export const zipOf = (sample: SampleTill, more: Record<string, Uint8Array> = {}) => zipSync({ ...bytes(writeDsfinvk(sample)), ...more }, { level: 1 }) as Uint8Array<ArrayBuffer>
export const tarOf = (events: LogEvent[]) => writeTse(events, { signer, root: p256Signer(9n), from: '2026-01-01T00:00:00', to: '2034-01-01T00:00:00', maker: 'Test', model: 'T1', description: 'Test' }) as Uint8Array<ArrayBuffer>

/** The same closings after annex G of the DSFinV-K 2.4, the official table DFKA taxonomy ↔ DSFinV-K. `nested`: as in the examples to it (file V_2_3_06). */
export function dfkaOf({ register, owner, unit: device, closings }: SampleTill, nested = false): object[] {
  const euro = (cents: number) => cents / 100
  const byRate = (list: { key: number; gross: number; net: number; tax: number }[]) => [...Map.groupBy(list, (t) => t.key)].map(([id, same]) => ({ id, incl_vat: euro(same.reduce((n, t) => n + t.gross, 0)), excl_vat: euro(same.reduce((n, t) => n + t.net, 0)), vat: euro(same.reduce((n, t) => n + t.tax, 0)) }))
  const key = (rate: number | null) => (rate === 19 ? 1 : rate === 7 ? 2 : 5)
  const around = (r: TillReceipt) => ({ references: r.references.map((x) => ({ type: x.type, id: x.uid })), allocation_groups: r.group ? [r.group] : [] })
  const net = (gross: number, rate: number) => Math.round((gross * 100) / (100 + rate))
  return closings.map((c) => {
    const sales = c.receipts.filter((r) => r.type === 'Beleg')
    const lines = sales.flatMap((r) => r.lines).filter((l) => !l.void)
    const paid = [...Map.groupBy(sales.flatMap((r) => r.payments), (p) => p.type).values()].map((list) => ({ type: list[0]!.type, name: list[0]!.name, amount: euro(list.reduce((n, p) => n + p.amount, 0)) }))
    const parts = (gross: number, rate: number) => [{ id: key(rate), incl_vat: euro(gross), excl_vat: euro(net(gross, rate)), vat: euro(gross - net(gross, rate)) }]
    return { cash_point_closing: {
      taxonomy_version: '2.3', number: Number(c.number),
      head: { creation_date: c.createdAt, business_date: c.date, company: { name: owner.name, tax_number: owner.taxNumber, vat_id_number: owner.vatId }, vat_definitions: [{ id: 1, percentage: 19 }, { id: 2, percentage: 7 }, { id: 5, percentage: 0 }], cash_register: { id: register.id, brand: register.brand, model: register.model, serial_number: register.serial, software: { brand: register.software } } },
      cash_statement: {
        business_cases: [...Map.groupBy(lines, (l) => `${l.type}|${l.rate}`).values()].map((list) => ({ type: list[0]!.type, amounts_per_vat_id: parts(list.reduce((n, l) => n + l.gross, 0), list[0]!.rate!) })),
        payment: { full_amount: euro(sales.reduce((n, r) => n + r.gross, 0)), cash_amount: paid.find((p) => p.type === 'Bar')?.amount ?? 0, payment_types: paid },
      },
      security: { tse: { modules: device ? [{ id: 1, serial_number: device.serial, signature_algorithm: device.algorithm }] : [] } },
      transactions: c.receipts.map((r) => ({
        head: { id: r.uid, number: Number(r.number), type: r.type, name: r.name, storno: r.void, timestamp_start: `${r.start}+01:00`, timestamp_end: `${r.end}+01:00`, user: { name: r.operator }, ...(nested ? around(r) : {}) },
        ...(nested ? {} : around(r)),
        data: {
          full_amount_incl_vat: euro(r.gross), amounts_per_vat_id: byRate(r.taxes), payment_types: r.payments.map((p) => ({ type: p.type, name: p.name, amount: euro(p.amount) })), notes: r.note,
          lines: r.lines.map((l) => ({ text: l.text, storno: l.void, business_case: { type: l.type, amounts_per_vat_id: parts(l.gross, l.rate!) }, item: { quantity: l.quantity, price_per_unit: euro(l.price), ...(l.discount ? { discounts_per_vat_id: [{ id: key(l.rate), incl_vat: euro(-l.discount) }] } : {}) } })),
        },
        security: { tse: !r.tse ? {} : nested
          ? { module_id: 1, transaction_number: r.tse.transaction, start_transaction: { log_time: `${r.tse.start}+01:00` }, finish_transaction: { log_time: `${r.tse.end}+01:00`, signature_counter: r.tse.counter } }
          : { module_id: 1, transaction_number: r.tse.transaction, start_transaction_log_time: `${r.tse.start}+01:00`, finish_transaction_log_time: `${r.tse.end}+01:00`, finish_transaction_signature_counter: r.tse.counter } },
      })),
    } }
  })
}
