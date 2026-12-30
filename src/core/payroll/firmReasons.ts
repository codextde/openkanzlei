/** Reasons for sending the data of the firm (Gemeinsame Grundsätze § 28b SGB IV, Anlage 13). Also for the browser. */
export const firmReasons = { A01: 'Alle Daten des Betriebs', A02: 'Änderung', A03: 'Ende des Betriebs', A04: 'Nicht zuständig', A05: 'Wirtschaftsunterklasse abfragen', A06: 'Antwort auf eine Prüfaufforderung', A09: 'Neue abrechnende Stelle' } as const
export type FirmReason = keyof typeof firmReasons
/** A person starts these; the others answer the Bundesagentur. */
export const ownReasons = ['A01', 'A02', 'A03', 'A05', 'A09'] as const satisfies FirmReason[]
/** Reasons that carry the data of the firm and a day; the others hold the mandatory fields only (Verfahrensanforderung DXBD). */
export const withData = (r: FirmReason): boolean => ['A01', 'A02', 'A03', 'A06'].includes(r)
