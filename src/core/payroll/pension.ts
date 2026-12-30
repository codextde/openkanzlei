import law from '../../data/lohn/versorgung.json' with { type: 'json' }
import { isBankDay } from '../bank/target.ts'
import { addDays, addMonths, daysInMonth, diffDays, endOfMonth, formatMonth, type IsoDate } from '../dates.ts'
import { type Cents, formatEuro, percentOf, round } from '../money.ts'
import type { LineInput } from './lines.ts'
import { farmFund, insurerName, insurerRates, payrollYears, yearParams } from './params.ts'
import { allowanceOf, type Pension, type PensionAnswer, type PensionPart, pensionKinds, taxedLater } from './pensionKinds.ts'
import { monthByMonth, monthShares, type MonthShare, monthsText } from './pensionRhythm.ts'
import type { EmployeeRecord } from './record.ts'
import { line, type PayLine, type PensionPay, type SvLineYear } from './slip.ts'
import { anteiligeBbg, svParams, type SvYear } from './sv.ts'
import { type PensionForTax, type WageTax, wageTax, type WageTaxInput } from './tax.ts'
import { standardWageType } from './wagetypes.ts'

type Person = Pick<EmployeeRecord, 'pension' | 'birthDate' | 'disability'>

/** Percent, highest amount and Zuschlag of the year a pension began (§ 19 Abs. 2 Satz 3 EStG). */
export const allowanceRow = (year: number) => law.freibetraege[Math.min(law.freibetraege.length - 1, Math.max(0, year - 2005))]!

export interface AllowanceInput {
  year: number
  base: Cents
  /** Months paid in the year; null for a death benefit or a lump sum, which are not cut to twelfths. */
  months: number | null
}
/** Versorgungsfreibetrag and Zuschlag of a calendar year, in full euros; several pensions share the limits of the oldest. */
export function pensionAllowance(list: AllowanceInput[]): { free: Cents; extra: Cents } {
  if (list.length === 0) return { free: 0, extra: 0 }
  const euro = (n: number) => Math.ceil(round(n) / 100) * 100
  const first = allowanceRow(Math.min(...list.map((p) => p.year)))
  const parts = list.map((p) => {
    const row = allowanceRow(p.year)
    const share = p.months === null ? 1 : p.months / 12
    const free = Math.min((p.base * row.satz) / 100, row.hoechstbetrag)
    return { free: euro(free * share), extra: euro(Math.min(row.zuschlag, p.base - free) * share) }
  })
  return { free: Math.min(first.hoechstbetrag, parts.reduce((n, p) => n + p.free, 0)), extra: Math.min(first.zuschlag, parts.reduce((n, p) => n + p.extra, 0)) }
}

export interface PensionFacts {
  part: PensionPart
  /** Year the tax allowance follows; null while it is taxed like wages, before the age limit. */
  year: number | null
  base: Cents
}
/** The day an age pension becomes a Versorgungsbezug: a year of life is completed the day before the birthday (§ 187 Abs. 2 BGB). */
export const ageReached = (e: Pick<Person, 'birthDate' | 'disability'>): IsoDate | null =>
  e.birthDate ? addDays(addMonths(e.birthDate, ((e.disability?.degree ?? 0) >= 50 ? law.altersgrenzeSchwerbehindert : law.altersgrenze) * 12), -1) : null

/** Pensions paid in a month, with what § 19 Abs. 2 EStG says about each. */
export function pensionsOf(e: Person, month: string): PensionFacts[] {
  const last = endOfMonth(`${month}-01`)
  return (e.pension?.list ?? []).filter((p) => p.start <= last && (!p.end || p.end >= `${month}-01`)).map((part) => {
    // The age only matters for pensions from the firm (§ 19 Abs. 2 Satz 2 EStG).
    const age = part.kind === 'old' && part.origin !== 'official' ? ageReached(e) : null
    const from = age && age > part.start ? age : part.start
    return { part, year: from > last || taxedLater(part) ? null : (part.taxYear ?? Number(from.slice(0, 4))), base: 12 * (part.firstMonth || part.amount) + part.extras }
  })
}

/** Pay lines of the running pensions, cut to calendar days when one starts or ends inside the month, or for all months a payment is for. */
export function pensionLines(i: LineInput, warnings: string[]): PayLine[] {
  if (i.employee.kind !== 'companyPension') return []
  const all = daysInMonth(Number(i.month.slice(0, 4)), Number(i.month.slice(5)))
  const now = pensionsOf(i.employee, i.month)
  // Months still open under a file number that has changed since.
  const gone = new Map(Array.from({ length: 11 }, (_, n) => addMonths(`${i.month}-01`, -1 - n).slice(0, 7)).reverse().flatMap((m) => {
    const pension = i.pensionAt?.(m)
    const list = pension?.list.filter((p) => p.rhythm && !now.some((f) => f.part.ref === p.ref)) ?? []
    return pension && list.length ? pensionsOf({ ...i.employee, pension: { ...pension, list } }, m).map((f) => [f.part.ref, f] as const) : []
  }))
  const facts = [...now, ...gone.values()]
  return facts.flatMap(({ part: p, year, base }) => {
    const from = p.start > i.days.from ? p.start : i.days.from
    const to = i.employee.pension!.fullEnd ? endOfMonth(`${i.month}-01`) : p.end && p.end < i.days.to ? p.end : i.days.to
    const days = from > to ? 0 : diffDays(from, to) + 1
    const shares = monthShares(p.ref, i.employee, i.month, i.pensionAt)
    const whole = !p.rhythm && shares.every((s) => s.month === i.month)
    const amount = whole ? (days === all ? p.amount : round((p.amount * days) / all)) : shares.reduce((n, s) => n + s.amount, 0)
    if (!amount) return []
    const later = taxedLater(p)
    const row = year === null ? null : allowanceRow(year)
    if (!p.firstMonth && !later) warnings.push(`Für ${pensionKinds[p.kind]} ${p.ref} fehlt der Betrag des ersten vollen Monats. Der Versorgungsfreibetrag ist mit dem heutigen Betrag gerechnet.`)
    const w = standardWageType(p.kind === 'survivor' || p.kind === 'orphan' ? '1610' : '1600')
    const free = p.freePart ? round((p.freePart * amount) / p.amount) : 0
    const type = i.wageType(w.nr) ?? w
    return [line(later ? { ...type, tax: 'frei', lstb: null } : type, amount, [
      whole ? (days === all ? `Monatsbetrag ${formatEuro(p.amount)}` : `${formatEuro(p.amount)} × ${days} von ${all} Tagen`) : `Für ${monthsText(shares)}: ${shares.map((s) => formatEuro(s.amount)).join(' + ')}`,
      row ? `Versorgungsbezug seit ${year}: ${String(row.satz).replace('.', ',')} % aus ${formatEuro(base)} sind im Jahr frei, höchstens ${formatEuro(row.hoechstbetrag)}, dazu bis ${formatEuro(row.zuschlag)} Zuschlag (§ 19 Abs. 2 EStG)` : later ? 'Ohne Lohnsteuer: Der Empfänger gibt sie in seiner Steuererklärung an (§ 22 Nr. 1 EStG)' : 'Vor dem 63. Geburtstag wird die Betriebsrente wie Arbeitslohn versteuert, ohne Versorgungsfreibetrag (§ 19 Abs. 2 Satz 2 Nr. 2 EStG)',
    ], { pension: p.ref, text: [facts.length > 1 && `Aktenzeichen ${p.ref}`, !whole && monthsText(shares)].filter(Boolean).join(', ') || null, ...(whole ? {} : { shares }) }), ...(free ? [line(i.wageType('1660') ?? standardWageType('1660'), free, ['Aus eigenen Beiträgen nach dem Austritt oder Riester-Förderung: ohne Beiträge (§ 229 Abs. 1 Satz 1 Nr. 5 SGB V), versteuert in der Steuererklärung (§ 22 Nr. 5 EStG)'], { pension: p.ref })] : [])]
  })
}

const single = new Set(['1630', '1640'])
/** The pay of a month by pension. One-time pay belongs to the pension named in its text, otherwise to the first one. */
export function pensionPay(e: Person, month: string, lines: PayLine[]): PensionPay[] {
  const facts = pensionsOf(e, month)
  const own = facts.map(({ part, year, base }): PensionPay => ({ ref: part.ref, year, base, firstMonth: part.firstMonth || part.amount, extras: part.extras, amount: 0, once: 0, single: 0 }))
  for (const l of lines) {
    if (!/^16[0-4]\d$/.test(l.nr) || l.kind !== 'earning') continue
    const p = own.find((x) => x.ref === l.pension) ?? own.find((x) => l.text?.includes(x.ref)) ?? own[0]
    if (p) p[single.has(l.nr) ? 'single' : l.nr === '1620' ? 'once' : 'amount'] += l.amount
    if (p && l.shares) p.shares = [...(p.shares ?? []), ...l.shares]
  }
  return own.filter((p) => p.amount || p.once || p.single)
}

/** What the wage tax program needs to know about them. Several pensions follow the oldest one (Programmablaufplan, VJAHR). */
export function pensionForTax(parts: PensionPay[], i: { regular: Cents; once: Cents; before: { amount: Cents; months: number }; monthsLeft: number; usual: Cents }): PensionForTax | undefined {
  const taxed = parts.filter((p) => p.year !== null)
  if (taxed.length === 0) return undefined
  const sum = (pick: (p: PensionPay) => Cents) => taxed.reduce((n, p) => n + pick(p), 0)
  // Pay for an earlier year is part of the one-time pay here; it is a pension too when all of them are.
  const all = taxed.length === parts.length
  const regular = Math.min(i.regular, sum((p) => p.amount))
  const running = taxed.filter((p) => p.amount || p.once)
  return {
    regular, once: all ? i.once : Math.min(i.once, sum((p) => p.once + p.single)), single: Math.min(i.once, sum((p) => p.single)),
    yearly: i.before.amount + regular + i.monthsLeft * (parts.some((p) => p.shares) ? i.usual : Math.min(i.usual, sum((p) => p.amount))),
    months: Math.min(12, i.before.months + Math.max(1, ...parts.map((p) => p.shares?.length ?? 1))),
    year: Math.min(...taxed.map((p) => p.year!)), firstMonth: running.reduce((n, p) => n + p.firstMonth, 0), extras: running.reduce((n, p) => n + p.extras, 0),
  }
}

/** Wage tax of a month; a payment for several months is taxed month by month. */
export function pensionTax(asked: WageTaxInput, parts: PensionPay[], month: string): WageTax {
  const { pension } = asked
  if (!parts.some((p) => p.shares)) return wageTax(asked)
  const other = asked.regular - parts.reduce((n, p) => n + p.amount, 0)
  const plus = (a: WageTax['regular'], b: WageTax['regular'], sign: 1 | -1) => ({ wage: a.wage + sign * b.wage, soli: a.soli + sign * b.soli, church: a.church + sign * b.church })
  return monthByMonth(parts, month, (list, m) => {
    const now = m === month
    const regular = Math.max(0, other + list.reduce((n, p) => n + p.amount, 0))
    return wageTax({ ...asked, regular, once: now ? asked.once : 0, days: null, pension: pension && { ...pension, regular: Math.min(regular, list.reduce((n, p) => n + (p.year === null ? 0 : p.amount), 0)), ...(now ? {} : { once: 0, single: 0 }) } })
  }, (a, b, sign) => ({ ...a, regular: plus(a.regular, b.regular, sign), churches: addChurches(a.churches, b.churches, sign), how: a.how[0] === b.how[0] ? [...a.how.slice(0, 1), `Eine Zahlung für mehrere Monate ist Monat für Monat versteuert, zusammen ${formatEuro(a.regular.wage + sign * b.regular.wage)}`] : a.how }))
}
const addChurches = (a: WageTax['churches'], b: WageTax['churches'], sign: 1 | -1): WageTax['churches'] =>
  [...new Set([...a, ...b].map((c) => c.church))].map((church) => ({ church, amount: [a, b].reduce((n, list, i) => n + (i ? sign : 1) * (list.find((c) => c.church === church)?.amount ?? 0), 0) })).filter((c) => c.amount !== 0)

interface Charged {
  ref: string
  amount: Cents
  answer: PensionAnswer | null
  shares?: MonthShare[]
  /** Pension by law instead of from the firm: without the allowance. */
  byLaw?: boolean
}
export interface ContributionInput {
  month: string
  /** Contributable pay of the month for each pension. */
  parts: Charged[]
  cover: Pension['cover']
  insurer: string | null
  childless: boolean
  children: number
  days: number
  /** Limit and ceiling of another year, for official examples. */
  limits?: { limit: Cents; ceiling: Cents }
}
/** Beitragsbemessungsgrenze of the health insurance for a month; the nearest year when it is not known. */
export const monthlyCeiling = (year: number): Cents => round(svParams(Math.min(Math.max(year, payrollYears[0]!), payrollYears.at(-1)!) as SvYear).bbgKvJahr / 12)
/** Additional rate for pensions: a change counts from the first day of the second month after it (§ 248 Satz 3 SGB V). */
export function pensionSupplement(insurer: string | null, month: string): number {
  if (farmFund(insurer)) return insurerRates(insurer, `${month}-01`)!.supplement
  const before = addMonths(`${month}-01`, -2)
  const known = Number(before.slice(0, 4)) >= payrollYears[0]!
  return insurerRates(insurer, known ? before : `${month}-01`)?.supplement ?? yearParams(Number(month.slice(0, 4))).sv.kv.zusatzbeitragDurchschnitt
}
/** Does the payer keep contributions back? The insurer's answer wins over the entered insurance. */
export const pensionDuty = (cover: Pension['cover'], answer: PensionAnswer | null): PensionAnswer['duty'] => (cover === 'private' ? 'none' : (answer?.duty ?? (cover === 'compulsory' ? 'both' : 'none')))

interface Sums {
  kv: { base: Cents; amount: Cents; extra: Cents }
  pv: { base: Cents; amount: Cents }
  how: string[]
}
/** Health and care contributions kept back from company pensions (§§ 226 Abs. 2, 229, 237, 248, 250, 256 SGB V, §§ 55, 57, 59 SGB XI). */
export function pensionContributions(i: ContributionInput): { lines: SvLineYear[]; counted: { kv: Cents; pv: Cents }; how: Record<string, string[]> } {
  const year = Number(i.month.slice(0, 4))
  const p = svParams(year as SvYear)
  const limit = i.limits?.limit ?? round(yearParams(year).grenzen.bezugsgroesseMonat * law.anteilBezugsgroesse)
  const supplement = pensionSupplement(i.insurer, i.month)
  const extra = i.childless ? p.pvKinderlos : -p.pvAbschlagJeKind * Math.max(0, Math.min(5, i.children) - 1)
  const liable = i.parts.map((x) => ({ ...x, duty: pensionDuty(i.cover, x.answer) })).filter((x) => x.duty !== 'none' && x.amount > 0)
  // Limit, allowance and ceiling count for each month a payment is for, with the rates of the month it is paid in.
  const oneMonth = (parts: typeof liable, month: string, days: number | null): Sums => {
    const rest = { kv: i.limits?.ceiling ?? anteiligeBbg(p.bbgKvJahr, days ?? i.days), pv: i.limits?.ceiling ?? anteiligeBbg(p.bbgPvJahr, days ?? i.days) }
    const own = parts.reduce((n, x) => n + x.amount, 0)
    const sums: Sums = { kv: { base: 0, amount: 0, extra: 0 }, pv: { base: 0, amount: 0 }, how: [] }
    let open = limit
    for (const { amount, answer, duty, ref, byLaw } of parts) {
      const name = `${i.parts.length > 1 ? `${ref}: ` : ''}${month === i.month ? '' : `${formatMonth(month)}: `}`
      // Several pensions of this payer count together until the insurer has answered.
      if ((answer?.multiple ?? 'no') !== 'above' && (answer ? amount : own) <= limit) {
        sums.how.push(`${name}${formatEuro(amount)} liegen nicht über der Freigrenze von ${formatEuro(limit)}: keine Beiträge (§ 226 Abs. 2 SGB V)`)
        continue
      }
      const shared = !answer || answer.multiple === 'no'
      const granted = byLaw ? 0 : answer ? { yes: shared ? open : limit, no: 0, part: answer.allowanceAmount }[allowanceOf(answer)] : parts.length > 1 ? 0 : open
      const free = Math.min(amount, granted)
      if (shared) open -= free
      const max = answer?.max ? answer.max : Infinity
      const kv = Math.min(amount - free, max, rest.kv)
      const pv = duty === 'health' ? 0 : Math.min(amount, max, rest.pv)
      rest.kv -= kv
      rest.pv -= pv
      sums.kv.base += kv
      sums.kv.amount += percentOf(kv, p.kvAllgemein)
      sums.kv.extra += percentOf(kv, supplement)
      sums.pv.base += pv
      sums.pv.amount += percentOf(pv, (duty === 'aid' ? p.pv / 2 : p.pv) + extra)
      const provisional = parts.length > 1 ? ', bis zur Antwort der Krankenkasse ohne Freibetrag, weil mehrere Betriebsrenten gezahlt werden' : ', vorläufig bis zur Antwort der Krankenkasse'
      sums.how.push(`${name}${formatEuro(amount)}${free ? ` − ${formatEuro(free)} Freibetrag für Betriebsrenten` : ''}${answer?.max ? `, höchstens ${formatEuro(answer.max)} laut Krankenkasse` : ''}${answer ? '' : provisional}`)
    }
    return sums
  }
  const { how, ...sums } = monthByMonth(liable, i.month, oneMonth, (a, b, sign) => ({
    kv: { base: a.kv.base + sign * b.kv.base, amount: a.kv.amount + sign * b.kv.amount, extra: a.kv.extra + sign * b.kv.extra },
    pv: { base: a.pv.base + sign * b.pv.base, amount: a.pv.amount + sign * b.pv.amount }, how: sign > 0 ? [...b.how, ...a.how] : a.how,
  }))
  const row = (branch: SvLineYear['branch'], gruppe: string, basis: Cents, amount: Cents): SvLineYear[] => (amount ? [{ year, branch, gruppe, basis, basisArbeitnehmer: basis, arbeitnehmer: amount, arbeitgeber: 0, gesamt: amount }] : [])
  const rate = (n: number) => `${String(round(n, 3)).replace('.', ',')} %`
  return {
    counted: { kv: sums.kv.base, pv: sums.pv.base },
    lines: [...row('kv', '1000', sums.kv.base, sums.kv.amount), ...row('kvZusatz', 'ZBP', sums.kv.base, sums.kv.extra), ...row('pv', '0001', sums.pv.base, sums.pv.amount)],
    how: {
      kv: [...how, `${rate(p.kvAllgemein)} aus ${formatEuro(sums.kv.base)}, allein vom Rentner getragen (§ 250 Abs. 1 SGB V)`],
      kvZusatz: [`${rate(supplement)} aus ${formatEuro(sums.kv.base)}. Ein neuer Zusatzbeitrag gilt für Betriebsrenten zwei Monate später (§ 248 Satz 3 SGB V)`],
      pv: [`${rate(p.pv + extra)} aus ${formatEuro(sums.pv.base)}, ohne Freibetrag, allein vom Rentner getragen (§ 59 Abs. 1 SGB XI)`],
      ...(sums.kv.base || sums.pv.base ? {} : { sv: how }),
    },
  }
}

/** Lines 8 and 29 to 32 of the Lohnsteuerbescheinigung for pensions with the same first year. */
export interface CertificatePension {
  year: number
  amount: Cents
  /** Null when only a death benefit or a lump sum was paid. */
  base: Cents | null
  /** "03 - 12" when the running pension was not paid all year. */
  months: string | null
  single: Cents
}
export function certificatePensions(slips: { month: string; pension?: { parts: PensionPay[] } }[]): CertificatePension[] {
  const paid = slips[0]?.month.slice(0, 5) ?? ''
  const years = new Map<number, { amount: Cents; single: Cents; bases: Map<string, Cents>; months: Set<string> }>()
  for (const s of slips) {
    for (const p of s.pension?.parts ?? []) {
      if (p.year === null) continue
      const y = years.get(p.year) ?? { amount: 0, single: 0, bases: new Map(), months: new Set() }
      y.amount += p.amount + p.once + p.single
      y.single += p.single
      if (p.amount || p.once) y.bases.set(p.ref, Math.max(p.base, y.bases.get(p.ref) ?? 0))
      if (p.amount) for (const m of p.shares?.map((x) => x.month) ?? [s.month]) y.months.add(m)
      years.set(p.year, y)
    }
  }
  return [...years].sort(([a], [b]) => a - b).map(([year, y]) => {
    // Paid in January for December, or in advance: the form only knows the months of its year.
    const months = [...y.months].filter((m) => m.startsWith(paid)).map((m) => m.slice(5)).sort()
    const whole = months[0] === '01' && months.at(-1) === '12'
    return { year, amount: y.amount, base: y.bases.size ? [...y.bases.values()].reduce((n, v) => n + v, 0) : null, months: months.length && !whole ? `${months[0]} - ${months.at(-1)}` : null, single: y.single }
  })
}
/** The same as lines of the form; line 8 is repeated when the years differ. */
export const certificatePensionRows = (list: CertificatePension[]): { nr: string; text: string; value: Cents | string }[] =>
  list.flatMap((p) => [
    ...(list.length > 1 ? [{ nr: '8', text: `Davon Versorgungsbezüge mit Beginn ${p.year}`, value: p.amount }] : []),
    ...(p.base === null ? [] : [{ nr: '29', text: 'Bemessungsgrundlage für den Versorgungsfreibetrag zu 8.', value: p.base }]),
    { nr: '30', text: 'Maßgebendes Kalenderjahr des Versorgungsbeginns zu 8. und/oder 9.', value: String(p.year) },
    ...(p.months ? [{ nr: '31', text: 'Bei unterjähriger Zahlung: Erster und letzter Monat, für den Versorgungsbezüge gezahlt wurden', value: p.months }] : []),
    ...(p.single ? [{ nr: '32', text: 'Sterbegeld, Kapitalauszahlungen/Abfindungen und Nachzahlungen von Versorgungsbezügen (in 3. und 8. enthalten)', value: p.single }] : []),
  ])

const PAYER = 'Z'
/** Pensions have statements of their own beside those of the employer, under the number of the Zahlstelle. */
export const statementKey = (s: { sv: { insurer: string | null }; pension?: unknown }): string => `${s.sv.insurer ?? ''}${s.pension ? PAYER : ''}`
export const ofPayer = (key: string): boolean => key.endsWith(PAYER)
export const insurerOf = (key: string): string => key.replace(PAYER, '')
export const statementName = (key: string): string => `${insurerName(insurerOf(key) || null)}${ofPayer(key) ? ', Zahlstelle' : ''}`

/** Due on the 15th of the month after the payment (§ 256 Abs. 1 SGB V), the statement two working days before (§ 28f Abs. 3 SGB IV). */
export function payerDates(paid: IsoDate): { due: IsoDate; arrives: IsoDate; pay: IsoDate } {
  const back = (from: IsoDate, days: number) => {
    let day = from
    for (let n = 0; n < days; ) if (isBankDay((day = addDays(day, -1)))) n++
    return day
  }
  const day = `${addMonths(`${paid.slice(0, 7)}-01`, 1).slice(0, 7)}-15`
  const pay = isBankDay(day) ? day : back(day, 1)
  const arrives = back(pay, 2)
  return { pay, arrives, due: back(arrives, 1) }
}
