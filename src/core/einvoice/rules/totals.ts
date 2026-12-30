import { add, cents, compare, type Decimal, decimal, equal, isZero, round, show, subtract, sum, zero } from './decimal.ts'
import { decimalsOf, type Breakdown, type Charge, find, type Invoice, type Line, minusZero, numberOf, said, some, stated, textOf, type Totals } from './model.ts'
import { apply, applyOnce, type Finding, type Rule } from './rule.ts'
import { skipped, where } from './business.ts'
import { withinOne } from './vat.ts'
import type { XmlElement } from './xml.ts'

/** The sums (BR-CO-10 to BR-CO-17) and the decimals of the amounts (BR-DEC). A number nobody can read is the business of schema.ts. */

const readable = (...lists: XmlElement[][]) => lists.every((l) => !l[0] || numberOf(l) !== null)
const or0 = (list: XmlElement[]): Decimal => numberOf(list) ?? zero
const chargeSum = (i: Invoice, charge: boolean) => cents(sum(i.charges.filter((c) => c.charge === charge).map((c) => or0(c.amount))))
const lineSum = (i: Invoice) => cents(sum(i.lines.map((l) => or0(l.net))))
const currencyOf = (i: Invoice) => i.currency[0]?.text
const inCurrency = (i: Invoice) => i.taxTotals.filter((t) => t.attrs.currencyID === currencyOf(i))

const net = (t: Totals) => cents(add(subtract(or0(t.lines), or0(t.allowances)), or0(t.charges)))
const due = (t: Totals) => add(subtract(or0(t.gross), or0(t.prepaid)), or0(t.rounding))
/** CII adds some sums as floating point numbers, where a zero has a sign: that of its parts, or of the few it was rounded from. */
function signFits(i: Invoice, total: XmlElement[], parts: XmlElement[][]): boolean {
  if (i.syntax === 'ubl' || !isZero(numberOf(total))) return true
  if (!some(parts)) return !minusZero(total)
  const minus = (list: XmlElement[]) => isZero(numberOf(list)) && list[0]!.text.includes('-')
  return minus(total) === (parts.every(minus) || compare(sum(parts.map(or0)), zero) < 0)
}
/** Allowances and charges of the document: the sum has to be there exactly when there are any. */
function adds(list: XmlElement[], charge: boolean, i: Invoice): boolean {
  const parts = i.charges.filter((c) => c.charge === charge).map((c) => c.amount)
  return some(list) ? equal(numberOf(list), chargeSum(i, charge)) && signFits(i, list, parts) : !some(parts)
}

const totals: Rule<Totals>[] = [
  { id: 'BR-CO-10', ok: (t, i) => !readable(t.lines, ...i.lines.map((l) => l.net)) || equal(numberOf(t.lines), lineSum(i)), text: (t, i) => `Die Summe der Positionen (BT-106) ${stated(t.lines)}, die Positionen ergeben ${show(lineSum(i))}.`, at: (t) => t.lines[0] },
  { id: 'BR-CO-11', ok: (t, i) => !readable(t.allowances, ...i.charges.map((c) => c.amount)) || adds(t.allowances, false, i), text: (t, i) => `Die Summe der Nachlässe (BT-107) ${stated(t.allowances)}, die einzelnen Nachlässe ergeben ${show(chargeSum(i, false))}.`, at: (t) => t.allowances[0] },
  { id: 'BR-CO-12', ok: (t, i) => !readable(t.charges, ...i.charges.map((c) => c.amount)) || adds(t.charges, true, i), text: (t, i) => `Die Summe der Zuschläge (BT-108) ${stated(t.charges)}, die einzelnen Zuschläge ergeben ${show(chargeSum(i, true))}.`, at: (t) => t.charges[0] },
  { id: 'BR-CO-13', ok: (t, i) => !readable(t.net, t.lines, t.allowances, t.charges) || (some(t.lines) && equal(numberOf(t.net), i.syntax === 'ubl' && !some(t.allowances) && !some(t.charges) ? numberOf(t.lines) : net(t))), text: (t) => `Der Gesamtbetrag ohne Umsatzsteuer (BT-109) ${stated(t.net)}. Positionen minus Nachlässe plus Zuschläge ergeben ${show(net(t))}.`, at: (t) => t.net[0] },
  { id: 'BR-CO-16', ok: (t, i) => !readable(t.payable, t.gross, t.prepaid, t.rounding) || dueFits(t, i), text: (t) => `Der fällige Betrag (BT-115) ${stated(t.payable)}. Gesamtbetrag minus Anzahlungen${some(t.rounding) ? ' plus Rundung' : ''} ergibt ${show(due(t))}.`, at: (t) => t.payable[0] },
]
function dueFits(t: Totals, i: Invoice): boolean {
  const [payable, gross] = [numberOf(t.payable), numberOf(t.gross)]
  if (!payable || !gross) return false
  if (i.syntax === 'cii') return equal(payable, due(t))
  // UBL rounds each side once there is something to subtract.
  const left = some(t.rounding) ? cents(subtract(payable, or0(t.rounding))) : payable
  return equal(left, some(t.prepaid) ? cents(subtract(gross, or0(t.prepaid))) : gross)
}

const grossSum = (i: Invoice) => add(or0(i.totals[0]?.net ?? []), or0(inCurrency(i).slice(0, 1)))
const whole: Rule<Invoice>[] = [
  {
    id: 'BR-CO-15', at: (i) => i.totals[0]?.gross[0] ?? i.totals[0]?.node,
    ok: (i) => {
      const t = i.totals[0]
      if (!some(i.currency) || !readable(t?.gross ?? [], t?.net ?? [], inCurrency(i))) return true
      const gross = numberOf(t?.gross ?? [])
      const fits = inCurrency(i).length === 1 && some(t?.net ?? []) && equal(gross, cents(grossSum(i)))
      return fits || (i.syntax === 'cii' && equal(gross, numberOf(t?.net ?? [])))
    },
    text: (i) => {
      const found = inCurrency(i).length
      if (found !== 1) return `Der Gesamtbetrag der Umsatzsteuer (BT-110) muss genau einmal in der Währung der Rechnung (${textOf(i.currency)}) dastehen, gefunden: ${found}.`
      return `Der Gesamtbetrag mit Umsatzsteuer (BT-112) ${stated(i.totals[0]?.gross ?? [])}. Nettobetrag plus Umsatzsteuer ergibt ${show(grossSum(i))}.`
    },
  },
]

interface TaxTotal {
  node: XmlElement
  amount: XmlElement[]
  groups: Breakdown[]
}
/** UBL has the groups inside their total, CII next to it. */
const taxTotalsOf = (i: Invoice): TaxTotal[] => (i.syntax === 'cii'
  ? i.taxTotals.map((node) => ({ node, amount: [node], groups: i.breakdown }))
  : find(i.root, 'TaxTotal').map((node) => ({ node, amount: find(node, 'TaxAmount'), groups: i.breakdown.filter((b) => b.node.parent === node) })))
const groupSum = (groups: Breakdown[]) => cents(sum(groups.map((b) => or0(b.amount))))
const taxTotals: Rule<TaxTotal>[] = [
  {
    id: 'BR-CO-14', at: (t) => t.amount[0], text: ({ amount, groups }) => `Der Gesamtbetrag der Umsatzsteuer (BT-110) ${stated(amount)}, die einzelnen Steuerbeträge ergeben ${show(groupSum(groups))}.`,
    ok: ({ amount, groups }, i) => {
      if (!readable(amount, ...groups.map((b) => b.amount)) || (i.syntax === 'cii' ? amount[0]!.attrs.currencyID !== currencyOf(i) : !some(groups))) return true
      return equal(numberOf(amount), groupSum(groups)) && signFits(i, amount, groups.map((b) => b.amount))
    },
  },
]

const breakdown: Rule<Breakdown>[] = [
  {
    id: 'BR-CO-17', at: (b) => b.amount[0], text: (b) => `Umsatzsteuer: Der Steuerbetrag (BT-117) ${stated(b.amount)}. Er muss Nettobetrag (${said(b.base)}) mal Steuersatz${b.tax?.rate[0] ? ` (${textOf(b.tax.rate)} %)` : ''} sein.`,
    ok: (b, i) => {
      const rates = b.tax?.vat ? b.tax.rate : []
      if (skipped(b, i) || !readable(b.amount, b.base, rates)) return true
      const [amount, base, rate] = [numberOf(b.amount), numberOf(b.base), numberOf(rates)]
      if (!amount) return false
      const nothing = isZero(round(amount, 0))
      if (!rate || isZero(round(rate, 0))) return nothing
      return base !== null && withinOne(amount, base, rate, i.syntax === 'cii')
    },
  },
]

/** More than two decimals, counted as written: 1.500 has three. */
const fine = (list: XmlElement[]) => decimalsOf(list[0]) <= 2
const decimals = <T>(id: string, name: string, pick: (thing: T) => XmlElement[], when: (thing: T, invoice: Invoice) => boolean = () => true): Rule<T> => ({
  id, ok: (thing, invoice) => !when(thing, invoice) || fine(pick(thing)), text: (thing) => `${name} hat mehr als zwei Nachkommastellen: ${textOf(pick(thing))}.`, at: (thing) => pick(thing)[0],
})
const on = (level: Charge['level'], charge: boolean) => (c: Charge, i: Invoice) => c.level === level && c.charge === charge && (i.syntax === 'ubl' || c.spelled)
const totalDecimals: Rule<Totals>[] = [
  decimals('BR-DEC-09', 'Die Summe der Positionen (BT-106)', (t) => t.lines), decimals('BR-DEC-10', 'Die Summe der Nachlässe (BT-107)', (t) => t.allowances), decimals('BR-DEC-11', 'Die Summe der Zuschläge (BT-108)', (t) => t.charges),
  decimals('BR-DEC-12', 'Der Gesamtbetrag ohne Umsatzsteuer (BT-109)', (t) => t.net), decimals('BR-DEC-14', 'Der Gesamtbetrag mit Umsatzsteuer (BT-112)', (t) => t.gross), decimals('BR-DEC-16', 'Der gezahlte Betrag (BT-113)', (t) => t.prepaid),
  decimals('BR-DEC-17', 'Der Rundungsbetrag (BT-114)', (t) => t.rounding), decimals('BR-DEC-18', 'Der fällige Betrag (BT-115)', (t) => t.payable),
]
const chargeDecimals: Rule<Charge>[] = [
  decimals('BR-DEC-01', 'Ein Nachlass (BT-92)', (c) => c.amount, on('document', false)), decimals('BR-DEC-02', 'Der Grundbetrag eines Nachlasses (BT-93)', (c) => c.base, on('document', false)),
  decimals('BR-DEC-05', 'Ein Zuschlag (BT-99)', (c) => c.amount, on('document', true)), decimals('BR-DEC-06', 'Der Grundbetrag eines Zuschlags (BT-100)', (c) => c.base, on('document', true)),
  decimals('BR-DEC-24', 'Der Nachlass einer Position (BT-136)', (c) => c.amount, on('line', false)), decimals('BR-DEC-25', 'Der Grundbetrag eines Nachlasses (BT-137)', (c) => c.base, on('line', false)),
  decimals('BR-DEC-27', 'Der Zuschlag einer Position (BT-141)', (c) => c.amount, on('line', true)), decimals('BR-DEC-28', 'Der Grundbetrag eines Zuschlags (BT-142)', (c) => c.base, on('line', true)),
]
const breakdownDecimals: Rule<Breakdown>[] = [decimals('BR-DEC-19', 'Der Nettobetrag einer Steuerkategorie (BT-116)', (b) => b.base, (b, i) => !skipped(b, i)), decimals('BR-DEC-20', 'Der Steuerbetrag einer Steuerkategorie (BT-117)', (b) => b.amount, (b, i) => !skipped(b, i))]
const lineDecimals: Rule<Line>[] = [{ ...decimals<Line>('BR-DEC-23', 'Der Nettobetrag (BT-131)', (l) => l.net), text: (l) => `${where(l)}Der Nettobetrag (BT-131) hat mehr als zwei Nachkommastellen: ${textOf(l.net)}.` }]
/** The UBL rules of the same number look in the wrong place and never fire; UBL-DT-01 catches the case there. */
const taxDecimals = (id: string, name: string, currency: (i: Invoice) => XmlElement[], others: boolean): Rule<Totals> => ({
  id, only: 'cii', text: `${name} hat mehr als zwei Nachkommastellen.`, at: (_, i) => i.taxTotals[0],
  ok: (t, i) => {
    const list = i.taxTotals.filter((e) => e.parent === t.node)
    const code = currency(i)[0]?.text
    if (!some(list) || (others ? false : code === undefined)) return true
    return list.some((e) => (code !== undefined && e.attrs.currencyID === code ? compare(decimal(e.text) ?? zero, cents(decimal(e.text) ?? zero)) === 0 : others))
  },
})

export function sums(invoice: Invoice, findings: Finding[]): void {
  apply(totals, invoice.totals, invoice, findings)
  applyOnce(whole, invoice, findings)
  apply(taxTotals, taxTotalsOf(invoice), invoice, findings)
  apply(breakdown, invoice.everyBreakdown, invoice, findings)
  apply([...totalDecimals, taxDecimals('BR-DEC-13', 'Der Gesamtbetrag der Umsatzsteuer (BT-110)', (i) => i.currency, true), taxDecimals('BR-DEC-15', 'Der Gesamtbetrag der Umsatzsteuer in der zweiten Währung (BT-111)', (i) => i.taxCurrency, false)], invoice.totals, invoice, findings)
  apply(chargeDecimals, invoice.everyCharge, invoice, findings)
  apply(breakdownDecimals, invoice.everyBreakdown, invoice, findings)
  apply(lineDecimals, invoice.lines, invoice, findings)
}
