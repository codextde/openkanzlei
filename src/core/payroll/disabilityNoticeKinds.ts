import type { IsoDate } from '../dates.ts'

/** Personengruppen of IW-Elan for people on the payroll, chosen by hand where the record does not say it. */
export const groups = {
  MSB2: 'Schwerbehindert, zählt nach Bescheid auf 2 Plätzen', MSB3: 'Schwerbehindert, zählt nach Bescheid auf 3 Plätzen', MGL2: 'Gleichgestellt, zählt nach Bescheid auf 2 Plätzen', MGL3: 'Gleichgestellt, zählt nach Bescheid auf 3 Plätzen',
  MSBA3: 'Schwerbehindert in Ausbildung, 3 Plätze', MGLA3: 'Gleichgestellt in Ausbildung, 3 Plätze', SBWF2: 'Schwerbehindert, vorher in einer Werkstatt', GLWF2: 'Gleichgestellt, vorher in einer Werkstatt',
  SBBA2: 'Schwerbehindert mit Budget für Arbeit', GLBA2: 'Gleichgestellt mit Budget für Arbeit', BS1: 'Bergmannsversorgungsschein',
} as const
export type Group = keyof typeof groups | 'SB1' | 'GL1' | 'SBA2' | 'GLA2' | 'SBAF2' | 'GLAF2'
export const offices = { VA: 'Versorgungsamt, Landkreis, Stadt', AFS: 'Amt für Soziales und Familie', BG: 'Andere Stelle (§ 152 Abs. 2 SGB IX)', AA: 'Agentur für Arbeit', ZST: 'Zentralstelle Bergmannsversorgungsschein' } as const

/** What the notice needs to know about a person beside the payroll. */
export interface Proof {
  group: keyof typeof groups | null
  office: keyof typeof offices | null
  place: string | null
  reference: string | null
  /** First day of the card or the decision; the last one is in the employee's record. */
  from: IsoDate | null
  /** Under 18 hours: approved by the Agentur für Arbeit, or asked for (§ 158 Abs. 2 SGB IX). */
  hours: 'normal' | 'approved' | 'applied'
  trainingStart: IsoDate | null
  /** End of the training, or last day in a workshop. */
  trainingEnd: IsoDate | null
  /** Somebody with 18 hours or more was hired while the job is dormant (§ 156 Abs. 2 Nr. 6). */
  replaced: { from: IsoDate; to: IsoDate | null } | null
  /** No workplace after § 156 Abs. 2 Nr. 1 to 5; `counted`: Nr. 1 and 4, the person still fills a place (§ 158 Abs. 1). */
  except: 'no' | 'none' | 'counted'
}
export const noProof: Proof = { group: null, office: null, place: null, reference: null, from: null, hours: 'normal', trainingStart: null, trainingEnd: null, replaced: null, except: 'no' }
