import { type Cents, formatEuro } from '../../../core/money.ts'
import type { TaxStep } from '../../../core/tax/est.ts'
import type { AssessmentKind } from './states.ts'

export interface Line {
  key: string
  label: string
  law: string
  /** What the return says; null when there was none. */
  ours: Cents | null
  theirs: Cents
}
export interface Difference {
  key: string
  label: string
  law: string
  /** Theirs less ours: positive costs the taxpayer money. */
  amount: Cents
  /** Estimated effect on the tax; 0 for a limit, whose effect shows in the line it caps. */
  effect: Cents
  /** The office went further than the return in favour of the client: no reason for an objection. */
  favour: boolean
  text: string
}

/** Sums and steps that only pass on what changed above them. */
const passes = /^(Summe|Gesamtbetrag|Einkommen$|Einkommen vor|Einkünfte aus|Einkünfte aller|Sonstige Einkünfte|Zu versteuerndes|Tarifliche|Einkommensteuer nach|Festzusetzende|Nachzahlung|Erstattung|Maßgebender|Gewerbeertrag|Körperschaftsteuer \(|Solidaritätszuschlag|Kirchensteuer|Steuerrückstellung|Gewerbesteuerrückstellung|Steuermessbetrag|Günstigerprüfung|Kapitalerträge in|Zumutbare|Außergewöhnliche Belastungen \(|Einkünfte mit Progression|Nach Anteilen|Durchschnittliche Einkünfte aus Land|Steuer der drei Jahre|Dieselbe Steuer|nachversteuerungspflichtiger Betrag|nachzuversteuern)/
const afterTariff = /§ (34c|34g|35|35a|35c|36|31 Satz 4|32d|32c Abs. 1|34a Abs. 4)\b/
/** The more, the better for the client. */
const helps = /^(Höchstbetrag der Anrechnung|höchstens begünstigter|mit [\d,]+ % besteuert|Verbleibender Verlust|Freibetrag .* bleibt übrig)/

const only: Partial<Record<AssessmentKind, RegExp>> = { gewst: /^(Steuermessbetrag|Zerlegungsanteil|Gewerbesteuer |Vorauszahlungen|Gewerbesteuerrückstellung|Erstattungsanspruch)/ }
const without: Partial<Record<AssessmentKind, RegExp>> = { gewstm: /^(Gewerbesteuer |Vorauszahlungen|Gewerbesteuerrückstellung|Erstattungsanspruch|Zerlegungsanteil)/ }

/** The lines an assessment of this kind has, taken from the calculation of the return. */
export function linesFor(kind: AssessmentKind, steps: TaxStep[]): Line[] {
  const seen = new Map<string, number>()
  return steps
    .filter((s) => (!only[kind] || only[kind].test(s.label)) && !without[kind]?.test(s.label) && !s.label.startsWith('Günstigerprüfung'))
    .map((s) => {
      const name = s.label.replace(/\s*\(.*\)$/, '')
      const n = (seen.get(name) ?? 0) + 1
      seen.set(name, n)
      return { key: n > 1 ? `${name}#${n}` : name, label: s.label, law: s.law, ours: s.amount, theirs: s.amount }
    })
}

const plain = (label: string) => label.replace(/^[^:]{1,30}: /, '')
const isPassing = (line: Pick<Line, 'label'>) => passes.test(plain(line.label))

/** Line by line: where the office left the return, in words, and roughly what it costs. */
export function differences(lines: Line[], marginalRate: number): Difference[] {
  return lines
    .filter((l) => l.ours !== null && l.theirs !== l.ours && !isPassing(l))
    .map((l) => {
      const amount = l.theirs - l.ours!
      const better = helps.test(plain(l.label))
      const effect = better ? 0 : afterTariff.test(l.law) ? amount : Math.round(amount * marginalRate)
      const value = formatEuro(Math.abs(amount))
      const deduction = l.ours! < 0 || l.theirs < 0
      const what = deduction ? (amount > 0 ? `${value} weniger anerkannt als erklärt` : `${value} mehr anerkannt als erklärt`) : amount > 0 ? `${value} höher angesetzt als erklärt` : `${value} niedriger angesetzt als erklärt`
      const gone = deduction && l.theirs === 0 ? 'Gar nicht anerkannt' : null
      return { key: l.key, label: l.label, law: l.law, amount, effect, favour: better ? amount > 0 : amount < 0, text: `${gone ?? what[0]!.toUpperCase() + what.slice(1)}.` }
    })
    .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect))
}
