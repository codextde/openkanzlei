/** What people look for first when a client moves; everything else is one sum. */
const labels: [table: string, label: string][] = [
  ['entries', 'Buchungen'], ['documents', 'Belege und Dokumente'], ['partners', 'Debitoren und Kreditoren'], ['bankTransactions', 'Bankumsätze'], ['assets', 'Anlagegüter'], ['employees', 'Beschäftigte'], ['payRuns', 'Lohnabrechnungen'], ['cashEntries', 'Kassenbuchungen'],
  ['salesDocs', 'Angebote und Rechnungen'], ['vatReturns', 'Umsatzsteuer-Meldungen'], ['taxReturns', 'Steuererklärungen'], ['deadlines', 'Fristen'], ['firmTasks', 'Aufgaben'], ['engagements', 'Aufträge'], ['workTimes', 'Zeiten'], ['portalMessages', 'Nachrichten'], ['legalMatters', 'Akten'],
]

export function describeCounts(counts: Record<string, number>): [label: string, value: string][] {
  const known = labels.filter(([table]) => counts[table]).map(([table, label]): [string, string] => [label, counts[table]!.toLocaleString('de-DE')])
  const rest = Object.entries(counts).reduce((n, [table, count]) => (labels.some(([t]) => t === table) ? n : n + count), 0)
  return rest ? [...known, ['Weitere Datensätze', rest.toLocaleString('de-DE')]] : known
}
