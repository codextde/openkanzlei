import type { Cents } from '../../../../core/money.ts'
import type { InterestPerson, OverdrawnInterest } from './interest.ts'

export interface PartnerRow {
  label: string
  strong?: boolean
  amounts: Cents[]
}
/** The calculation per person in the order of the BMF letter (example 8), where there is no official form. */
export function partnerRows(r: OverdrawnInterest): PartnerRow[] {
  const row = (label: string, of: (p: InterestPerson['result']) => Cents, strong = false): PartnerRow => ({ label, strong, amounts: r.people.map((p) => of(p.result)) })
  return [
    row('Entnahmen', (p) => p.withdrawals), row('Einlagen', (p) => -p.deposits), row(r.partners ? 'Gewinnanteil (Verlust erhöht)' : 'Gewinn (Verlust erhöht)', (p) => -p.profit),
    row('Über-/Unterentnahme des Jahres', (p) => p.year, true), row('Aus früheren Jahren', (p) => p.carried.overdrawing), row('Kumulierte Über-/Unterentnahme', (p) => p.cumulated, true),
    row('Kumulierter Entnahmenüberschuss', (p) => p.surplus), row('Niedrigerer Betrag', (p) => p.base, true), row('davon 6 %', (p) => p.flat),
    row(r.partners ? 'Anteilige übrige Schuldzinsen' : 'Übrige Schuldzinsen', (p) => p.interest), row('Kürzungsbetrag', (p) => -p.allowance), row('Höchstbetrag', (p) => p.cap), row('Hinzurechnung nach § 4 Abs. 4a EStG', (p) => p.added, true),
  ]
}
