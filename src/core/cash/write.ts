import type { Cents } from '../money.ts'
import { splitGross } from '../money.ts'
import { discountOf } from './dsfinvk.ts'
import { localTime, type TillClosing, type TillLine, type TillReceipt, type TillRegister, type TillUnit } from './export.ts'
import { rateSlot } from './tse/check.ts'
import type { LogEvent } from './tse/write.ts'

/** Builds exports of an invented till for the demo and the tests, after DSFinV-K 2.4. Only the columns this program reads. */
export interface SampleTill {
  register: TillRegister
  owner: TillClosing['owner']
  unit: TillUnit | null
  /** `createdAt` with its zone. */
  closings: { number: string; createdAt: string; date: string; receipts: TillReceipt[] }[]
}

const keyOf = (rate: number) => (rate === 19 ? 1 : rate === 7 ? 2 : 5)
export interface SampleSale {
  uid: string
  number: number
  start: string
  end: string
  operator: string
  /** `price` before the discount of the whole line. */
  lines: { text: string; quantity: number; price: Cents; rate: number; type?: string; discount?: Cents; void?: boolean }[]
  /** Paid with a card, the rest in cash. */
  card?: Cents
  type?: string
  name?: string
  voids?: string
  place?: string
}
/** A receipt whose sums follow from its lines. */
export function sampleReceipt(s: SampleSale): TillReceipt {
  const lines = s.lines.map((l): TillLine => {
    const gross = Math.round(l.quantity * l.price) - (l.discount ?? 0)
    return { text: l.text, type: l.type ?? 'Umsatz', quantity: l.quantity, price: Math.round(gross / l.quantity), rate: l.rate, gross, discount: l.discount ?? 0, void: l.void ?? false }
  })
  const counted = lines.filter((l) => !l.void)
  const taxes = [...Map.groupBy(counted, (l) => l.rate!)].map(([rate, list]) => { const gross = list.reduce((n, l) => n + l.gross, 0); return { key: keyOf(rate), rate, gross, ...splitGross(gross, rate) } })
  const gross = taxes.reduce((n, t) => n + t.gross, 0)
  const type = s.type ?? 'Beleg'
  const payments = type !== 'Beleg' ? [] : [{ type: 'Bar', name: 'Bar', amount: gross - (s.card ?? 0) }, { type: 'ECKarte', name: 'girocard', amount: s.card ?? 0 }].filter((p) => p.amount)
  return {
    uid: s.uid, number: String(s.number), type, name: s.name ?? '', void: Boolean(s.voids), start: s.start, end: s.end, operator: s.operator, gross, taxes, payments, discount: discountOf(lines), group: s.place ?? '', note: '',
    references: s.voids ? [{ type: 'Transaktion', name: '', register: '', closing: '', uid: s.voids }] : [], tse: null, lines,
  }
}

const money = (value: Cents) => (value / 100).toFixed(2).replace('.', ',')
const cell = (value: string | number) => (typeof value === 'number' ? String(value) : `"${value.replaceAll('"', '""')}"`)

/** Files of the export by name. */
export function writeDsfinvk({ register, owner, unit, closings }: SampleTill): Map<string, string> {
  const files = new Map<string, string[]>()
  const table = (name: string, columns: string) => {
    const rows = [['Z_KASSE_ID', 'Z_ERSTELLUNG', 'Z_NR', ...columns.split(' ')].map(cell).join(';')]
    files.set(`${name}.csv`, rows)
    return (closing: { number: string; createdAt: string }, ...values: (string | number)[]) => rows.push(`${cell(register.id)};${cell(closing.createdAt)};${closing.number};${values.map((v) => (typeof v === 'string' && /^-?\d+,\d\d$/.test(v) ? v : cell(v))).join(';')}`)
  }
  const head = table('cashpointclosing', 'Z_BUCHUNGSTAG TAXONOMIE_VERSION NAME STNR USTID Z_SE_ZAHLUNGEN Z_SE_BARZAHLUNGEN')
  const till = table('cashregister', 'KASSE_BRAND KASSE_MODELL KASSE_SERIENNR KASSE_SW_BRAND KASSE_SW_VERSION')
  const device = table('tse', 'TSE_ID TSE_SERIAL TSE_SIG_ALGO')
  const rates = table('vat', 'UST_SCHLUESSEL UST_SATZ')
  const cases = table('businesscases', 'GV_TYP GV_NAME UST_SCHLUESSEL Z_UMS_BRUTTO Z_UMS_NETTO Z_UST')
  const paid = table('payment', 'ZAHLART_TYP ZAHLART_NAME Z_ZAHLART_BETRAG')
  const receipt = table('transactions', 'BON_ID BON_NR BON_TYP BON_NAME BON_STORNO BON_START BON_ENDE BEDIENER_NAME UMS_BRUTTO BON_NOTIZ')
  const receiptTax = table('transactions_vat', 'BON_ID UST_SCHLUESSEL BON_BRUTTO BON_NETTO BON_UST')
  const payment = table('datapayment', 'BON_ID ZAHLART_TYP ZAHLART_NAME BASISWAEH_BETRAG')
  const signed = table('transactions_tse', 'BON_ID TSE_ID TSE_TANR TSE_TA_START TSE_TA_ENDE TSE_TA_SIGZ TSE_TA_FEHLER')
  const reference = table('references', 'BON_ID REF_TYP REF_NAME REF_Z_KASSE_ID REF_Z_NR REF_BON_ID')
  const place = table('allocation_groups', 'BON_ID ABRECHNUNGSKREIS')
  const line = table('lines', 'BON_ID POS_ZEILE ARTIKELTEXT GV_TYP P_STORNO MENGE STK_BR')
  const lineTax = table('lines_vat', 'BON_ID POS_ZEILE UST_SCHLUESSEL POS_BRUTTO POS_NETTO POS_UST')
  const price = table('itemamounts', 'BON_ID POS_ZEILE TYP UST_SCHLUESSEL PF_BRUTTO PF_NETTO PF_UST')

  for (const c of closings) {
    const sales = c.receipts.filter((r) => r.type === 'Beleg')
    const payments = [...Map.groupBy(sales.flatMap((r) => r.payments), (p) => `${p.type}\n${p.name}`).values()].map((list) => ({ ...list[0]!, amount: list.reduce((n, p) => n + p.amount, 0) }))
    const sum = (list: { amount: number }[]) => money(list.reduce((n, p) => n + p.amount, 0))
    head(c, c.date, '2.4', owner.name, owner.taxNumber, owner.vatId, sum(payments), sum(payments.filter((p) => p.type === 'Bar')))
    till(c, register.brand, register.model, register.serial, register.software, '')
    if (unit) device(c, 1, unit.serial, unit.algorithm)
    for (const [key, rate] of [[1, 19], [2, 7], [5, 0]] as const) rates(c, key, money(rate * 100))
    for (const list of Map.groupBy(sales.flatMap((r) => r.lines).filter((l) => !l.void), (l) => `${l.type}\n${l.rate}`).values()) {
      const [gross, { type, rate }] = [list.reduce((n, l) => n + l.gross, 0), list[0]!]
      const { net, tax } = splitGross(gross, rate!)
      cases(c, type, '', keyOf(rate!), money(gross), money(net), money(tax))
    }
    for (const p of payments) paid(c, p.type, p.name, money(p.amount))
    for (const r of c.receipts) {
      receipt(c, r.uid, Number(r.number), r.type, r.name, r.void ? '1' : '0', r.start, r.end, r.operator, money(r.gross), r.note)
      for (const t of r.taxes) receiptTax(c, r.uid, t.key, money(t.gross), money(t.net), money(t.tax))
      for (const p of r.payments) payment(c, r.uid, p.type, p.name, money(p.amount))
      if (r.tse) signed(c, r.uid, 1, r.tse.transaction ?? '', r.tse.start, r.tse.end, r.tse.counter ?? '', r.tse.error)
      for (const x of r.references) reference(c, r.uid, x.type, x.name, x.register, x.closing, x.uid)
      if (r.group) place(c, r.uid, r.group)
      r.lines.forEach((l, i) => {
        const { net, tax } = splitGross(l.gross, l.rate!)
        line(c, r.uid, String(i + 1), l.text, l.type, l.void ? '1' : '0', String(l.quantity), money(l.price))
        lineTax(c, r.uid, String(i + 1), keyOf(l.rate!), money(l.gross), money(net), money(tax))
        if (l.discount) price(c, r.uid, String(i + 1), 'discount', keyOf(l.rate!), money(-l.discount), money(-splitGross(l.discount, l.rate!).net), money(-splitGross(l.discount, l.rate!).tax))
      })
    }
  }
  return new Map([...files].map(([name, rows]) => [name, `${rows.join('\r\n')}\r\n`]))
}

/** German time as UTC, the way a TSE writes it. */
export function utcTime(local: string): string {
  const shifted = (hours: number) => new Date(Date.parse(`${local}Z`) - hours * 3_600_000).toISOString().slice(0, 19)
  return [2, 1].map(shifted).find((utc) => localTime(`${utc}Z`) === local) ?? shifted(1)
}

/** "Beleg^75.33_7.99_0.00_0.00_0.00^10.00:Bar_5.00:Unbar" (DSFinV-K 2.4 annex I). */
export function processData(r: Pick<TillReceipt, 'type' | 'taxes' | 'payments'>): string {
  const gross = [0, 0, 0, 0, 0]
  for (const t of r.taxes) gross[rateSlot(t.key)]! += t.gross
  const amount = (value: Cents) => (value / 100).toFixed(2)
  return `${r.type}^${gross.map(amount).join('_')}^${r.payments.map((p) => `${amount(p.amount)}:${p.type === 'Bar' ? 'Bar' : 'Unbar'}`).join('_')}`
}

/** Signs receipts one after the other: two messages each, in the order of their start. Fills in what a till notes about it. */
export function signReceipts(receipts: TillReceipt[], unit: TillUnit, clientId: string, first: { transaction: number; counter: number }): LogEvent[] {
  return receipts.flatMap((r, i): LogEvent[] => {
    const [transaction, counter] = [first.transaction + i, first.counter + 2 * i]
    r.tse = { unit: unit.serial, transaction, counter: counter + 1, start: r.start, end: r.end, error: '' }
    return [{ time: utcTime(r.start), counter, operation: 'startTransaction', transaction, clientId }, { time: utcTime(r.end), counter: counter + 1, operation: 'finishTransaction', transaction, clientId, processType: 'Kassenbeleg-V1', processData: processData(r) }]
  })
}
