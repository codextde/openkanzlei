export const matterAreas = {
  civil: 'Vertrag und Forderung', labour: 'Arbeitsrecht', rent: 'Miete und Immobilien', traffic: 'Verkehr', family: 'Familie', inheritance: 'Erbrecht', company: 'Gesellschaftsrecht', tax: 'Steuerrecht', admin: 'Verwaltungsrecht', criminal: 'Straf- und Bußgeldsachen', insolvency: 'Insolvenz', other: 'Sonstiges',
} as const
export type MatterArea = keyof typeof matterAreas
export const sides = { claimant: 'Kläger, Gläubiger', defendant: 'Beklagter, Schuldner', adviser: 'Beratung' } as const
export const covers = { none: 'keine', asked: 'angefragt', granted: 'zugesagt', refused: 'abgelehnt' } as const
export const partyRoles = { opponent: 'Gegner', opponentLawyer: 'Anwalt der Gegenseite', coClient: 'Weiterer Auftraggeber', court: 'Gericht, Behörde', insurer: 'Rechtsschutzversicherung', liability: 'Haftpflichtversicherung', witness: 'Zeuge', expert: 'Sachverständiger', other: 'Weiterer Beteiligter' } as const
export type PartyRole = keyof typeof partyRoles
export const hearingKinds = { hearing: 'Mündliche Verhandlung', settlement: 'Güteverhandlung', evidence: 'Beweisaufnahme', verdict: 'Verkündung', site: 'Ortstermin', mediation: 'Mediation', meeting: 'Besprechung' } as const
export type HearingKind = keyof typeof hearingKinds
export const noteKinds = { note: 'Vermerk', call: 'Telefonat', meeting: 'Besprechung', sent: 'Ausgang', received: 'Eingang' } as const
export type NoteKind = keyof typeof noteKinds
export const titleKinds = { judgment: 'Urteil', enforcementOrder: 'Vollstreckungsbescheid', costOrder: 'Kostenfestsetzungsbeschluss', settlement: 'Vergleich vor Gericht', deed: 'Notarielle Urkunde' } as const
export type TitleKind = keyof typeof titleKinds
