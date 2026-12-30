import { type Cents, round, sum } from '../money.ts'
import type { Bwa } from './bwa.ts'
import { bwaRow } from './bwa.ts'
import { position, type Statement } from './statements.ts'

export type RatioUnit = 'percent' | 'days' | 'money' | 'factor'
export interface RatioInput {
  /** null for clients without a balance sheet. */
  balance: Statement | null
  bwa: Bwa
  /** Month index inside the fiscal year. */
  index: number
  /** Days from the start of the year to the end of that month. */
  days: number
  /** Invoiced to customers and by suppliers in that time, with VAT. */
  billed: Cents
  received: Cents
}
export interface Ratio {
  id: string
  group: string
  label: string
  unit: RatioUnit
  value: number | null
  formula: string
  /** The figures behind it. */
  parts: { label: string; amount: Cents }[]
  /** Which direction is better. */
  good: 'up' | 'down'
  /** Rule of thumb; a value on the wrong side is worth a look. */
  guide?: { min?: number; max?: number; text: string }
}

const upTo = (values: Cents[], index: number) => sum(values.slice(0, index + 1))
const share = (part: Cents, whole: Cents, digits = 1) => (whole <= 0 ? null : round((part / whole) * 100, digits))

/** Key figures from balance sheet and BWA, each with its formula. */
export function buildRatios({ balance, bwa, index, days, billed, received }: RatioInput): Ratio[] {
  const cum = (id: string) => upTo(bwaRow(bwa, id).months, index)
  const output = cum('gesamtleistung')
  const goods = cum('material')
  const gross = cum('rohertrag')
  const staff = cum('personal')
  const costs = cum('gesamtkosten')
  const delivery = cum('warenabgabe')
  const interest = cum('zinsaufwand')
  const depreciation = cum('abschreibung')
  const beforeTax = cum('ergebnis_vor_steuern')
  const result = cum('vorl_ergebnis')
  const ebit = beforeTax + interest
  const yearly = (amount: Cents) => round((amount * 365) / Math.max(1, days))
  const variable = goods + delivery
  const contribution = output - variable
  const fixed = costs - delivery
  const breakEven = contribution > 0 && output > 0 ? round((fixed * output) / contribution) : null

  const list: Ratio[] = [
    { id: 'grossMargin', group: 'Ertrag', label: 'Rohertragsquote', unit: 'percent', value: share(gross, output), formula: 'Rohertrag ÷ Gesamtleistung × 100', parts: [{ label: 'Rohertrag', amount: gross }, { label: 'Gesamtleistung', amount: output }], good: 'up' },
    { id: 'staffShare', group: 'Ertrag', label: 'Personalquote', unit: 'percent', value: share(staff, output), formula: 'Personalkosten ÷ Gesamtleistung × 100', parts: [{ label: 'Personalkosten', amount: staff }, { label: 'Gesamtleistung', amount: output }], good: 'down' },
    { id: 'margin', group: 'Ertrag', label: 'Umsatzrendite', unit: 'percent', value: share(beforeTax, output), formula: 'Ergebnis vor Steuern ÷ Gesamtleistung × 100', parts: [{ label: 'Ergebnis vor Steuern', amount: beforeTax }, { label: 'Gesamtleistung', amount: output }], good: 'up', guide: { min: 0, text: 'unter 0 % arbeitet das Unternehmen mit Verlust' } },
    { id: 'ebitda', group: 'Ertrag', label: 'EBITDA', unit: 'money', value: ebit + depreciation, formula: 'Ergebnis vor Steuern + Zinsaufwand + Abschreibungen', parts: [{ label: 'Ergebnis vor Steuern', amount: beforeTax }, { label: 'Zinsaufwand', amount: interest }, { label: 'Abschreibungen', amount: depreciation }], good: 'up' },
    { id: 'breakEven', group: 'Ertrag', label: 'Gewinnschwelle', unit: 'money', value: breakEven, formula: 'Fixkosten ÷ (Deckungsbeitrag ÷ Gesamtleistung); variabel sind Wareneinsatz und Kosten der Warenabgabe', parts: [{ label: 'Fixkosten', amount: fixed }, { label: 'Deckungsbeitrag', amount: contribution }, { label: 'Gesamtleistung', amount: output }], good: 'down' },
    { id: 'safety', group: 'Ertrag', label: 'Abstand zur Gewinnschwelle', unit: 'percent', value: breakEven === null ? null : share(output - breakEven, output), formula: '(Gesamtleistung − Gewinnschwelle) ÷ Gesamtleistung × 100', parts: [{ label: 'Gesamtleistung', amount: output }, { label: 'Gewinnschwelle', amount: breakEven ?? 0 }], good: 'up', guide: { min: 0, text: 'unter 0 % decken die Umsätze die Kosten nicht' } },
    { id: 'cashflow', group: 'Ertrag', label: 'Cashflow, vereinfacht', unit: 'money', value: result + depreciation, formula: 'Vorläufiges Ergebnis + Abschreibungen', parts: [{ label: 'Vorläufiges Ergebnis', amount: result }, { label: 'Abschreibungen', amount: depreciation }], good: 'up' },
  ]
  if (!balance) return list

  const at = (id: string) => position(balance, id)?.amount ?? 0
  const deficit = at('aktiva.F') + at('aktiva.G')
  const total = balance.total.aktiva - deficit
  const equity = at('passiva.A') - deficit
  const money = at('aktiva.B.IV')
  const receivables = at('aktiva.B.II') + at('aktiva.C')
  const stock = at('aktiva.B.I')
  const customers = at('aktiva.B.II.1')
  const suppliers = at('passiva.C.4')
  const long = sum(balance.terms.map((t) => t.long))
  const short = at('passiva.C') - long + at('passiva.B') - at('passiva.B.1') + at('passiva.D')
  const fixedAssets = at('aktiva.A')
  const debt = total - equity
  const perDay = (balanceSum: Cents, turnover: Cents) => (turnover <= 0 ? null : round((balanceSum * days) / turnover))
  return [
    { id: 'equityRatio', group: 'Kapital', label: 'Eigenkapitalquote', unit: 'percent', value: share(equity, total), formula: 'Eigenkapital ÷ Bilanzsumme × 100', parts: [{ label: 'Eigenkapital', amount: equity }, { label: 'Bilanzsumme', amount: total }], good: 'up', guide: { min: 20, text: 'Banken sehen gern 20 % und mehr' } },
    { id: 'gearing', group: 'Kapital', label: 'Verschuldungsgrad', unit: 'factor', value: equity <= 0 ? null : round(debt / equity, 2), formula: 'Fremdkapital ÷ Eigenkapital', parts: [{ label: 'Fremdkapital', amount: debt }, { label: 'Eigenkapital', amount: equity }], good: 'down' },
    { id: 'coverage', group: 'Kapital', label: 'Anlagendeckung II', unit: 'percent', value: share(equity + long, fixedAssets), formula: '(Eigenkapital + langfristiges Fremdkapital) ÷ Anlagevermögen × 100', parts: [{ label: 'Eigenkapital', amount: equity }, { label: 'Langfristiges Fremdkapital', amount: long }, { label: 'Anlagevermögen', amount: fixedAssets }], good: 'up', guide: { min: 100, text: 'unter 100 % ist Anlagevermögen kurzfristig finanziert' } },
    { id: 'roi', group: 'Kapital', label: 'Gesamtkapitalrendite (ROI)', unit: 'percent', value: share(yearly(ebit), total), formula: '(Ergebnis vor Steuern + Zinsaufwand), aufs Jahr gerechnet ÷ Bilanzsumme × 100', parts: [{ label: 'Ergebnis vor Steuern', amount: beforeTax }, { label: 'Zinsaufwand', amount: interest }, { label: 'Bilanzsumme', amount: total }], good: 'up' },
    { id: 'roe', group: 'Kapital', label: 'Eigenkapitalrendite', unit: 'percent', value: share(yearly(beforeTax), equity), formula: 'Ergebnis vor Steuern, aufs Jahr gerechnet ÷ Eigenkapital × 100', parts: [{ label: 'Ergebnis vor Steuern', amount: beforeTax }, { label: 'Eigenkapital', amount: equity }], good: 'up' },
    { id: 'liquidity1', group: 'Liquidität', label: 'Liquidität 1. Grades', unit: 'percent', value: share(money, short), formula: 'Flüssige Mittel ÷ kurzfristige Schulden × 100', parts: [{ label: 'Flüssige Mittel', amount: money }, { label: 'Kurzfristige Schulden', amount: short }], good: 'up', guide: { min: 20, text: 'üblich sind 20 % und mehr' } },
    { id: 'liquidity2', group: 'Liquidität', label: 'Liquidität 2. Grades', unit: 'percent', value: share(money + receivables, short), formula: '(Flüssige Mittel + kurzfristige Forderungen) ÷ kurzfristige Schulden × 100', parts: [{ label: 'Flüssige Mittel', amount: money }, { label: 'Kurzfristige Forderungen', amount: receivables }, { label: 'Kurzfristige Schulden', amount: short }], good: 'up', guide: { min: 100, text: 'unter 100 % reichen Geld und Forderungen nicht für die Schulden' } },
    { id: 'liquidity3', group: 'Liquidität', label: 'Liquidität 3. Grades', unit: 'percent', value: share(money + receivables + stock, short), formula: '(Flüssige Mittel + kurzfristige Forderungen + Vorräte) ÷ kurzfristige Schulden × 100', parts: [{ label: 'Flüssige Mittel', amount: money }, { label: 'Kurzfristige Forderungen', amount: receivables }, { label: 'Vorräte', amount: stock }, { label: 'Kurzfristige Schulden', amount: short }], good: 'up', guide: { min: 120, text: 'üblich sind 120 % und mehr' } },
    { id: 'workingCapital', group: 'Liquidität', label: 'Working Capital', unit: 'money', value: money + receivables + stock - short, formula: 'Flüssige Mittel + Forderungen + Vorräte − kurzfristige Schulden', parts: [{ label: 'Flüssige Mittel', amount: money }, { label: 'Kurzfristige Forderungen', amount: receivables }, { label: 'Vorräte', amount: stock }, { label: 'Kurzfristige Schulden', amount: short }], good: 'up', guide: { min: 0, text: 'unter 0 sind die Schulden höher als das Umlaufvermögen' } },
    { id: 'dso', group: 'Liquidität', label: 'Kunden zahlen nach (DSO)', unit: 'days', value: perDay(customers, billed), formula: 'Forderungen aus L+L ÷ berechnete Umsätze (brutto) × Tage', parts: [{ label: 'Forderungen aus L+L', amount: customers }, { label: 'Berechnet, brutto', amount: billed }], good: 'down', guide: { max: 45, text: 'über 45 Tagen lohnt ein Blick auf die offenen Posten' } },
    { id: 'dpo', group: 'Liquidität', label: 'Lieferanten bezahlt nach (DPO)', unit: 'days', value: perDay(suppliers, received), formula: 'Verbindlichkeiten aus L+L ÷ Eingangsrechnungen (brutto) × Tage', parts: [{ label: 'Verbindlichkeiten aus L+L', amount: suppliers }, { label: 'Eingangsrechnungen, brutto', amount: received }], good: 'down' },
    ...list,
  ]
}

/** true when the value is on the wrong side of its rule of thumb. */
export const outOfLine = (r: Pick<Ratio, 'value' | 'guide'>): boolean => r.value !== null && r.guide !== undefined && ((r.guide.min !== undefined && r.value < r.guide.min) || (r.guide.max !== undefined && r.value > r.guide.max))
