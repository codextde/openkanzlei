import data from '../../data/ust-jahr.json' with { type: 'json' }
import { type Cents, round, sum } from '../money.ts'
import { contributions, vatForm, type VatSum } from './form.ts'

export interface AnnualField {
  /** Field name in the XML, e.g. E3003303. */
  id: string
  kz: string | null
  path: string
  line: number
  label: string
  type: string
  section: string
  rate?: number
  taxId?: string
}
interface Step {
  id: string
  sum?: string[]
  formula?: string
  transfers?: Record<string, string>
}

const years = Object.keys(data.forms).map(Number)
export const annualYear = (year: number): number => Math.min(Math.max(year, years[0]!), years.at(-1)!)
/** Main form USt 2 A in the order of the paper form. */
export const annualForm = (year: number): AnnualField[] =>
  (data.forms as unknown as Record<string, (Omit<AnnualField, 'line'> & { form: string; line: string | number })[]>)[annualYear(year)]!.filter((f) => f.form === 'USt2A').map((f) => ({ ...f, line: Number(f.line) }))
const steps = (year: number) => (data.calculation.steps as unknown as Record<string, Step[]>)[annualYear(year)]!
/** Lines the form adds up itself. */
export const computedFields = (year: number): Set<string> => new Set(steps(year).flatMap((s) => [s.id, ...Object.keys(s.transfers ?? {})]))

/** A group of postings with the name of its account, which tells special cases apart. `scheme`: tax out of a margin, §§ 25 and 25a UStG. */
export type AnnualSum = VatSum & { name: string; scheme?: 'goods' | 'travel' | null }

const byKz = new Map((data.mappingFromUstva as { ustva: string[]; annual: string[] }[]).map((m) => [m.ustva[0]!, m.annual[0]!]))
const isService = (name: string) => /^(Verwendung von|Unentgeltliche Erbringung)/.test(name)
const isFree = (name: string) => /^(Entnahme durch|Unentgeltliche|Verwendung von)/.test(name)
const land = (name: string) => /unbewegliche/i.test(name)

/** Kennzahl or field name of the annual return for an amount of the advance return. */
function target(kz: string, amount: Cents, s: AnnualSum, has: (field: string) => boolean): string {
  const free = isFree(s.name)
  switch (kz) {
    // Lines of their own since the form for 2026.
    case '81': return s.scheme === 'travel' && has('308') ? '308' : s.scheme === 'goods' && has('310') ? '310' : free ? (isService(s.name) ? '179' : '178') : '177'
    case '86': return free ? (isService(s.name) ? '196' : '195') : '275'
    case '43': return s.name.includes('§ 25 Abs. 2') ? 'E3104101' : s.name.includes('§ 4') && !s.name.includes('1a') ? 'E3103902' : '752'
    case '48': return s.code === 'KU' ? '236' : /§ 4 Nr\. 12|Vermietung/.test(s.name) ? '286' : '287'
    case '45': return s.code === 'OSS' ? '214' : '205'
    case '66': return s.code === 'DREI2' ? '760' : s.code === 'LAG19' || s.code === 'LAG7' ? '466' : '320'
    case '69': return s.code === 'DREI2' ? 'E3101702' : s.code === 'LAG19' || s.code === 'LAG7' ? '853' : '318'
    case '64': {
      const back = amount < 0
      return s.name.includes('Abs. 2') ? (back ? 'E3008804' : 'E3008803') : land(s.name) ? (back ? 'E3008702' : 'E3008701') : back ? 'E3008802' : 'E3008801'
    }
    default: return byKz.get(kz) ?? kz
  }
}

export interface AnnualExtra {
  /** Vorauszahlungssoll: Kz 83 of all advance returns and the special prepayment. */
  prepaid: Cents
  badDebts?: Cents
  /** Figures typed in by hand, by field name; they replace the derived ones. */
  overrides?: Record<string, Cents>
}
export interface AnnualFigures {
  values: Record<string, Cents>
  /** Kz 816, the tax of the year. */
  tax: Cents
  /** Kz 820: still to pay (positive) or refund. */
  balance: Cents
}

/** Annual return from the postings of the calendar year. */
export function computeAnnual(year: number, sums: AnnualSum[], extra: AnnualExtra): AnnualFigures {
  const form = annualForm(year)
  const field = new Map(form.flatMap((f) => [[f.id, f] as const, ...(f.kz ? [[f.kz, f] as const] : [])]))
  const exact: Record<string, Cents> = {}
  const add = (key: string, amount: Cents) => {
    const id = field.get(key)?.id
    if (id) exact[id] = (exact[id] ?? 0) + amount
  }
  const advance = vatForm(year)
  for (const s of sums) {
    for (const { kz, amount } of contributions(advance, s)) add(target(kz, amount, s, (f) => field.has(f)), kz === '64' ? Math.abs(amount) : amount)
    if (s.code === 'DREI2' && s.base) add('E3101701', s.base)
    if ((s.code === 'LAG19' || s.code === 'LAG7') && s.base) add('E3102804', s.base)
  }
  if (extra.badDebts && extra.badDebts > 0) add('650', extra.badDebts)
  add('E3011301', extra.prepaid)
  Object.assign(exact, extra.overrides)

  const values: Record<string, Cents> = {}
  for (const f of form) {
    const amount = exact[f.id]
    if (!amount) continue
    values[f.id] = f.type === 'base' ? Math.trunc(amount / 100) * 100 || 0 : amount
  }
  // The line for trips (Kz 308) leaves the rate open; the margin always takes the general one (§ 12 Abs. 1 UStG).
  for (const f of form) if (f.taxId && values[f.id] && (f.rate || (f.kz === '308' && !values[f.taxId]))) values[f.taxId] = round((values[f.id]! * (f.rate ?? 19)) / 100)
  const get = (id: string) => values[id] ?? 0
  for (const step of steps(year)) {
    for (const [to, from] of Object.entries(step.transfers ?? {})) values[to] = get(from)
    values[step.id] = step.sum ? sum(step.sum.map(get)) : step.formula!.split(/\s+(?=[+-])/).reduce((t, part) => t + (part.startsWith('-') ? -get(part.slice(1).trim()) : get(part.replace('+', '').trim())), 0)
  }
  return { values: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== 0)), tax: get('E3011101'), balance: get('E3011401') }
}
