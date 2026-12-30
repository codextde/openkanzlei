import spec from '../../data/formats/dls.json' with { type: 'json' }
import { round } from '../money.ts'
import type { Church } from '../payroll/kinds.ts'
import { churchFields } from '../payroll/reports.ts'
import { inGross, isConversion, type PayLine, type Slip, taxOf } from '../payroll/slip.ts'
import { standardWageType, type TaxKind, type Unit, type WageKind } from '../payroll/wagetypes.ts'
import type { Cell } from './gdpdu.ts'

/** Every value of a pay slip as a wage type of the DLS: pay, deductions, and what the program worked out. */
export interface DlsEntry {
  /** Wage type; with a suffix when the same number was taxed in another way than usual (FAQ 7). */
  key: string
  nr: string
  name: string
  kind: WageKind
  tax: TaxKind
  lstb: string | null
  amount: number
  /** Only when quantity × rate × percent gives the amount. */
  calc: { unit: string; quantity: number; rate: number; percent: number } | null
  flatRate: number | null
}

const unitNames: Record<Unit, string> = { amount: '', hour: 'Stunden', day: 'Tage', km: 'Kilometer', trip: 'Fahrten', meal: 'Essen', piece: 'Stück' }
const flatRates: Partial<Record<TaxKind, number>> = { pauschal2: 2, pauschal15: 15, pauschal20: 20, pauschal25: 25, pauschal30: 30 }
const suffix: Record<TaxKind, string> = { laufend: 'L', sonstig: 'S', frei: 'F', pauschal2: 'P2', pauschal15: 'P15', pauschal20: 'P20', pauschal25: 'P25', pauschal30: 'P30' }
/** Taxes, contributions and the payout: worked out by the program, neither pay nor a deduction from the net pay. */
const statutory = /^(800[012]|801[0-5]|8900)$/

const value = (quantity: number, rate: number, percent: number) => round((quantity * rate * percent) / 100)

function entry(l: PayLine): DlsEntry {
  const usual = standardWageType(l.nr) as { tax: TaxKind } | undefined
  const other = usual && usual.tax !== l.tax
  // Pay given up for a pension lowers the gross pay before tax.
  const amount = isConversion(l) ? -l.amount : l.amount
  const fits = l.unit !== 'amount' && l.quantity !== null && l.rate !== null && value(l.quantity, l.rate, l.percent) === amount
  return {
    key: other ? `${l.nr}${suffix[l.tax]}` : l.nr, nr: l.nr, name: other ? `${l.name} (${l.tax === 'frei' ? 'steuerfrei' : l.tax === 'laufend' || l.tax === 'sonstig' ? 'steuerpflichtig' : `pauschal ${flatRates[l.tax]} %`})` : l.name,
    kind: l.kind, tax: l.tax, lstb: l.lstb, amount, calc: fits ? { unit: unitNames[l.unit], quantity: l.quantity!, rate: l.rate!, percent: l.percent } : null, flatRate: flatRates[l.tax] ?? null,
  }
}

export function entriesOf(s: Slip): DlsEntry[] {
  const worked = (nr: string, amount: number): DlsEntry[] => {
    if (!amount) return []
    const w = standardWageType(nr)
    return [{ key: nr, nr, name: w.name, kind: w.kind, tax: w.tax, lstb: w.lstb, amount, calc: null, flatRate: null }]
  }
  // Voluntary members: 8020 and 9020 among the lines hold the whole contribution and the employer's half.
  const voluntary = s.sv.lines.some((l) => l.gruppe === '9000')
  const own = s.sv.lines.filter((l) => !(voluntary && ['kv', 'kvZusatz', 'pv'].includes(l.branch)))
  const sum = (side: 'arbeitnehmer' | 'arbeitgeber' | 'gesamt', ...branches: string[]) => own.reduce((n, l) => (branches.includes(l.branch) ? n + l[side] : n), 0)
  const mini = s.person.personGroup === '109'
  const t = taxOf(s)
  const flat = (short: boolean) => s.tax.flat.reduce((n, f) => ((f.nr === '1060' || f.nr === '1052') === short ? n + f.wage + f.soli + f.church : n), 0)
  return [
    ...s.lines.filter((l) => l.amount !== 0).map(entry),
    ...worked('1090', s.taxable.free), ...(s.abroad ? [...worked('1091', s.abroad.treaty.regular + s.abroad.treaty.once), ...worked('1092', s.abroad.decree.regular + s.abroad.decree.once)] : []), ...worked('8000', t.wage), ...worked('8001', t.soli), ...worked('8002', t.church),
    ...worked('8010', sum('arbeitnehmer', 'kv')), ...worked('8011', sum('arbeitnehmer', 'kvZusatz')), ...worked('8012', sum('arbeitnehmer', 'pv')), ...worked('8013', sum('arbeitnehmer', 'rv')), ...worked('8014', sum('arbeitnehmer', 'alv')),
    ...worked('8900', s.payout),
    ...(mini ? worked('9050', sum('arbeitgeber', 'kv', 'kvZusatz', 'pv', 'rv', 'alv')) : [...worked('9000', sum('arbeitgeber', 'kv', 'kvZusatz', 'pv', 'alv')), ...worked('9001', sum('arbeitgeber', 'rv'))]),
    ...worked('9040', s.sv.levies), ...worked('9051', s.sv.flatTax), ...worked('9060', flat(false)), ...worked('9061', flat(true)),
  ]
}

/** A correction as the differences to what was booked before; two changes in one line become two lines (FAQ 14 and 18). */
export function difference(now: DlsEntry[], then: DlsEntry[]): DlsEntry[] {
  const groups = (list: DlsEntry[]) => Map.groupBy(list, (e) => e.key)
  const [a, b] = [groups(now), groups(then)]
  return [...new Set([...a.keys(), ...b.keys()])].flatMap((key): DlsEntry[] => {
    const [next, old] = [a.get(key) ?? [], b.get(key) ?? []]
    const amount = next.reduce((n, e) => n + e.amount, 0) - old.reduce((n, e) => n + e.amount, 0)
    if (amount === 0) return []
    const base = { ...(next[0] ?? old[0]!), amount, calc: null }
    const [n, o] = [next[0]?.calc, old[0]?.calc]
    if (next.length > 1 || old.length > 1) return [base]
    if (n && !old.length) return [{ ...base, calc: n }]
    if (o && !next.length) return [{ ...base, calc: { ...o, quantity: -o.quantity } }]
    if (!n || !o || n.percent !== o.percent || n.unit !== o.unit) return [base]
    const byRate = value(o.quantity, n.rate - o.rate, n.percent)
    const byQuantity = value(Math.round((n.quantity - o.quantity) * 1e4) / 1e4, n.rate, n.percent)
    if (byRate + byQuantity !== amount) return [base]
    return [
      ...(byRate ? [{ ...base, amount: byRate, calc: { ...n, quantity: o.quantity, rate: n.rate - o.rate } }] : []),
      ...(byQuantity ? [{ ...base, amount: byQuantity, calc: { ...n, quantity: Math.round((n.quantity - o.quantity) * 1e4) / 1e4 } }] : []),
    ]
  })
}

const taxed = (tax: TaxKind) => tax === 'laufend' || tax === 'sonstig'
const conversion = (e: DlsEntry) => isConversion(e)
const inTaxGross = (e: DlsEntry) => conversion(e) ? !taxed(e.tax) : taxed(e.tax) && (e.kind === 'earning' || e.kind === 'benefit' || e.kind === 'employer')

/** St_Schl: how the amount was taxed in the end (FAQ 21). */
export function taxKeyOf(e: DlsEntry): string {
  if (e.nr === '1090') return '1'
  if (e.lstb === '15' || e.lstb === '15a') return '7'
  if (e.kind === 'deduction' && !conversion(e)) return '0'
  if (e.kind === 'employer' && /^90/.test(e.nr)) return /^90[01]/.test(e.nr) ? '1' : '0'
  if (e.flatRate !== null) return '4'
  if (e.tax === 'frei') return '1'
  if (e.lstb === '10') return '5'
  return e.tax === 'sonstig' ? '3' : '2'
}

/** Pay that the hourly basis of § 3b EStG is worked out from: the agreed one only. */
const basicPay = new Set(['1000', '1010', '1020', '1030', '1035', '1050', '1051', '1052', '1060', '1061'])
const yes = (v: boolean) => (v ? 'ja' : 'nein')
/** Properties of a wage type (Lohnartenstammdaten). */
export function flags(e: DlsEntry, churches: Set<string>): Record<string, Cell> {
  const returns: Record<string, string> = { 8000: '42', 8001: '49', 8002: [...churches].map((c) => churchFields[c as Church]).sort().join(', '), 9060: '41', 9061: '41' }
  const net = !statutory.test(e.nr) && !conversion(e) && !inGross(e as unknown as PayLine)
  return {
    NBA_Schl: net && e.kind === 'net' ? '1' : net && e.kind === 'deduction' ? '2' : '0', KZ_LSt_Anm: returns[e.nr] || '0', Nr_e_LSt_Besch: e.nr === '1090' ? '16c' : (e.lstb ?? '0'),
    Ges_Brutto: yes(inGross(e as unknown as PayLine) && e.nr !== '1090'), St_Brutto: yes(e.nr !== '1090' && inTaxGross(e)), Vers_bez: 'nein', Nettozu: 'nein', GL_3b: yes(basicPay.has(e.nr)), GLZ_3b: 'nein', Entsch_Verl_AP: yes(e.nr === '2100'),
    pausch_stfr_Grund: (spec.grounds as Record<string, string>)[e.nr] ?? null,
  }
}
