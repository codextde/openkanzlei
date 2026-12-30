import { buildClosing, cents, decimal, inOrderOfDay, localTime, rateOf, type TillClosing, TillError, type TillExport, type TillLine, type TillReceipt, type TillRegister, type TillUnit } from './export.ts'
import { paymentTypeOf } from './report.ts'
import { ByClosing, limited, type Layout, readIndex, readTable, rowKey } from './table.ts'

/**
 * Export of a till for the tax office: DSFinV-K 2.0 (2 August 2019) to 3.0.1 (18 December 2026), Bundeszentralamt für Steuern. Columns are found by name,
 * so the versions need little difference: two names corrected in 2.1, and the table or order that moved into the receipt with 3.0. Only the closing, its sums and its payments are needed; every other file may be missing.
 */
const names = {
  cashpointclosing: 'Stamm_Abschluss', cashregister: 'Stamm_Kassen', tse: 'Stamm_TSE', vat: 'Stamm_USt', businesscases: 'Z_GV_Typ', payment: 'Z_Zahlart', transactions: 'Bonkopf', transactions_vat: 'Bonkopf_USt', datapayment: 'Bonkopf_Zahlarten',
  transactions_tse: 'TSE_Transaktionen', references: 'Bon_Referenzen', allocation_groups: 'Bonkopf_AbrKreis', lines: 'Bonpos', lines_vat: 'Bonpos_USt', itemamounts: 'Bonpos_Preisfindung',
} as const
type FileName = keyof typeof names
const key = ['Z_KASSE_ID', 'Z_ERSTELLUNG', 'Z_NR'] as const

/** File name without folder → its content, unpacked when asked for. */
export type TillFiles = Map<string, () => Uint8Array>
export const isDsfinvk = (files: Iterable<string>): boolean => [...files].some((name) => /^(cashpointclosing|index)\.(csv|xml)$/i.test(name))

export function openDsfinvk(all: TillFiles): TillExport {
  const files = new Map([...all].map(([name, bytes]) => [name.toLowerCase(), bytes]))
  const index = files.has('index.xml') ? readIndex(new TextDecoder().decode(files.get('index.xml')!())) : new Map<string, Layout>()
  /** The description may give a file another name; the name of its table stays. */
  const find = (name: FileName): [(() => Uint8Array) | undefined, Layout | undefined] => {
    const layout = index.get(names[name]) ?? [...index.values()].find((l) => l.file === `${name}.csv`)
    return [files.get(`${name}.csv`) ?? (layout && files.get(layout.file)), layout]
  }
  const rows = (name: FileName, columns: readonly string[]): Iterator<string[]> => {
    const [bytes, layout] = find(name)
    return bytes ? readTable(bytes(), layout, [...key, ...columns]) : [][Symbol.iterator]()
  }
  const table = (name: FileName, columns: readonly string[], needed = false): Map<string, string[][]> => {
    if (needed && !find(name)[0]) throw new TillError(`Im Export fehlt die Datei ${name}.csv.`)
    return Map.groupBy(limited(rows(name, columns)), rowKey)
  }

  const heads = table('cashpointclosing', ['Z_BUCHUNGSTAG', 'TAXONOMIE_VERSION', 'NAME', 'STNR', 'USTID', 'Z_SE_ZAHLUNGEN', 'Z_SE_BARZAHLUNGEN'], true)
  const cases = table('businesscases', ['GV_TYP', 'GV_NAME', 'UST_SCHLUESSEL', 'Z_UMS_BRUTTO', 'Z_UMS_NETTO', 'Z_UST'], true)
  const payments = table('payment', ['ZAHLART_TYP', 'ZAHLART_NAME', 'Z_ZAHLART_BETRAG'], true)
  const rates = new Map([...table('vat', ['UST_SCHLUESSEL', 'UST_SATZ'])].map(([id, list]) => [id, new Map(list.map((r) => [Number(r[3]), decimal(r[4])]))]))

  const closings = [...heads].map(([id, [head]]): TillClosing => {
    const [register, createdAt, number, bookingDate, version, name, taxNumber, vatId, total, cash] = head as [string, string, string, string, string, string, string, string, string, string]
    return buildClosing({
      register, number, createdAt, bookingDate, version, owner: { name, taxNumber, vatId }, total: cents(total), cash: cents(cash),
      cases: (cases.get(id) ?? []).map(([, , , type, label, vat, gross, net, tax]) => ({ type: type!, name: label!, key: vat ? Number(vat) : null, rate: rateOf(vat ? Number(vat) : null, rates.get(id)?.get(Number(vat))), ...sums(gross, net, tax) })),
      payments: (payments.get(id) ?? []).map(([, , , type, label, amount]) => ({ type: type!, name: label!, amount: cents(amount) })),
    })
  })

  const registers = new Map<string, TillRegister>()
  for (const [id, , , brand, model, serial, maker, software, version] of [...table('cashregister', ['KASSE_BRAND', 'KASSE_MODELL', 'KASSE_SERIENNR', 'KASSE_SW_BRAND', 'KASSE_SW_VERSION']).values()].flat() as string[][]) registers.set(id!, { id: id!, serial: serial!, brand: brand!, model: model!, software: [maker, software, version].filter(Boolean).join(' ') })
  /** Number of the TSE within a closing → its serial number. */
  const units = new Map<string, Map<string, TillUnit>>()
  // Version 2.0 asked for base64 here, 2.1 corrected that to hex.
  for (const [id, list] of table('tse', ['TSE_ID', 'TSE_SERIAL', 'TSE_SIG_ALGO'])) units.set(id, new Map(list.map((r) => [r[3]!, { serial: /^[\da-f]{64}$/i.test(r[4]!) ? r[4]!.toLowerCase() : Buffer.from(r[4]!, 'base64').toString('hex'), algorithm: r[5]! }])))

  const order = new Map([...heads.keys()].map((id, i) => [id, i]))
  return {
    format: 'dsfinvk', closings: inOrderOfDay(closings), registers: [...registers.values()], units: [...new Map([...units.values()].flatMap((u) => [...u.values()]).map((u) => [u.serial, u])).values()],
    receipts: (hold = false) => receipts((name, columns) => new ByClosing(rows(name, columns), order, hold), [...heads.keys()], rates, units),
  }
}

const receiptColumns = ['BON_ID', 'BON_NR', 'BON_TYP', 'BON_NAME', 'BON_STORNO', 'BON_START', 'BON_ENDE', 'BEDIENER_ID', 'BEDIENER_NAME', 'UMS_BRUTTO', 'BON_NOTIZ', 'ABRECHNUNGSKREIS'] as const
const tseColumns = ['BON_ID', 'TSE_ID', 'TSE_TANR', 'TSE_TA_START', 'TSE_TA_ENDE', 'TSE_TA_SIGZ', 'TSE_TA_FEHLER', 'TSE_FEHLER'] as const
const count = (text: string | undefined): number | null => (text && Number.isFinite(Number(text)) ? Number(text) : null)
/** Net prices come without a gross amount, and gross prices without a net one. */
const grossOf = (gross: string | undefined, net: string | undefined, tax: string | undefined) => cents(gross) || cents(net) + cents(tax)
const sums = (gross: string | undefined, net: string | undefined, tax: string | undefined) => {
  const [all, part] = [grossOf(gross, net, tax), cents(tax)]
  return { gross: all, net: cents(net) || all - part, tax: part }
}

function* receipts(open: (name: FileName, columns: readonly string[]) => ByClosing, closings: string[], rates: Map<string, Map<number, number>>, units: Map<string, Map<string, TillUnit>>): Generator<{ closing: string; receipts: TillReceipt[] }> {
  const heads = open('transactions', receiptColumns)
  const taxes = open('transactions_vat', ['BON_ID', 'UST_SCHLUESSEL', 'BON_BRUTTO', 'BON_NETTO', 'BON_UST'])
  const payments = open('datapayment', ['BON_ID', 'ZAHLART_TYP', 'ZAHLART_NAME', 'BASISWAEH_BETRAG'])
  const tse = open('transactions_tse', tseColumns)
  const references = open('references', ['BON_ID', 'REF_TYP', 'REF_NAME', 'REF_Z_KASSE_ID', 'REF_Z_NR', 'REF_BON_ID'])
  const groups = open('allocation_groups', ['BON_ID', 'ABRECHNUNGSKREIS'])
  const lines = open('lines', ['BON_ID', 'POS_ZEILE', 'ARTIKELTEXT', 'GV_TYP', 'P_STORNO', 'MENGE', 'STK_BR'])
  const lineTaxes = open('lines_vat', ['BON_ID', 'POS_ZEILE', 'UST_SCHLUESSEL', 'POS_BRUTTO', 'POS_NETTO', 'POS_UST'])
  const prices = open('itemamounts', ['BON_ID', 'POS_ZEILE', 'TYP', 'PF_BRUTTO', 'PF_NETTO', 'PF_UST'])
  const byReceipt = (rows: string[][]) => Map.groupBy(rows, (r) => r[3]!)
  const byLine = (rows: string[][]) => Map.groupBy(rows, (r) => `${r[3]}\n${r[4]}`)

  for (const closing of closings) {
    const own = heads.take(closing)
    if (!own.length) continue
    const rate = (vat: string | undefined) => rateOf(Number(vat), rates.get(closing)?.get(Number(vat)))
    const [vat, paid, signed, refs, circles] = [taxes, payments, tse, references, groups].map((file) => byReceipt(file.take(closing))) as [Map<string, string[][]>, Map<string, string[][]>, Map<string, string[][]>, Map<string, string[][]>, Map<string, string[][]>]
    const [positions, positionTaxes, reductions] = [byReceipt(lines.take(closing)), byLine(lineTaxes.take(closing)), byLine(prices.take(closing))]
    yield {
      closing, receipts: own.map((head): TillReceipt => {
        const [, , , uid, number, type, name, storno, start, end, operatorId, operator, gross, note, place] = head as [string, string, string, string, string, string, string, string, string, string, string, string, string, string, string]
        const items = (positions.get(uid) ?? []).map(([, , , , place, text, kind, struck, quantity, price]): TillLine => {
          const parts = positionTaxes.get(`${uid}\n${place}`) ?? []
          return {
            text: text!, type: kind!, quantity: decimal(quantity), price: cents(price), rate: parts.length === 1 ? rate(parts[0]![5]) : null, gross: parts.reduce((n, r) => n + grossOf(r[6], r[7], r[8]), 0), void: struck === '1',
            discount: 0 - (reductions.get(`${uid}\n${place}`) ?? []).filter((r) => /^(discount|rabatt)$/i.test(r[5]!)).reduce((n, r) => n + grossOf(r[6], r[7], r[8]), 0),
          }
        })
        const signature = signed.get(uid)?.at(-1)
        return {
          uid, number, type, name, void: storno === '1', start: localTime(start), end: localTime(end), operator: operator || operatorId, gross: cents(gross), note, group: place || (circles.get(uid) ?? []).map((r) => r[4]).join(', '), lines: items, discount: discountOf(items),
          taxes: (vat.get(uid) ?? []).map((r) => ({ key: Number(r[4]), rate: rate(r[4]), gross: cents(r[5]), net: cents(r[6]), tax: cents(r[7]) })), payments: (paid.get(uid) ?? []).map((r) => ({ type: paymentTypeOf(r[4]!) ?? r[4]!, name: r[5]!, amount: cents(r[6]) })),
          references: (refs.get(uid) ?? []).map((r) => ({ type: r[4]!, name: r[5]!, register: r[6]!, closing: r[7]!, uid: r[8]! })),
          tse: signature ? { unit: units.get(closing)?.get(signature[4]!)?.serial ?? '', transaction: count(signature[5]), start: localTime(signature[6]!), end: localTime(signature[7]!), counter: count(signature[8]), error: signature[9] || signature[10] || '' } : null,
        }
      }),
    }
  }
  for (const file of [heads, taxes, payments, tse, references, groups, lines, lineTaxes, prices]) file.finish()
}

/** Reductions within the price of a line, and lines that are a reduction themselves (DSFinV-K 2.4 section 4.2.4). Struck lines do not count. */
export const discountOf = (lines: TillLine[]): number => lines.filter((l) => !l.void).reduce((n, l) => n + l.discount - (l.type === 'Rabatt' ? l.gross : 0), 0)
