import { round } from '../money.ts'
import { discountOf } from './dsfinvk.ts'
import { buildClosing, closingKey, inOrderOfDay, localTime, rateOf, type TillClosing, TillError, type TillExport, type TillLine, type TillReceipt, type TillRegister, type TillUnit } from './export.ts'

/**
 * DFKA-Taxonomie Kassendaten, one JSON object per closing. Source of names, nesting and meaning: annex G of the DSFinV-K 2.4 ("Mapping-Tabelle DFKA-Taxonomie / DSFinV-K",
 * version 2.3 of both, 12 January 2022), Bundeszentralamt für Steuern. The schema of the DFKA e.V. itself is sent only to those who sign its terms of use and was not read.
 * The examples to the DSFinV-K of the same office nest some objects differently (start and end of the TSE, references, table): both ways are read.
 */
type Json = { [name: string]: unknown }
const object = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : value && typeof value === 'object' ? [object(value)] : [])
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '')
const amount = (value: unknown): number => {
  const number = typeof value === 'string' ? Number(value) : value === null || value === undefined ? 0 : (value as number)
  if (typeof number !== 'number' || !Number.isFinite(number)) throw new TillError(`„${JSON.stringify(value).slice(0, 40)}“ ist kein Betrag.`)
  return number
}
const cents = (value: unknown): number => round(amount(value) * 100)
const whole = (value: unknown): number | null => (text(value) && Number.isFinite(Number(value)) ? Number(value) : null)
const yes = (value: unknown): boolean => value === true || value === 1 || value === '1' || value === 'true'

/** The nearest object with this name; the receipts are left out. */
function find(from: unknown, name: string): unknown {
  let level = [object(from)]
  while (level.length) {
    for (const o of level) if (o[name] !== undefined) return o[name]
    level = level.flatMap((o) => Object.entries(o).filter(([key]) => key !== 'transactions').flatMap(([, value]) => (Array.isArray(value) ? [] : [object(value)])).filter((o) => Object.keys(o).length))
  }
  return undefined
}

function rootsOf(bytes: Uint8Array): Json[] {
  let data: unknown
  try {
    data = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new TillError('Die JSON-Datei ist nicht lesbar.')
  }
  return (Array.isArray(data) ? data : [data]).map((entry) => object(object(entry).cash_point_closing ?? (object(entry).head ? entry : undefined))).filter((o) => Object.keys(o).length)
}
export const isDfka = (bytes: Uint8Array): boolean => new TextDecoder().decode(bytes.subarray(0, 4096)).includes('cash_point_closing')

interface Head {
  closing: TillClosing
  register: TillRegister
  units: Map<string, TillUnit>
  rates: Map<number, number>
}
function readHead(c: Json): Head {
  const head = object(c.head)
  const company = object(find(head, 'company'))
  const register = object(find(head, 'cash_register'))
  const software = object(register.software)
  const statement = object(find(c, 'cash_statement') ?? c)
  const payment = object(find(statement, 'payment'))
  const rates = new Map(list(find(head, 'vat_definitions')).map((v) => [Number(v.id), amount(v.percentage)]))
  const units = new Map(list(find(object(find(c, 'tse') ?? find(c, 'security')), 'modules') ?? find(c, 'modules')).map((m) => [text(m.id), { serial: text(m.serial_number).toLowerCase(), algorithm: text(m.signature_algorithm) }]))
  const id = text(register.id)
  return {
    register: { id, serial: text(register.serial_number), brand: text(register.brand), model: text(register.model), software: [text(software.brand), text(software.version)].filter(Boolean).join(' ') }, units, rates,
    closing: buildClosing({
      register: id, number: text(c.number), createdAt: text(head.creation_date), bookingDate: text(head.business_date), version: text(c.taxonomy_version), owner: { name: text(company.name), taxNumber: text(company.tax_number), vatId: text(company.vat_id_number) },
      total: cents(payment.full_amount), cash: cents(payment.cash_amount), payments: list(payment.payment_types).map((p) => ({ type: text(p.type), name: text(p.name), amount: cents(p.amount) })),
      cases: list(find(statement, 'business_cases')).flatMap((b) => taxesOf(b.amounts_per_vat_id, rates).map((t) => ({ type: text(b.type), name: text(b.name), ...t }))),
    }),
  }
}

/** Gross prices may come without net and tax. */
const taxesOf = (parts: unknown, rates: Map<number, number>) => list(parts).map((v) => {
  const key = Number(v.id)
  const rate = rateOf(key, rates.get(key))
  const known = v.excl_vat !== undefined || v.vat !== undefined
  const [net, tax] = known ? [cents(v.excl_vat), cents(v.vat)] : [round((amount(v.incl_vat) * 10_000) / (100 + rate)), 0]
  const gross = v.incl_vat === undefined ? net + tax : cents(v.incl_vat)
  return { key, rate, gross, net, tax: known ? tax : gross - net }
})
const grossOf = (parts: unknown): number => list(parts).reduce((n, v) => n + (v.incl_vat === undefined ? cents(v.excl_vat) + cents(v.vat) : cents(v.incl_vat)), 0)

function readReceipt(t: Json, { rates, units }: Head): TillReceipt {
  const [head, data, user] = [object(t.head), object(t.data), object(object(t.head).user)]
  const signature = object(object(t.security).tse ?? t.tse ?? t.security)
  const [begun, finished] = [object(signature.start_transaction), object(signature.finish_transaction)]
  const lines = list(data.lines).map((l): TillLine => {
    const [business, item] = [object(l.business_case), object(l.item)]
    const taxes = taxesOf(business.amounts_per_vat_id, rates)
    return { text: text(l.text), type: text(business.type), quantity: amount(item.quantity), price: cents(item.price_per_unit), rate: taxes.length === 1 ? taxes[0]!.rate : null, gross: taxes.reduce((n, v) => n + v.gross, 0), void: yes(l.storno), discount: 0 - grossOf(item.discounts_per_vat_id) }
  })
  const groups = [t.allocation_groups ?? head.allocation_groups].flat()
  return {
    uid: text(head.id ?? head.ID), number: text(head.number), type: text(head.type), name: text(head.name), void: yes(head.storno), start: localTime(text(head.timestamp_start)), end: localTime(text(head.timestamp_end)), operator: text(user.name) || text(user.id),
    gross: cents(data.full_amount_incl_vat), taxes: taxesOf(data.amounts_per_vat_id, rates), payments: list(data.payment_types).map((p) => ({ type: text(p.type), name: text(p.name), amount: cents(p.amount) })), note: text(data.notes), lines, discount: discountOf(lines),
    group: groups.map((g) => text(g) || text(object(g).name)).filter(Boolean).join(', '),
    references: list(t.references ?? head.references).map((r) => ({ type: text(r.type), name: text(r.name), register: text(r.cash_register_id), closing: text(r.cash_point_closing_id ?? r.cash_point_closing), uid: text(r.id) })),
    tse: Object.keys(signature).length ? { unit: units.get(text(signature.module_id))?.serial ?? '', transaction: whole(signature.transaction_number), counter: whole(signature.finish_transaction_signature_counter ?? finished.signature_counter), start: localTime(text(signature.start_transaction_log_time ?? begun.log_time)), end: localTime(text(signature.finish_transaction_log_time ?? finished.log_time)), error: text(signature.error_description) } : null,
  }
}

/** One or several files with one or several closings each. */
export function openDfka(files: (() => Uint8Array)[]): TillExport {
  const heads = files.flatMap((bytes) => rootsOf(bytes()).map(readHead))
  if (!heads.length) throw new TillError('Die Datei enthält keinen Kassenabschluss (cash_point_closing).')
  return {
    format: 'dfka', closings: inOrderOfDay(heads.map((h) => h.closing)), registers: [...new Map(heads.map((h) => [h.register.id, h.register])).values()], units: [...new Map(heads.flatMap((h) => [...h.units.values()]).map((u) => [u.serial, u])).values()],
    *receipts() {
      for (const bytes of files) {
        for (const root of rootsOf(bytes())) {
          const head = readHead(root)
          yield { closing: closingKey(head.closing), receipts: list(root.transactions).map((t) => readReceipt(t, head)) }
        }
      }
    },
  }
}
