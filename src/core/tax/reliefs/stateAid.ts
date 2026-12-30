import type { Cents } from '../../money.ts'

/** Firms in difficulty and open recovery orders (Art. 1 Abs. 4, Art. 2 Nr. 18 AGVO), in the words of the customs leaflet 1139a of 20.2.2025. */
export const firmSizes = { micro: 'Kleinstunternehmen', small: 'Kleines Unternehmen', medium: 'Mittleres Unternehmen', large: 'Großes Unternehmen' } as const
export type FirmSize = keyof typeof firmSizes
export type Legal = 'kapges' | 'persges' | 'einzel'
export const aidKeys = ['insolvency', 'halfLost', 'ratios', 'rescue', 'recovery'] as const
export type AidKey = (typeof aidKeys)[number]
export interface AidFacts {
  legal: Legal
  size: FirmSize | null
  /** Less than three years old. */
  young: boolean
  /** Someone else has to bear all losses, for example under a profit transfer agreement. */
  covered: boolean
  answers: Partial<Record<AidKey, boolean>>
}

export function aidQuestions(i: Pick<AidFacts, 'legal' | 'size' | 'young'>): { key: AidKey; label: string }[] {
  const lost = i.legal !== 'einzel' && !(i.young && i.size !== 'large')
  return [
    { key: 'insolvency', label: 'Das Unternehmen ist zahlungsunfähig oder überschuldet, oder ein Insolvenzverfahren läuft' },
    ...(lost ? [{ key: 'halfLost' as const, label: i.legal === 'kapges' ? 'Mehr als die Hälfte des Stammkapitals ist durch Verluste verloren' : 'Mehr als die Hälfte der Eigenmittel ist durch Verluste verloren' }] : []),
    ...(i.size === 'large' ? [{ key: 'ratios' as const, label: 'In beiden letzten Jahren lag der Verschuldungsgrad über 7,5 und die Zinsdeckung unter 1,0' }] : []),
    { key: 'rescue', label: 'Eine Rettungsbeihilfe ist noch offen, oder ein Umstrukturierungsplan läuft (zählt nicht bei § 53a EnergieStG)' },
    { key: 'recovery', label: 'Eine unzulässige Beihilfe wurde zurückgefordert und nicht pünktlich gezahlt' },
  ]
}
export function aidState(i: AidFacts): { missing: string[]; reasons: string[] } {
  const questions = aidQuestions(i)
  return {
    missing: [...(i.size === null ? ['Unternehmensgröße'] : []), ...questions.filter((q) => i.answers[q.key] === undefined).map((q) => q.label)],
    reasons: questions.filter((q) => i.answers[q.key] && (q.key === 'recovery' || !i.covered)).map((q) => q.label),
  }
}
/** Everything in equity but the share capital, with profits and losses: a corporation is in difficulty when this is below minus half the capital. */
export const besideCapital = (i: { capital: Cents; equity: Cents }): { rest: Cents; lost: boolean } => ({ rest: i.equity - i.capital, lost: i.equity - i.capital < -i.capital / 2 })
