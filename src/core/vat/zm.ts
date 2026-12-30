import { compactNumber, isVatId } from '../checks.ts'
import { type Cents, sum } from '../money.ts'
import { parsePeriod } from './periods.ts'

/** L: goods, S: services § 3a Abs. 2 UStG, D: first buyer in a triangular deal. */
export type ZmKind = 'L' | 'S' | 'D'
export const zmKinds: Record<ZmKind, string> = { L: 'Lieferung', S: 'Sonstige Leistung', D: 'Dreiecksgeschäft' }

export interface ZmLine {
  vatId: string
  kind: ZmKind
  /** Whole euros in cents. */
  amount: Cents
}
export interface ZmSale {
  vatId: string | null
  kind: ZmKind
  base: Cents
}

/** One sum per VAT number and kind in whole euros (§ 18a Abs. 7 UStG). */
export function zmLines(sales: ZmSale[]): ZmLine[] {
  const groups = new Map<string, ZmLine>()
  for (const s of sales) {
    if (!s.vatId) continue
    const vatId = compactNumber(s.vatId)
    const key = `${vatId}|${s.kind}`
    const line = groups.get(key) ?? { vatId, kind: s.kind, amount: 0 }
    line.amount += s.base
    groups.set(key, line)
  }
  return [...groups.values()]
    .map((l) => ({ ...l, amount: Math.trunc(l.amount / 100) * 100 || 0 }))
    .filter((l) => l.amount !== 0)
    .sort((a, b) => a.vatId.localeCompare(b.vatId) || a.kind.localeCompare(b.kind))
}

/** Lines of a corrected report: only what changed, with the right total; what falls away is reported with 0. */
export function zmCorrection(filed: ZmLine[], now: ZmLine[]): ZmLine[] {
  const key = (l: ZmLine) => `${l.vatId}|${l.kind}`
  const before = new Map(filed.map((l) => [key(l), l]))
  const after = new Map(now.map((l) => [key(l), l]))
  return [...now.filter((l) => before.get(key(l))?.amount !== l.amount), ...filed.filter((l) => l.amount !== 0 && !after.has(key(l))).map((l) => ({ ...l, amount: 0 }))]
}

/** Codes of the reporting period: 1 to 4 quarters, 5 year, 21 to 32 months. */
export function zmPeriodCode(key: string): string {
  const { rhythm, number = 1 } = parsePeriod(key)
  return rhythm === 'month' ? String(20 + number) : rhythm === 'quarter' ? String(number) : '5'
}

/** § 18a Abs. 1 UStG: more than 50,000 euros of goods in this or one of the four quarters before means monthly. */
export const zmMonthly = (goodsByQuarter: Cents[]): boolean => goodsByQuarter.some((amount) => amount > 5_000_000)

export type ZmIssue = 'missing' | 'form' | 'german' | 'northernIreland'
export const zmIssues: Record<ZmIssue, string> = {
  missing: 'USt-IdNr. des Kunden fehlt',
  form: 'Aufbau der USt-IdNr. stimmt nicht',
  german: 'Deutsche USt-IdNr. gehört nicht in die Meldung',
  northernIreland: 'Nordirland (XI) nur bei Waren, nicht bei Leistungen',
}
export function zmIssue(vatId: string | null, kind: ZmKind): ZmIssue | null {
  if (!vatId?.trim()) return 'missing'
  const id = compactNumber(vatId)
  if (id.startsWith('DE')) return 'german'
  if (!isVatId(id)) return 'form'
  return id.startsWith('XI') && kind === 'S' ? 'northernIreland' : null
}

/** Upload file for "Zusammenfassende Meldung" in Mein ELSTER and BOP, version 3.0. */
export function zmCsv(lines: ZmLine[]): string {
  return ['#v3.0', '#ve3.2.1', 'Umsatzsteuer-Identifikationsnummer (USt-IdNr.),Summe (Euro),Art der Leistung', ...lines.map((l) => `${l.vatId},${l.amount / 100},${l.kind}`)].join('\n') + '\n'
}

/** Compares the reported sums with the fields of the VAT return: 41 goods, 21 services, 42 triangular. */
export function zmReconcile(values: Record<string, Cents>, lines: ZmLine[]): { kind: ZmKind; kz: string; declared: Cents; reported: Cents; difference: Cents }[] {
  return ([['L', '41'], ['S', '21'], ['D', '42']] as const).map(([kind, kz]) => {
    const declared = values[kz] ?? 0
    const reported = sum(lines.filter((l) => l.kind === kind).map((l) => l.amount))
    return { kind, kz, declared, reported, difference: declared - reported }
  })
}
