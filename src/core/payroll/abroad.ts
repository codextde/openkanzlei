import { type Cents, formatEuro } from '../money.ts'
import { mulDiv } from '../tax/est.ts'
import type { AbroadMonth, DayCount } from './abroadDays.ts'
import { countryName, splitBases, stayPay } from './abroadKinds.ts'
import type { AbroadPay, PayLine } from './slip.ts'

interface Exempt {
  treaty: Cents
  decree: Cents
}
/** Share of an amount by working days; half days are possible. */
const share = (amount: Cents, days: number, total: number) => (total > 0 && amount > 0 ? mulDiv(amount, Math.round(days * 2), Math.round(total * 2)) : 0)
const byDays = (amount: Cents, c: DayCount): Exempt => ({ treaty: share(amount, c.treaty, c.total), decree: share(amount, c.decree, c.total) })
const plus = (a: Exempt, b: Exempt): Exempt => ({ treaty: a.treaty + b.treaty, decree: a.decree + b.decree })

/** Taxable part of the pay expected for the rest of the year. */
export const taxableRest = (m: AbroadMonth | null | undefined, amount: Cents): Cents => (m && m.left.total > 0 ? amount - share(amount, m.left.treaty + m.left.decree, m.left.total) : amount)

export interface SplitPay {
  regular: Cents
  once: Cents
  /** Tax days for the daily table; null: nothing is exempt, the monthly table applies (R 39b.5 Abs. 2 LStR). */
  days: number | null
  pay: Omit<AbroadPay, 'foreign'> | null
}

/**
 * Splits taxable pay into the exempt and the taxed part (BMF 08.10.2024, BStBl I S. 1308): first what belongs to one side alone,
 * then the rest by working days, one-time pay by the days of the year it was earned in.
 */
export function splitPay(m: AbroadMonth, lines: PayLine[], pay: { regular: Cents; once: Cents; late: Cents; calendar: number }): SplitPay {
  const target = (nr: string) => m.direct.find((d) => d.nr === nr)?.to ?? (stayPay.includes(nr) ? 'abroad' : null)
  const part = (kind: 'laufend' | 'sonstig', amount: Cents, days: DayCount): Exempt => {
    const sum = (to: 'abroad' | 'home' | 'lastYear') => lines.reduce((n, l) => ((l.kind === 'earning' || l.kind === 'benefit') && l.tax === kind && target(l.nr) === to ? n + l.amount : n), 0)
    const abroad = Math.min(amount, sum('abroad'))
    const earlier = Math.min(amount - abroad, sum('lastYear'))
    const rest = Math.max(0, amount - abroad - earlier - sum('home'))
    const direct: Exempt = { treaty: 0, decree: 0 }
    if (m.kind) direct[m.kind] = abroad
    return plus(plus(direct, byDays(earlier, m.lastYear)), byDays(rest, days))
  }
  const regular = part('laufend', pay.regular, m.regular)
  // Late pay for an earlier year is taxed in full here; the return of the employee sorts it out.
  const once = part('sonstig', pay.once - Math.max(0, pay.late), m.once)
  const total = regular.treaty + regular.decree + once.treaty + once.decree
  if (!total) return { regular: pay.regular, once: pay.once, days: null, pay: null }
  const left = { regular: pay.regular - regular.treaty - regular.decree, once: pay.once - once.treaty - once.decree }
  // Tax days: calendar days by the share of working days in Germany, rounded down (Rn. 16a).
  const days = m.regular.total > 0 ? Math.floor((pay.calendar * m.regular.home) / m.regular.total) : pay.calendar
  return {
    ...left, days: left.regular || left.once ? Math.max(1, days) : 0,
    pay: {
      treaty: { regular: regular.treaty, once: once.treaty }, decree: { regular: regular.decree, once: once.decree },
      days: { abroad: m.regular.treaty + m.regular.decree, total: m.regular.total, basis: m.basis }, countries: m.countries,
    },
  }
}

export const exemptPay = (p: Pick<AbroadPay, 'treaty' | 'decree'> | undefined): Cents => (p ? p.treaty.regular + p.treaty.once + p.decree.regular + p.decree.once : 0)

export const noExempt: Omit<AbroadPay, 'foreign'> = { treaty: { regular: 0, once: 0 }, decree: { regular: 0, once: 0 }, days: { abroad: 0, total: 0, basis: 'month' }, countries: [] }

/** Months or days under the social security of another state. */
export interface ForeignCover {
  /** Paid working days that stay insured in Germany, and all of the month. */
  insured: number
  total: number
  /** The contributions there count like the German pension insurance (BMF 14.08.2025, Rn. 13): EU, or a state with an agreement. */
  pension: boolean
}
/** Contributable pay of a month that is insured in Germany for a part only. */
export function insuredPay(cover: ForeignCover, lines: PayLine[], pay: Cents): Cents {
  const abroad = lines.reduce((n, l) => (stayPay.includes(l.nr) && l.sv === 'laufend' ? n + l.amount : n), 0)
  return share(Math.max(0, pay - abroad), cover.insured, cover.total)
}

/** All pay of a month is exempt because of who the person is, not of where the days were worked. */
export const allExempt = (reason: 'commuter' | 'inbound', country: string, pay: { regular: Cents; once: Cents }): Omit<AbroadPay, 'foreign'> =>
  ({ ...noExempt, treaty: pay, countries: [country], reason })
const wholeText = (p: Pick<AbroadPay, 'reason' | 'countries'>): string => {
  const land = p.countries.map(countryName).join(', ')
  return p.reason === 'commuter' ? `Grenzgänger: Nur der Wohnsitzstaat ${land} besteuert den Lohn` : `Entsandt nach Deutschland: Nur der Heimatstaat ${land} besteuert den Lohn`
}

/** How the exempt pay came about, for the reader of the slip. */
export function abroadHow(p: Omit<AbroadPay, 'foreign'>): string[] {
  if (p.reason) return [`Steuerfrei nach Doppelbesteuerungsabkommen: ${formatEuro(exemptPay(p))}`, wholeText(p)]
  const law = [...(p.treaty.regular + p.treaty.once ? ['Doppelbesteuerungsabkommen'] : []), ...(p.decree.regular + p.decree.once ? ['Auslandstätigkeitserlass'] : [])].join(' und ')
  const regular = p.treaty.regular + p.decree.regular
  const once = p.treaty.once + p.decree.once
  const days = (n: number) => n.toLocaleString('de-DE')
  return [
    `Steuerfrei nach ${law}: ${formatEuro(regular + once)}${regular && once ? `, davon sonstige Bezüge ${formatEuro(once)}` : ''}`,
    ...(regular ? [`Laufender Lohn nach ${days(p.days.abroad)} von ${days(p.days.total)} Arbeitstagen (${splitBases[p.days.basis]}), Bezüge nur für den Einsatz ganz`] : []),
    ...(once ? ['Sonstige Bezüge nach den Arbeitstagen des Jahres, für das sie gezahlt werden'] : []),
  ]
}

/** The parts of a slip that concern the stay: exempt pay by its law, and the days behind it. */
export function abroadRows(p: AbroadPay): { law: string; regular: Cents; once: Cents }[] {
  return [
    { law: 'Doppelbesteuerungsabkommen', ...p.treaty },
    { law: 'Auslandstätigkeitserlass', ...p.decree },
  ].filter((r) => r.regular || r.once)
}
export const abroadTitle = (p: Pick<AbroadPay, 'reason'>): string => (p.reason === 'commuter' ? 'Grenzgänger' : p.reason ? 'Entsandt nach Deutschland' : 'Auslandseinsatz')
export const foreignLawText = (p: AbroadPay): string =>
  p.foreign < 1 ? 'Deutsche Sozialversicherungsbeiträge nur für den Teil des Monats, in dem deutsches Recht gilt.' : `Keine deutschen Sozialversicherungsbeiträge: Es gilt das Recht des ${p.reason ? 'Heimatstaats' : 'Einsatzlandes'}.`
export const abroadDaysText = (p: AbroadPay): string => p.reason ? `${wholeText(p)}.` : `${p.days.abroad.toLocaleString('de-DE')} von ${p.days.total.toLocaleString('de-DE')} Arbeitstagen im Ausland, gerechnet nach: ${splitBases[p.days.basis]}`
export const progressionText = (p: AbroadPay): string | null => p.reason ? null : 'Der steuerfreie Lohn erhöht den Steuersatz auf Ihr übriges Einkommen (Progressionsvorbehalt). Liegt er über 410 € im Jahr, müssen Sie eine Einkommensteuererklärung abgeben.'
