import { addDays, type IsoDate, makeDate, year } from '../dates.ts'
import { isWorkday, type Place } from '../tax/deadlines.ts'

/** The firm's own duties under the money laundering act (GwG, as of December 2026). */

export const riskAreas = { clients: 'Mandanten', services: 'Leistungen und Zahlungswege', regions: 'Länder und Regionen' } as const
export type RiskArea = keyof typeof riskAreas
export type RiskLevel = 'low' | 'normal' | 'high'

/** What the firm's own records say. */
export const riskFacts = { companies: 'Gesellschaften', cash: 'Mandanten mit Kassenbuch', pep: 'Politisch exponierte Personen', abroad: 'Mandanten außerhalb der EU', remote: 'Aus der Ferne identifiziert' } as const
export type RiskFact = keyof typeof riskFacts

export interface RiskFactor {
  key: string
  area: RiskArea
  title: string
  /** Where the factor comes from: annexes 1 and 2 of the act, or the profession. */
  source: string
  /** How often it occurs and how much damage it could do, 1 to 3. */
  likelihood: number
  impact: number
  note: string
  measures: string
  /** Figure from the firm's own records that belongs to it. */
  fact?: RiskFact
}

/** Starting point of the analysis; the firm rates and adds. */
export const riskFactors: RiskFactor[] = [
  { key: 'cash', area: 'clients', title: 'Betriebe mit viel Bargeld', source: 'Anlage 2 Nr. 1 e', likelihood: 2, impact: 2, fact: 'cash', note: '', measures: 'Kasse bei jeder Monatsbuchführung prüfen. Risiko des Mandanten jährlich neu bewerten.' },
  { key: 'owners', area: 'clients', title: 'Gesellschaften mit undurchsichtigen Eigentümern', source: 'Anlage 2 Nr. 1 c, d, f, h', likelihood: 1, impact: 3, fact: 'companies', note: '', measures: 'Eigentümer bis zur natürlichen Person klären und mit dem Transparenzregister abgleichen. Auf Vermerke im Auszug achten.' },
  { key: 'pep', area: 'clients', title: 'Politisch exponierte Personen', source: '§ 15 Abs. 3 Nr. 1', likelihood: 1, impact: 3, fact: 'pep', note: '', measures: 'Annahme nur mit Zustimmung der Leitung. Herkunft des Vermögens klären.' },
  { key: 'unusual', area: 'clients', title: 'Ungewöhnliche Umstände bei der Annahme', source: 'Anlage 2 Nr. 1 a', likelihood: 1, impact: 2, note: '', measures: 'Grund für den Wechsel der Kanzlei erfragen. Bei Zweifeln kein Mandat.' },
  { key: 'wealth', area: 'services', title: 'Vermögende Privatpersonen', source: 'Anlage 2 Nr. 2 a', likelihood: 1, impact: 2, note: '', measures: 'Größere Zuflüsse erklären und belegen lassen.' },
  { key: 'thirdParty', area: 'services', title: 'Treuhand und Zahlungen über Konten der Kanzlei', source: 'Anlage 2 Nr. 2 d', likelihood: 1, impact: 3, note: '', measures: 'Keine Zahlungen Dritter ohne Beleg über ihren Zweck annehmen.' },
  { key: 'formation', area: 'services', title: 'Gründung, Kauf und Verkauf von Gesellschaften und Grundstücken', source: '§ 15 Abs. 3 Nr. 3', likelihood: 1, impact: 3, note: '', measures: 'Sorgfaltspflichten vor dem ersten Entwurf erfüllen. Herkunft des Geldes klären.' },
  { key: 'remote', area: 'services', title: 'Mandanten ohne persönlichen Kontakt', source: 'Anlage 2 Nr. 2 c', likelihood: 1, impact: 2, fact: 'remote', note: '', measures: 'Identifizierung nur mit Online-Ausweis, Videoident oder vor Ort.' },
  { key: 'highRiskCountries', area: 'regions', title: 'Bezug zu Drittstaaten mit hohem Risiko', source: '§ 15 Abs. 3 Nr. 2, Anlage 2 Nr. 3', likelihood: 1, impact: 3, fact: 'abroad', note: '', measures: 'Vor der Annahme mit der Liste der EU-Kommission abgleichen.' },
  { key: 'domestic', area: 'regions', title: 'Mandanten aus Deutschland und der EU', source: 'Anlage 1 Nr. 3 a', likelihood: 1, impact: 1, note: '', measures: 'Allgemeine Sorgfaltspflichten.' },
]

export const riskLevel = (f: Pick<RiskFactor, 'likelihood' | 'impact'>): RiskLevel => (f.likelihood * f.impact >= 6 ? 'high' : f.likelihood * f.impact >= 3 ? 'normal' : 'low')
/** The firm is as exposed as its most exposed factor. */
export function overallRisk(factors: Pick<RiskFactor, 'likelihood' | 'impact'>[]): RiskLevel {
  const levels = factors.map(riskLevel)
  return levels.includes('high') ? 'high' : levels.includes('normal') ? 'normal' : 'low'
}

export interface Safeguard {
  key: string
  law: string
  title: string
  hint: string
  /** Months until somebody looks at it again. */
  every: number
}
/** § 6 GwG in the order of the act. */
export const safeguards: Safeguard[] = [
  { key: 'rules', law: '§ 6 Abs. 2 Nr. 1', title: 'Schriftliche Regeln für Annahme, Prüfung, Meldung und Aufbewahrung', hint: 'Wer prüft wen, womit, und wo steht das Ergebnis?', every: 12 },
  { key: 'officer', law: '§ 7 Abs. 3', title: 'Geldwäschebeauftragter, wenn die Kammer ihn anordnet', hint: 'Die Anordnungen Ihrer Steuerberaterkammer prüfen. Ab 2027 gehört ein Stellvertreter dazu. Bestellung vorab anzeigen.', every: 12 },
  { key: 'technology', law: '§ 6 Abs. 2 Nr. 4', title: 'Neue Programme und Verfahren auf Missbrauch geprüft', hint: 'Zum Beispiel Portale, Online-Identifizierung, neue Zahlungswege.', every: 12 },
  { key: 'staff', law: '§ 6 Abs. 2 Nr. 5', title: 'Zuverlässigkeit der Mitarbeiter', hint: 'Bei der Einstellung und bei Anlass, dokumentiert in der Personalakte.', every: 12 },
  { key: 'training', law: '§ 6 Abs. 2 Nr. 6', title: 'Unterrichtung aller Mitarbeiter', hint: 'Der Nachweis steht unten je Person.', every: 12 },
  { key: 'audit', law: '§ 6 Abs. 2 Nr. 7', title: 'Unabhängige Prüfung der Regeln', hint: 'Soweit Art und Umfang der Kanzlei das erfordern. Entbehrlich nur mit Begründung.', every: 24 },
  { key: 'whistleblowing', law: '§ 6 Abs. 5', title: 'Vertraulicher Weg für Hinweise', hint: 'Erfüllt durch „Verdacht melden“, auf Wunsch ohne Namen.', every: 24 },
  { key: 'inquiries', law: '§ 6 Abs. 6', title: 'Auskunft über Geschäftsbeziehungen der letzten fünf Jahre', hint: 'Mandanten nach dem Ende ablegen, nicht löschen.', every: 24 },
  { key: 'goaml', law: '§ 45 Abs. 1', title: 'Registrierung bei der FIU (goAML)', hint: 'Pflicht auch ohne Verdacht, ab 2027 mit Bußgeld (§ 56 Abs. 1 Nr. 69a). Zugang einmal im Jahr ausprobieren.', every: 12 },
]

/** Last day a reported transaction has to wait: the third working day after the report, Saturdays not counted (§ 46 Abs. 1 GwG). */
export function holdUntil(reported: IsoDate, place: Place): IsoDate {
  let day = reported
  for (let n = 0; n < 3; ) if (isWorkday((day = addDays(day, 1)), place)) n++
  return day
}

/** Five years from the end of the year in which it was recorded (§ 8 Abs. 4 GwG). */
export const keepUntil = (recorded: IsoDate): IsoDate => makeDate(year(recorded) + 5, 12, 31)
