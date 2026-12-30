/** What a client collects for the income tax return, by the keys of the document list. Shared by server and browser. */
export interface LineKind {
  topic: string
  /** What the amounts are for. Without it the paper itself is all the firm needs. */
  purposes?: Record<string, string>
  /** A second amount on the same receipt. */
  part?: string
  /** What the note says. */
  note: string
  hint?: string
}

const paper = (topic: string, hint?: string): LineKind => ({ topic, note: 'Bemerkung', hint })
const kinds: Record<string, LineKind> = {
  job: paper('Arbeit', 'Kommt nach Jahresende vom Arbeitgeber'),
  work: { topic: 'Arbeit', purposes: { tools: 'Arbeitsmittel, Fachbücher, Arbeitskleidung', training: 'Fortbildung', travel: 'Dienstreise', union: 'Gewerkschaft, Berufsverband', other: 'Bewerbung, Umzug, Telefon und Übriges' }, note: 'Was und wo', hint: 'Was Sie für den Beruf selbst bezahlt haben' },
  abroad: paper('Arbeit'), border: paper('Arbeit'), replacement: paper('Arbeit', 'Elterngeld, Kurzarbeitergeld, Krankengeld, Arbeitslosengeld'),
  child: { topic: 'Kinder', purposes: { childcare: 'Kita, Hort, Tagesmutter', schoolFees: 'Schulgeld' }, note: 'Einrichtung', hint: 'Ohne Essensgeld, mit Überweisung bezahlt' },
  household: { topic: 'Haus und Wohnung', purposes: { craftsmen: 'Handwerker', services: 'Putzhilfe, Garten, Pflege', minijob: 'Haushaltshilfe im Minijob' }, part: 'Davon Arbeitslohn und Fahrt', note: 'Firma und Arbeit', hint: 'Nur mit Rechnung und Überweisung. Der Lohnanteil steht auf der Rechnung' },
  rental: { topic: 'Vermietung', purposes: { repairs: 'Reparatur', propertyTax: 'Grundsteuer, Müll, Wasser', insurance: 'Versicherung', management: 'Hausverwaltung', otherCosts: 'Übriges' }, note: 'Firma und Arbeit' },
  loan: paper('Vermietung', 'Kommt nach Jahresende von der Bank'), calendar: paper('Vermietung'), monument: paper('Haus und Wohnung'),
  insurance: { topic: 'Versicherungen', purposes: { health: 'Krankenversicherung, selbst gezahlt', care: 'Pflegeversicherung, selbst gezahlt', extra: 'Zusatzversicherung', liability: 'Haftpflicht, Unfall, Berufsunfähigkeit, Leben', basic: 'Basisrente (Rürup)', fund: 'Versorgungswerk, freiwillige Rente' }, note: 'Versicherung' },
  riester: paper('Versicherungen'),
  donations: { topic: 'Spenden', purposes: { gift: 'Spende', party: 'Partei' }, note: 'Empfänger', hint: 'Bis 300 € genügt der Kontoauszug' },
  health: { topic: 'Gesundheit', purposes: { medical: 'Arzt, Zahnarzt, Medikamente, Brille', care: 'Pflege', other: 'Anderes' }, part: 'Davon erstattet', note: 'Was und wo', hint: 'Zählt erst ab einem Eigenanteil, Sammeln lohnt sich trotzdem' },
  bank: paper('Kapital und Rente', 'Kommt nach Jahresende von der Bank'), funds: paper('Kapital und Rente'), sharedCapital: paper('Kapital und Rente'), pension: paper('Kapital und Rente'), provisionPay: paper('Kapital und Rente'), foreignPension: paper('Kapital und Rente'),
  business: paper('Betrieb'), farm: paper('Betrieb'), timber: paper('Betrieb'),
}
const rest = paper('Weiteres')
export const lineKind = (key: string): LineKind => kinds[(key.startsWith('more:') ? key.slice(5) : key).split(':')[0]!] ?? rest
export const topicOrder = ['Arbeit', 'Kinder', 'Haus und Wohnung', 'Gesundheit', 'Versicherungen', 'Spenden', 'Vermietung', 'Kapital und Rente', 'Betrieb', 'Weiteres']

/** Lines the client can add; `key` is the one the list uses once the return knows about it. */
export const extraLines: Record<string, { key: string; title: string }> = {
  job: { key: 'more:job', title: 'Lohnsteuerbescheinigung' },
  work: { key: 'work:A', title: 'Ausgaben für den Beruf' },
  replacement: { key: 'more:replacement', title: 'Bescheid über Elterngeld, Krankengeld oder Arbeitslosengeld' },
  child: { key: 'more:child', title: 'Kinderbetreuung und Schulgeld' },
  rental: { key: 'more:rental', title: 'Miete und Kosten einer vermieteten Wohnung' },
  bank: { key: 'more:bank', title: 'Steuerbescheinigungen der Banken' },
  pension: { key: 'more:pension', title: 'Rentenbescheid' },
  other: { key: 'more:other', title: 'Sonstiges' },
}
/** Papers somebody else sends only after the year is over. */
export const comesLater = (key: string): boolean => /^(more:)?(job|bank|loan|pension|riester|provisionPay|sharedCapital)\b/.test(key)
