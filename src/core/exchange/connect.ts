/** What a connected program may do, and the right a person needs for it. */
export const connectScopes = {
  'documents:write': { label: 'Belege abgeben', hint: 'Dateien landen im Belegeingang', permission: 'belege:write' },
  'invoices:write': { label: 'Rechnungen abgeben', hint: 'Mit Beträgen und Steuer, fertig zum Buchen', permission: 'belege:write' },
  'postings:write': { label: 'Buchungen vorschlagen', hint: 'Gebucht wird erst, wenn hier jemand zustimmt', permission: 'rewe:write' },
  'partners:write': { label: 'Kunden und Lieferanten anlegen und ändern', hint: 'Adressen, Kontonummern, Zahlungsziele', permission: 'rewe:write' },
  'articles:write': { label: 'Artikel anlegen und ändern', hint: 'Für das Schreiben von Rechnungen', permission: 'auftrag:write' },
  'reports:read': { label: 'Auswertungen lesen', hint: 'Konten, Salden, BWA, offene Posten, Journal', permission: 'rewe:read' },
} as const
export type ConnectScope = keyof typeof connectScopes
export const connectScopeNames = Object.keys(connectScopes) as [ConnectScope, ...ConnectScope[]]
