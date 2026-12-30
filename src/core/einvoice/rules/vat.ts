import { absolute, add, cents, compare, type Decimal, equal, exact, isZero, percentOf, show, subtract, sum, toNumber, zero } from './decimal.ts'
import { type Breakdown, type Charge, find, type Invoice, minusZero, numberOf, some, stated, type Tax, textOf, tidy } from './model.ts'
import type { Finding, Rule } from './rule.ts'
import { apply, applyOnce } from './rule.ts'

/**
 * The ten rules every tax category has, written once and spelled out for each category. The official UBL and CII rules
 * differ in places (tolerances, zero rates); the differences are kept, so that the verdict is the same.
 */
interface Category {
  code: string
  /** Middle part of the rule numbers. */
  id: string
  name: string
  /** What the rate has to be. */
  rate: 'positive' | 'zero' | 'none' | 'any'
  /** Whose tax numbers it takes. */
  ids: 'seller' | 'sellerVat' | 'both' | 'reverse' | 'nobody'
  /** Several groups in the breakdown, one for each rate. */
  many?: boolean
  /** Needs a reason for the exemption. */
  reason?: boolean
}
const categories: Category[] = [
  { code: 'S', id: 'S', name: 'normal besteuert (S)', rate: 'positive', ids: 'seller', many: true },
  { code: 'Z', id: 'Z', name: 'Nullsatz (Z)', rate: 'zero', ids: 'seller' },
  { code: 'E', id: 'E', name: 'steuerfrei (E)', rate: 'zero', ids: 'seller', reason: true },
  { code: 'AE', id: 'AE', name: 'Steuerschuld beim Empfänger (AE)', rate: 'zero', ids: 'reverse', reason: true },
  { code: 'K', id: 'IC', name: 'innergemeinschaftliche Lieferung (K)', rate: 'zero', ids: 'both', reason: true },
  { code: 'G', id: 'G', name: 'Ausfuhr (G)', rate: 'zero', ids: 'sellerVat', reason: true },
  { code: 'O', id: 'O', name: 'nicht steuerbar (O)', rate: 'none', ids: 'nobody', reason: true },
  { code: 'L', id: 'AF', name: 'Kanarische Inseln (L)', rate: 'any', ids: 'seller', many: true },
  { code: 'M', id: 'AG', name: 'Ceuta und Melilla (M)', rate: 'any', ids: 'seller', many: true },
]

const needs: Record<Category['ids'], string> = {
  seller: 'braucht es die USt-IdNr. oder Steuernummer des Verkäufers (BT-31, BT-32)',
  sellerVat: 'braucht es die USt-IdNr. des Verkäufers (BT-31)',
  both: 'braucht es die USt-IdNr. des Verkäufers (BT-31) und des Käufers (BT-48)',
  reverse: 'braucht es die USt-IdNr. oder Steuernummer des Verkäufers (BT-31, BT-32) und die USt-IdNr. oder Registernummer des Käufers (BT-48, BT-47)',
  nobody: 'darf keine USt-IdNr. in der Rechnung stehen (BT-31, BT-48, BT-63)',
}
function hasIds(kind: Category['ids'], i: Invoice): boolean {
  const deputy = i.representatives.some((r) => some(r.vat))
  if (kind === 'nobody') return !some(i.seller.vat) && !deputy && !some(i.buyer.vat)
  if (kind === 'seller') return some(i.seller.tax) || deputy
  if (kind === 'reverse') return (some(i.seller.tax) || deputy) && (some(i.buyer.vat) || some(i.buyer.legalIds))
  return (some(i.seller.vat) || deputy) && (kind === 'sellerVat' || some(i.buyer.vat))
}

function rateFits(c: Category, tax: Tax, i: Invoice): boolean {
  if (c.rate === 'none') return !some(tax.rate)
  const rate = numberOf(tax.rate)
  if (!rate) return false
  if (c.rate === 'zero') return isZero(rate) && (i.syntax === 'ubl' || !minusZero(tax.rate))
  // The CII rules want a rate above zero for the Canary Islands, those for UBL do not.
  return c.rate === 'positive' || (c.code === 'L' && i.syntax === 'cii') ? rate.digits > 0n : rate.digits >= 0n && !minusZero(tax.rate)
}
const rateText: Record<Category['rate'], string> = { positive: 'muss der Steuersatz über 0 liegen', zero: 'muss der Steuersatz 0 sein', none: 'darf kein Steuersatz angegeben sein, auch nicht 0', any: 'muss ein Steuersatz angegeben sein' }

/** Codes in CII are compared as written, those in UBL without blanks. */
const holds = (list: Tax[], code: string, vatOnly: boolean) => list.filter((t) => t.code === code && (t.vat || !vatOnly)).length

function breakdownFits(c: Category, i: Invoice): boolean {
  const strict = i.syntax === 'ubl' && c.code !== 'S'
  const lines = holds(i.lineTaxes, c.code, strict)
  const charges = holds(i.everyCharge.flatMap((x) => x.taxes), c.code, strict)
  const groups = holds(i.breakdown.flatMap((b) => b.tax ?? []), c.code, strict)
  const used = lines + charges > 0
  // For L and M the code has to be written without blanks here.
  const written = c.code === 'S' ? groups : i.breakdown.filter((b) => b.tax?.codes[0]?.text === c.code && (b.tax.vat || c.code === 'L')).length
  if (i.syntax === 'ubl') return c.many ? (used ? written > 0 : groups === 0) : used ? groups === 1 : groups <= 1
  if (c.many) return (!lines || lines + groups >= 2) && (!charges || charges + groups >= 2)
  if (c.code === 'O') return groups === 0 || (groups === 1 && used)
  return groups === 0 ? !used : groups === 1 && used
}

/** What lines and document level charges add up to for one category, and for one rate when it is given. */
function collected(i: Invoice, code: string, rate: Decimal | null): { lines: Decimal; charges: Decimal; hasLines: boolean; hasCharges: boolean } {
  const fits = (list: Tax[]) => list.some((t) => t.code === code) && (rate === null || list.some((t) => equal(numberOf(t.rate), rate)))
  const lines = i.lines.filter((l) => fits(l.taxes))
  const charges = i.charges.filter((c) => fits(c.taxes) && c.charge !== null)
  const total = (list: Charge[]) => sum(list.map((c) => numberOf(c.amount) ?? zero))
  const side = (charge: boolean) => total(charges.filter((c) => c.charge === charge))
  const round = i.syntax === 'cii' ? cents : (d: Decimal) => d
  return { lines: round(sum(lines.map((l) => numberOf(l.net) ?? zero))), charges: subtract(round(side(true)), round(side(false))), hasLines: some(lines), hasCharges: some(charges) }
}

/**
 * Less than one currency unit apart. The official rules take 1 from the amount as a floating point number, so an amount
 * that is off by exactly 1 may pass; that is why it is done the same way here.
 */
function near(base: Decimal, expected: Decimal, i: Invoice): boolean {
  const value = toNumber(base)
  if (i.syntax === 'cii') return value - 1 < toNumber(expected) && value + 1 > toNumber(expected)
  return compare(exact(value - 1), expected) < 0 && compare(exact(value + 1), expected) > 0
}
function baseFits(c: Category, b: Breakdown, i: Invoice): boolean {
  const base = numberOf(b.base)
  if (c.many) {
    // For L and M the CII rule looks for the rate in the wrong place and never applies.
    if (!b.tax || !some(b.tax.rate) || (i.syntax === 'cii' && c.code !== 'S')) return true
    const rate = numberOf(b.tax.rate)
    if (!base || !rate) return false
    const parts = collected(i, c.code, rate)
    const expected = add(parts.lines, parts.charges)
    if (i.syntax === 'cii') return equal(base, expected) && !minusZero(b.base)
    if (c.code !== 'S') return some(i.lines) && near(base, expected, i)
    // UBL also accepts the charges alone.
    return ((parts.hasLines || parts.hasCharges) && near(base, expected, i)) || (parts.hasCharges && near(base, parts.charges, i))
  }
  const parts = collected(i, c.code, null)
  const expected = add(parts.lines, parts.charges)
  if (!base) return false
  if (i.syntax === 'cii' && c.code !== 'O') return near(base, expected, i)
  return equal(base, expected) && (i.syntax === 'cii' ? !minusZero(b.base) : some(i.lines))
}
function amountFits(c: Category, b: Breakdown, i: Invoice): boolean {
  const amount = numberOf(b.amount)
  if (!c.many) return isZero(amount) && (i.syntax === 'ubl' || !minusZero(b.amount))
  if (i.syntax === 'cii' && c.code !== 'S') return true
  const [base, rate] = [numberOf(b.base), numberOf(b.tax?.rate ?? [])]
  return amount !== null && base !== null && rate !== null && withinOne(amount, base, rate, false)
}
/** Tax = base x rate, less than one unit apart; with `inclusive` exactly one unit is still fine. */
export function withinOne(amount: Decimal, base: Decimal, rate: Decimal, inclusive: boolean): boolean {
  const one: Decimal = { digits: 1n, scale: 0 }
  const expected = cents(percentOf(absolute(base), rate))
  const [low, high] = [compare(subtract(absolute(amount), one), expected), compare(add(absolute(amount), one), expected)]
  return inclusive ? low <= 0 && high >= 0 : low < 0 && high > 0
}

const isCode = (tax: Tax | undefined, c: Category, vatOnly = true): boolean => tax?.code === c.code && (tax.vat || !vatOnly)

function rulesOf(c: Category): { once: Rule<Invoice>[]; lines: Rule<Tax>[]; charges: Rule<Charge>[]; groups: Rule<Breakdown>[] } {
  const id = (n: string) => `BR-${c.id}-${n}`
  const [idText, rate] = [`Für „${c.name}“ ${needs[c.ids]}.`, `Bei „${c.name}“ ${rateText[c.rate]}`]
  const uses = (list: Tax[]) => list.some((t) => isCode(t, c))
  const chargeRules = (charge: boolean, ids: string, rateId: string, bt: string): Rule<Charge>[] => [
    { id: ids, only: 'cii', ok: (x, i) => x.charge !== charge || x.node.name === 'AppliedTradeAllowanceCharge' || !uses(x.taxes) || hasIds(c.ids, i), text: idText },
    { id: rateId, ok: (x, i) => x.charge !== charge || x.node.name === 'AppliedTradeAllowanceCharge' || x.taxes.every((t) => !isCode(t, c) || rateFits(c, t, i)), text: `${charge ? 'Zuschlag' : 'Nachlass'}: ${rate} (${bt}).` },
  ]
  const charged = (i: Invoice, charge: boolean) => i.everyCharge.filter((x) => x.charge === charge).flatMap((x) => x.taxes)
  // S, Z: the CII rule does not ask for the tax scheme.
  const inGroup = (b: Breakdown, i: Invoice) => isCode(b.tax, c, i.syntax === 'ubl' || !['S', 'Z'].includes(c.code))
  return {
    once: [
      { id: id('01'), ok: (i) => breakdownFits(c, i), text: `Die Steuerkategorie „${c.name}“ muss in den Positionen und in der Aufstellung der Umsatzsteuer (BG-23) stehen${c.many ? '' : ', dort genau einmal'}.`, at: (i) => i.breakdown.find((b) => b.tax?.code === c.code)?.node ?? i.lineTaxes.find((t) => t.code === c.code)?.node },
      // For S the rule also stumbles over a category without the scheme VAT.
      { id: id('02'), only: 'ubl', ok: (i) => (uses(i.lineTaxes) ? hasIds(c.ids, i) : c.code !== 'S' || !i.lineTaxes.some((t) => t.code === 'S')), text: idText },
      { id: id('03'), only: 'ubl', ok: (i) => !uses(charged(i, false)) || hasIds(c.ids, i), text: idText },
      // For L the rule misses a code with blanks around it.
      { id: id('04'), only: 'ubl', ok: (i) => !uses(c.code === 'L' ? charged(i, true).filter((t) => t.codes[0]?.text === 'L') : charged(i, true)) || hasIds(c.ids, i), text: idText },
    ],
    lines: [
      { id: id('02'), only: 'cii', ok: (t, i) => !isCode(t, c) || hasIds(c.ids, i), text: idText },
      { id: id('05'), ok: (t, i) => !isCode(t, c) || rateFits(c, t, i), text: `Position: ${rate} (BT-152).`, at: (t) => t.rate[0] ?? t.node },
    ],
    charges: [...chargeRules(false, id('03'), id('06'), 'BT-96'), ...chargeRules(true, id('04'), id('07'), 'BT-103')],
    groups: [
      {
        id: id('08'), ok: (b, i) => !inGroup(b, i) || baseFits(c, b, i), at: (b) => b.base[0],
        text: (b, i) => {
          const parts = collected(i, c.code, c.many ? numberOf(b.tax!.rate) : null)
          return `Umsatzsteuer „${c.name}“${c.many && b.tax!.rate[0] ? ` zu ${textOf(b.tax!.rate)} %` : ''}: Der Nettobetrag (BT-116) ${stated(b.base)}, Positionen, Nachlässe und Zuschläge ergeben ${show(add(parts.lines, parts.charges))}.`
        },
      },
      {
        id: id('09'), ok: (b, i) => !inGroup(b, i) || amountFits(c, b, i), at: (b) => b.amount[0],
        text: (b) => (c.many ? `Umsatzsteuer „${c.name}“: Der Steuerbetrag (BT-117) ${stated(b.amount)}. Er muss Nettobetrag mal Steuersatz sein.` : `Bei „${c.name}“ muss der Steuerbetrag (BT-117) 0 sein.`),
      },
      {
        id: id('10'), ok: (b, i) => !inGroup(b, i) || Boolean(c.reason) === (some(b.reason) || some(b.reasonCode)), at: (b) => b.reason[0] ?? b.reasonCode[0],
        text: c.reason ? `Bei „${c.name}“ fehlt der Grund, warum keine Steuer anfällt (BT-120 als Text oder BT-121 als Code).` : `Bei „${c.name}“ darf kein Grund für eine Steuerbefreiung stehen (BT-120, BT-121).`,
      },
    ],
  }
}
const all = categories.map(rulesOf)

const other = (list: Tax[], i: Invoice) => list.some((t) => some(t.codes) && t.code !== 'O' && (i.syntax === 'cii' || t.vat))
const groupsOf = (i: Invoice, code: string) => i.breakdown.filter((b) => b.tax?.code === code && b.tax.vat)
/** Not subject to VAT excludes every other category. In CII two of the four rules look at all of them at once. */
const alone = (id: string, what: string, taxes: (i: Invoice) => Tax[], everywhere: (i: Invoice) => Tax[]): Rule<Invoice> => ({
  id, ok: (i) => !some(groupsOf(i, 'O')) || !other(i.syntax === 'ubl' ? taxes(i) : everywhere(i), i),
  text: `Enthält eine Rechnung nicht steuerbare Umsätze (O), darf ${what} keine andere Steuerkategorie haben. Bitte zwei Rechnungen schreiben.`, at: (i) => groupsOf(i, 'O')[0]?.node,
})
const allTaxes = (i: Invoice) => [...i.lineTaxes, ...i.breakdown.flatMap((b) => b.tax ?? [])]
const allCharges = (i: Invoice) => i.everyCharge.flatMap((c) => c.taxes)
const uses = (i: Invoice, code: string) => (i.syntax === 'cii' ? i.named('CategoryCode').some((e) => e.text === code) : [...i.named('TaxCategory'), ...i.named('ClassifiedTaxCategory')].some((n) => find(n, 'ID').some((e) => e.text === code)))

const special: Rule<Invoice>[] = [
  alone('BR-O-11', 'die Aufstellung der Umsatzsteuer', (i) => i.breakdown.flatMap((b) => b.tax ?? []), allTaxes),
  alone('BR-O-12', 'eine Position', (i) => i.lineTaxes, allTaxes),
  alone('BR-O-13', 'ein Nachlass', (i) => i.everyCharge.filter((c) => c.charge === false).flatMap((c) => c.taxes), allCharges),
  alone('BR-O-14', 'ein Zuschlag', (i) => i.everyCharge.filter((c) => c.charge === true).flatMap((c) => c.taxes), allCharges),
  {
    id: 'BR-IC-11', ok: (i) => !some(groupsOf(i, 'K')) || delivered(i),
    text: 'Bei einer innergemeinschaftlichen Lieferung (K) fehlt das Lieferdatum (BT-72) oder der Abrechnungszeitraum (BG-14).',
  },
  {
    id: 'BR-IC-12', ok: (i) => !some(groupsOf(i, 'K')) || i.deliveryAddresses.some((a) => (i.syntax === 'ubl' ? (a.country[0]?.text ?? '').length > 1 : some(a.country))),
    text: 'Bei einer innergemeinschaftlichen Lieferung (K) fehlt das Land der Lieferanschrift (BT-80).',
  },
  { id: 'BR-B-01', ok: (i) => !uses(i, 'B') || i.named(i.syntax === 'ubl' ? 'IdentificationCode' : 'CountryID').every((e) => e.text === 'IT'), text: 'Die Steuerkategorie B (Split Payment) gibt es nur bei Rechnungen innerhalb Italiens.' },
  { id: 'BR-B-02', ok: (i) => !uses(i, 'B') || !uses(i, 'S'), text: 'Die Steuerkategorien B (Split Payment) und S schließen sich in einer Rechnung aus.' },
]
const delivered = (i: Invoice) => {
  const periods = i.periods.filter((p) => !p.line)
  return i.syntax === 'ubl' ? tidy(i.deliveryDate[0]?.text).length > 1 || periods.some((p) => some(p.node.children)) : some(i.deliveryDate) || periods.some((p) => some(p.start) || some(p.end))
}

export function vat(invoice: Invoice, findings: Finding[]): void {
  const taxed = invoice.syntax === 'cii' ? invoice.lineTaxes : invoice.lineTaxes.filter((t) => t.node.parent?.parent?.name !== 'SubInvoiceLine')
  for (const rules of all) {
    applyOnce(rules.once, invoice, findings)
    apply(rules.lines, taxed, invoice, findings)
    apply(rules.charges, invoice.everyCharge, invoice, findings)
    apply(rules.groups, invoice.breakdown, invoice, findings)
  }
  applyOnce(special, invoice, findings)
}
