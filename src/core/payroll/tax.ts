import { type Cents, formatCents, formatEuro } from '../money.ts'
import { churchTax } from './params.ts'
import { pap, type PapInput, type PapOutput, type PapYear } from './pap2027.ts'
import type { Church, EmployeeRecord } from './record.ts'

export interface WageTaxInput {
  year: number
  /** Calendar days when the employment starts or ends inside the month, otherwise null. */
  days: number | null
  /** Taxable regular pay of the month and taxable one-time pay. */
  regular: Cents
  once: Cents
  /** Expected regular pay of the year with one-time pay already received; needed for `once`. */
  yearly: Cents
  employee: Pick<EmployeeRecord, 'taxClass' | 'factor' | 'childAllowance' | 'church' | 'spouseChurch' | 'allowance' | 'addition' | 'birthDate'>
  state: string
  insurance: InsuranceForTax
  pension?: PensionForTax
}
export interface InsuranceForTax {
  /** Pays into the statutory pension scheme or a professional one. */
  pension: boolean
  unemployment: boolean
  /** none: no own contributions (Minijob). */
  health: 'statutory' | 'private' | 'none'
  supplement: number
  childless: boolean
  discounts: 0 | 1 | 2 | 3 | 4
  /** Monthly private premiums and the employer's subsidy. */
  premium: Cents
  subsidy: Cents
}
/** Versorgungsbezüge inside the pay (§ 19 Abs. 2 EStG); the oldest one decides about the allowance. */
export interface PensionForTax {
  regular: Cents
  /** Part of the one-time pay, and death benefits and lump sums in it. */
  once: Cents
  single: Cents
  /** Expected in the year without the one-time pay of this month, and the months it is paid in. */
  yearly: Cents
  months: number
  year: number
  /** Pay of the first full month and extra pay expected then. */
  firstMonth: Cents
  extras: Cents
}
export interface ChurchPart {
  church: Church
  amount: Cents
}
export interface WageTax {
  regular: { wage: Cents; soli: Cents; church: Cents }
  once: { wage: Cents; soli: Cents; church: Cents }
  churches: ChurchPart[]
  how: string[]
  howChurch: string[]
}

/** Per cent of an amount, fractions of a cent dropped. */
export const cut = (amount: Cents, percent: number): Cents => Number((BigInt(amount) * BigInt(Math.round(percent * 1000))) / 100_000n)
/** Altersentlastungsbetrag from the year after the 64th year of life is completed (§ 24a EStG): that year, or null. */
export function reliefYear(birthDate: string | null, year: number): number | null {
  if (!birthDate) return null
  // A year of life is completed the day before the birthday (§ 187 Abs. 2 BGB).
  const first = Number(birthDate.slice(0, 4)) + 64 + (birthDate.endsWith('-01-01') ? 0 : 1)
  return first <= year ? first : null
}
/** Tax allowance of one day: a thirtieth, rounded up to 5 cents (R 39a.1 LStR). */
const perDay = (month: Cents) => Math.ceil(month / 30 / 5) * 5

function papInput(i: WageTaxInput): PapInput {
  const { insurance: s, employee: e } = i
  const [allowance, addition] = i.days === null ? [e.allowance, e.addition] : [perDay(e.allowance), perDay(e.addition)]
  const privateOnes = s.health === 'statutory' ? { PKV: 0 as const } : { PKV: (i.year === 2025 && s.subsidy ? 2 : 1) as 1 | 2, PKPV: s.health === 'private' ? s.premium : 0, ...(i.year === 2025 ? {} : { PKPVAGZ: s.subsidy }) }
  const relief = reliefYear(e.birthDate, i.year)
  const p = i.pension
  return {
    ...(relief ? { ALTER1: 1 as const, AJAHR: relief } : {}),
    LZZ: i.days === null ? 2 : 4,
    STKL: (e.taxClass ?? 6) as PapInput['STKL'],
    ...(e.taxClass === 4 && e.factor ? { AF: 1 as const, F: e.factor } : {}),
    RE4: i.days === null ? i.regular : Math.floor(i.regular / Math.max(1, i.days)),
    SONSTB: i.once,
    JRE4: i.once ? i.yearly : 0,
    ZKF: e.childAllowance,
    R: e.church ? 1 : 0,
    LZZFREIB: allowance,
    LZZHINZU: addition,
    JFREIB: e.allowance * 12,
    JHINZU: e.addition * 12,
    KRV: s.pension ? 0 : 1,
    ALV: s.unemployment ? 0 : 1,
    KVZ: s.supplement,
    PVZ: s.childless ? 1 : 0,
    PVA: s.discounts,
    PVS: i.state === 'SN' ? 1 : 0,
    ...privateOnes,
    ...(p ? { VJAHR: p.year, VBEZM: p.firstMonth, VBEZS: p.extras, VBEZ: i.days === null ? p.regular : Math.floor(p.regular / Math.max(1, i.days)), VBS: p.once, STERBE: p.single, JVBEZ: i.once ? p.yearly : 0 } : {}),
  }
}

/** Marriages of two religions: each church gets half, except in Bavaria, Bremen and Lower Saxony. */
function splitChurch(amount: Cents, e: WageTaxInput['employee'], state: string): ChurchPart[] {
  if (!e.church || amount === 0) return []
  if (!e.spouseChurch || e.spouseChurch === e.church || ['BY', 'HB', 'NI'].includes(state)) return [{ church: e.church, amount }]
  const half = Math.floor(amount / 2)
  return [{ church: e.church, amount: half }, { church: e.spouseChurch, amount: half }]
}

/** Wage tax, solidarity surcharge and church tax of a month (§§ 38a, 39b EStG). */
export function wageTax(i: WageTaxInput): WageTax {
  const input = papInput(i)
  const out: PapOutput = pap(i.year as PapYear, input)
  const days = i.days ?? 1
  const rate = churchTax(i.state).satz
  const church = (base: Cents) => {
    if (!i.employee.church) return 0
    const full = cut(base, rate)
    return splitChurch(full, i.employee, i.state).reduce((n, p) => n + p.amount, 0)
  }
  const regular = { wage: out.LSTLZZ * days, soli: out.SOLZLZZ * days, church: church(out.BK * days) }
  const once = { wage: out.STS, soli: out.SOLZS, church: church(out.BKS) }
  const e = i.employee
  const how = [
    `Steuerklasse ${['', 'I', 'II', 'III', 'IV', 'V', 'VI'][input.STKL]}${input.AF ? ` mit Faktor ${String(e.factor).replace('.', ',')}` : ''}${e.childAllowance ? `, ${String(e.childAllowance).replace('.', ',')} Kinderfreibeträge` : ''}${e.taxClass ? '' : ' (Steuermerkmale fehlen, § 39c EStG)'}`,
    `Steuerpflichtig laufend ${formatEuro(i.regular)}${e.allowance ? `, Freibetrag ${formatEuro(e.allowance)} im Monat` : ''}${e.addition ? `, Hinzurechnung ${formatEuro(e.addition)} im Monat` : ''}`,
    i.days === null ? `Lohnsteuer nach dem Programmablaufplan des BMF, Monat: ${formatEuro(regular.wage)}` : `Teilmonat: ${i.days} Tage × ${formatEuro(out.LSTLZZ)} Tagessteuer = ${formatEuro(regular.wage)}`,
    ...(i.once ? [`Sonstiger Bezug ${formatEuro(i.once)}: Jahressteuer auf ${formatEuro(i.yearly)} mit und ohne ihn, der Unterschied sind ${formatEuro(once.wage)}`] : []),
  ]
  const howChurch = e.church ? [`${rate} % aus ${formatCents(out.BK * days + out.BKS)} € Bemessungsgrundlage${e.childAllowance ? ' (mit Kinderfreibeträgen)' : ''}`, ...(e.spouseChurch && e.spouseChurch !== e.church ? ['Je zur Hälfte an beide Kirchen'] : [])] : []
  return { regular, once, churches: splitChurchTotal(regular.church + once.church, i), how, howChurch }
}

function splitChurchTotal(total: Cents, i: WageTaxInput): ChurchPart[] {
  const parts = splitChurch(total, i.employee, i.state)
  if (parts.length < 2) return parts
  const first = Math.ceil(total / 2)
  return [{ ...parts[0]!, amount: first }, { ...parts[1]!, amount: total - first }]
}

/** Flat tax with solidarity surcharge and church tax in the simplified procedure (§§ 37b, 40, 40a, 40b EStG). */
export function flatTax(base: Cents, rate: number, state: string): { wage: Cents; soli: Cents; church: Cents } {
  const wage = cut(base, rate)
  return { wage, soli: cut(wage, 5.5), church: cut(wage, churchTax(state).pauschal) }
}

/** Tax of a whole year for the Lohnsteuer-Jahresausgleich of the employer (§ 42b EStG). */
export function yearlyTax(i: Omit<WageTaxInput, 'days' | 'regular' | 'once' | 'yearly'> & { yearlyWage: Cents }): { wage: Cents; soli: Cents; church: Cents } {
  const monthly = papInput({ ...i, days: null, regular: 0, once: 0, yearly: 0 })
  const out = pap(i.year as PapYear, { ...monthly, LZZ: 1, RE4: i.yearlyWage, LZZFREIB: i.employee.allowance * 12, LZZHINZU: i.employee.addition * 12, JFREIB: 0, JHINZU: 0, ...(i.pension ? { VBEZ: i.pension.yearly, ZMVB: i.pension.months } : {}) })
  return { wage: out.LSTLZZ, soli: out.SOLZLZZ, church: i.employee.church ? cut(out.BK, churchTax(i.state).satz) : 0 }
}
