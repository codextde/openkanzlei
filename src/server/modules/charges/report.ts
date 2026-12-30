import { z } from 'zod'
import { formatDate } from '../../../core/dates.ts'
import { type Cents, formatEuro, sum } from '../../../core/money.ts'
import { type ClaimResult, claimInterest, dayAfterDue, fullInterest, lateCharge, lateFee, litigationInterest, type Run, suspensionInterest } from '../../../core/tax/charges.ts'
import { graceEnd, type Place } from '../../../core/tax/deadlines.ts'
import { zCents, zDate } from '../../module.ts'
import { chargeKinds } from './kinds.ts'

const money = zCents.min(0, 'Der Betrag darf nicht negativ sein').max(100_000_000_000)
const signed = zCents.min(-100_000_000_000).max(100_000_000_000)
const zPaid = z.object({ date: zDate, amount: money })
const zYear = z.number().int().min(2018, 'Zinsen und Zuschläge rechnet das Programm für Steuerjahre ab 2018').max(2100)
const day = zDate.min(1, 'Datum fehlt')

export const zInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('latePayment'), amount: money, due: day, filed: zDate.nullable(), payments: z.array(zPaid).max(60), asOf: day, cash: z.boolean() }),
  z.object({ kind: z.literal('full'), taxYear: zYear, farming: z.boolean(), prepayments: signed, payments: z.array(zPaid).max(60), steps: z.array(z.object({ effective: day, target: signed, special: z.array(z.object({ amount: signed, arose: z.number().int().min(2018).max(2100) })).max(10) })).min(1).max(12) }),
  z.object({ kind: z.literal('lateFee'), of: z.enum(['annual', 'base', 'income', 'event', 'periodic']), taxYear: zYear, advised: z.boolean(), farming: z.boolean(), due: zDate.nullable(), ordered: zDate.nullable(), extended: zDate.nullable(), requested: zDate.nullable(), filed: zDate.nullable(), effective: zDate.nullable(), tax: money, credited: money, income: money }),
  z.object({ kind: z.literal('deferral'), due: day, instalments: z.array(zPaid).min(1).max(60), credited: money }),
  z.object({ kind: z.literal('evasion'), start: day, instalments: z.array(zPaid).min(1).max(60), credited: money }),
  z.object({ kind: z.literal('litigation'), pending: day, refunded: day, payments: z.array(zPaid).min(1).max(60), credited: money }),
  z.object({ kind: z.literal('suspension'), amount: money, objection: day, due: day, effectiveFrom: zDate.nullable(), end: day, credited: money }),
])
export type ChargeInput = z.output<typeof zInput>
type Of<K extends ChargeInput['kind']> = Extract<ChargeInput, { kind: K }>

export interface ReportLine {
  text: string
  from: string | null
  to: string | null
  /** Full months of interest, or the number of the started month. */
  months: number | null
  base: Cents | null
  /** Hundredths of a percent a month. */
  rate: number | null
  cents: Cents
}
export interface Report {
  /** What the office should ask for; negative goes to the client. null: the law gives no figure. */
  amount: Cents | null
  label: string
  facts: [label: string, value: string][]
  groups: { title: string; lines: ReportLine[] }[]
  notes: string[]
  law: string
  /** § 233a Abs. 8 AO */
  waived: Cents
}

const small = (total: Cents, fixed: Cents) => (total && !fixed && Math.abs(total) < 1_000 ? ['Zinsen unter 10 Euro werden nicht festgesetzt (§ 239 Abs. 2 Satz 2 AO).'] : [])
const runLines = (text: string, run: Run, sign: 1 | -1): ReportLine[] => run.parts.map((p) => ({ text, from: p.from, to: p.to, months: p.days / 30, base: run.base, rate: p.rate, cents: sign * p.cents || 0 }))
const HALF = 'Der Zinssatz von 0,5 % im Monat gilt hier unverändert (§ 238 Abs. 1 Satz 1 AO).'

function latePayment(i: Of<'latePayment'>, place: Place): Report {
  const r = lateCharge({ ...i, place })
  const paid = sum(i.payments.map((p) => p.amount))
  return {
    amount: r.charge, label: 'Säumniszuschläge', law: '§ 240 AO', waived: 0,
    facts: [['Letzter Tag zum Zahlen', formatDate(r.due)], ...(i.cash ? [] : [['Schonfrist bei Überweisung bis', formatDate(graceEnd(r.due, place))] as [string, string]]), ...(paid < i.amount ? [['Noch offen', `${formatEuro(i.amount - paid)}, gerechnet bis ${formatDate(i.asOf)}`] as [string, string]] : [])],
    groups: r.steps.length ? [{ title: 'Angefangene Monate', lines: r.steps.map((s) => ({ text: `${s.month}. Monat, offen ${formatEuro(s.open)}`, from: null, to: null, months: s.month, base: s.base, rate: 100, cents: s.charge })) }] : [],
    notes: [r.charge ? 'Je angefangenem Monat 1 % des auf 50 Euro abgerundeten Rückstands.' : 'Die Zahlung ist pünktlich oder in der Schonfrist von drei Tagen eingegangen (§ 240 Abs. 3 AO).', ...(i.cash ? ['Bei Bargeld und Scheck gibt es keine Schonfrist (§ 240 Abs. 3 Satz 2 AO).'] : [])],
  }
}

const partNames = { owed: 'Nachzahlung', refund: 'Erstattung', dropped: 'Frühere Zinsen entfallen' }
function full(i: Of<'full'>): Report {
  const steps = fullInterest(i)
  const last = steps.at(-1)!
  const short = steps.some((s) => s.target < s.before) && !steps.at(-1)!.parts.some((p) => p.lines.some((l) => l.kind === 'refund'))
  return {
    amount: last.fixed, label: last.fixed < 0 ? 'Erstattungszinsen' : 'Nachzahlungszinsen', law: '§§ 233a, 238, 239 AO', waived: last.waived,
    facts: [['Unterschiedsbetrag', formatEuro(last.target - last.before)], ['Beginn des Zinslaufs', formatDate(last.parts[0]?.start)], ...(last.waived ? [['Zu erlassen wegen freiwilliger Zahlung (§ 233a Abs. 8 AO)', formatEuro(last.waived)] as [string, string]] : [])],
    groups: steps.map((s, n) => ({
      title: `${n ? 'Änderung' : 'Bescheid'}, wirksam ab ${formatDate(s.effective)}`,
      lines: [
        ...(s.carried ? [{ text: 'Bisherige Zinsen', from: null, to: null, months: null, base: null, rate: null, cents: s.carried }] : []),
        ...s.parts.flatMap((p) => p.lines.flatMap((l) => runLines(`${partNames[l.kind]}${p.arose ? `, Ereignis ${p.arose}` : ''}`, l.run, l.kind === 'owed' ? 1 : -1))),
      ],
    })),
    notes: [
      'Verzinst wird nur die Steuer, ohne Solidaritätszuschlag. Der Betrag ist auf 50 Euro abgerundet, Zinsen auf volle Euro zugunsten der Mandantschaft.',
      ...(short ? ['Erstattungszinsen gibt es nur auf Beträge, die gezahlt waren (§ 233a Abs. 3 Satz 3 AO). Bitte tragen Sie die Zahlungen vollständig ein.'] : []),
      ...(i.steps.some((s) => s.special.length) ? ['Für Verlustrückträge und rückwirkende Ereignisse beginnt der Zinslauf 15 Monate nach dem Jahr, in dem sie eingetreten sind (§ 233a Abs. 2a AO). Für Folgeänderungen von Bilanzansätzen gilt das nicht (§ 4 Abs. 2a EStG).'] : []),
      ...small(last.total, last.fixed),
    ],
  }
}

const duties = { none: 'Kein Zuschlag', discretion: 'Das Finanzamt entscheidet nach Ermessen', mandatory: 'Zwingend von Amts wegen' }
function filing(i: Of<'lateFee'>, place: Place): Report {
  const r = lateFee({ ...i, kind: i.of, place, due: i.due ?? undefined })
  return {
    amount: r.fee, label: 'Verspätungszuschlag', law: '§ 152 AO', waived: 0, groups: [],
    facts: [
      ['Frist', `${formatDate(r.deadline)} (${r.deadlineLaw})`], ...(r.mandatoryAfter ? [['Zwingend bei Abgabe nach dem', formatDate(r.mandatoryAfter)] as [string, string]] : []), ['Festsetzung', duties[r.duty]], ['Angefangene Monate', String(r.months)],
      ...(r.perMonth ? [['Je Monat', formatEuro(r.perMonth)] as [string, string]] : []),
    ],
    notes: [
      ...r.reasons, ...(r.fee === null ? ['Für Voranmeldungen und Lohnsteueranmeldungen gibt das Gesetz keinen Satz vor. Dauer, Häufigkeit und Höhe der Steuer sind zu berücksichtigen (§ 152 Abs. 8 AO).'] : []),
      ...(r.duty === 'discretion' ? ['Ist die Verspätung entschuldbar und glaubhaft gemacht, darf kein Zuschlag festgesetzt werden (§ 152 Abs. 1 Satz 2 AO).'] : []),
    ],
  }
}

const claimReport = (kind: ChargeInput['kind'], r: ClaimResult, facts: Report['facts'], sign: 1 | -1, text: (n: number) => string, notes: string[] = []): Report => ({
  amount: r.fixed, label: chargeKinds[kind].label, law: `${chargeKinds[kind].law}, §§ 238, 239 AO`, waived: 0, facts: [['Beginn des Zinslaufs', formatDate(r.start)], ...facts],
  groups: [{ title: 'Zinslauf', lines: [...r.lines.flatMap((l, n) => runLines(text(n), l.run, sign)), ...(r.credited ? [{ text: 'Angerechnete Zinsen nach § 233a AO', from: null, to: null, months: null, base: null, rate: null, cents: -sign * r.credited }] : [])] }],
  notes: [HALF, ...notes, ...small(r.total, r.fixed)],
})

/** BFH, referral to the Federal Constitutional Court; covers interest for 1.1.2019 to 15.4.2021. */
const courtNote = 'Dem Bundesverfassungsgericht liegt die Frage vor, ob 0,5 % im Monat bei Aussetzungszinsen für 2019 bis April 2021 verfassungsgemäß ist (1 BvL 8/24). Bitte prüfen Sie den aktuellen Stand.'

export function calculate(i: ChargeInput, place: Place): Report {
  switch (i.kind) {
    case 'latePayment': return latePayment(i, place)
    case 'full': return full(i)
    case 'lateFee': return filing(i, place)
    case 'deferral': return claimReport(i.kind, claimInterest({ start: dayAfterDue(i.due, place), instalments: i.instalments, credited: i.credited, place }), [], 1, (n) => `${n + 1}. Rate`)
    case 'evasion': return claimReport(i.kind, claimInterest({ start: i.start, instalments: i.instalments, credited: i.credited }), [], 1, (n) => `${n + 1}. Zahlung`, ['Der Zinslauf endet mit der Zahlung. Tragen Sie bei späterer Zahlung den Fälligkeitstag ein, denn für Zeiten mit Säumniszuschlag, Stundung oder Aussetzung fallen keine Hinterziehungszinsen an (§ 235 Abs. 3 AO).'])
    case 'litigation': return claimReport(i.kind, litigationInterest(i), [['Erstattet am', formatDate(i.refunded)]], -1, (n) => `${n + 1}. Zahlung`)
    case 'suspension': {
      const r = suspensionInterest(i)
      return claimReport(i.kind, r, [['Ende der Aussetzung', formatDate(i.end)]], 1, () => 'Ausgesetzter Betrag', r.start <= '2021-04-15' && i.end >= '2019-01-01' ? [courtNote] : [])
    }
  }
}
