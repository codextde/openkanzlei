import type { Account } from '../ledger/types.ts'
import { type CooperativeScope, specialPositions } from './special.ts'

/** Work steps per position, in our own words. Each step says what to look at and what would be wrong. */
export interface Position {
  key: string
  title: string
  /** What the work on this position has to show. */
  aim: string
  /** Accounts that belong here; positions without accounts concern the whole year. */
  match?: (a: Account) => boolean
  steps: string[]
  risk?: { title: string; likelihood: 1 | 2 | 3; impact: 1 | 2 | 3; response: string }
}
const at = (...prefixes: string[]) => (a: Account) => prefixes.some((p) => a.hgb === p || a.hgb?.startsWith(`${p}.`) === true)

export const positions: Position[] = [
  {
    key: 'opening', title: 'Eröffnung und Journal', aim: 'Das Jahr beginnt mit den Werten des letzten Abschlusses, und jede Buchung ist belegt und unverändert.',
    steps: ['Eröffnungswerte mit der letzten festgestellten Bilanz vergleichen; jede Abweichung erklären.', 'Journal auf Vollständigkeit prüfen: Die Nummern laufen durch, die Prüfsumme der Festschreibung stimmt.', 'Auffälligkeiten aus der Datenanalyse durchsehen und jede mit einem Vermerk abschließen.', 'Buchungen leitender Personen und der letzten Woche vor dem Stichtag einzeln mit Beleg ansehen.'],
    risk: { title: 'Ergebnis wird durch Handbuchungen am Jahresende gesteuert', likelihood: 1, impact: 3, response: 'Alle Handbuchungen ohne Geldfluss in den letzten Tagen des Jahres mit Beleg und Berechnung prüfen' },
  },
  {
    key: 'fixed', title: 'Anlagevermögen', match: at('aktiva.A'), aim: 'Alle Anlagen gibt es, sie gehören dem Mandanten, und ihr Wert ist richtig fortgeschrieben.',
    steps: ['Anlagenverzeichnis mit den Sachkonten abstimmen.', 'Größte Zugänge mit Rechnung, Lieferschein und Zahlung vergleichen; Datum der Betriebsbereitschaft prüfen.', 'Nutzungsdauer und Methode der Zugänge gegen AfA-Tabelle und Vorjahr halten, Abschreibung in einem Beispiel nachrechnen.', 'Reparaturkonten durchsehen: Steckt dort eine Anschaffung, die aktiviert gehört?', 'Abgänge prüfen: Erlös gebucht, Restbuchwert ausgebucht, Gegenstand wirklich weg?', 'Einige Gegenstände im Betrieb ansehen und im Verzeichnis wiederfinden, und umgekehrt.'],
  },
  {
    key: 'stock', title: 'Vorräte', match: at('aktiva.B.I'), aim: 'Der Bestand wurde gezählt und nicht über dem Wert angesetzt, den er noch hat.',
    steps: ['Zähllisten ansehen: Datum, Unterschriften, Menge. Einige Posten selbst nachzählen oder zum Stichtag zurückrechnen.', 'Einkaufspreise der größten Posten mit den letzten Rechnungen vergleichen.', 'Alte und langsam laufende Ware suchen und den Abschlag begründen lassen.', 'Unfertige Arbeiten: Stunden und Material je Auftrag mit den Aufschreibungen abgleichen.', 'Lieferungen kurz vor und nach dem Stichtag: Ware und Rechnung im selben Jahr?'],
    risk: { title: 'Vorräte sind zu hoch bewertet oder nicht gezählt', likelihood: 2, impact: 2, response: 'Bei der Zählung dabei sein oder nachträglich fortschreiben, Preise der größten Posten prüfen' },
  },
  {
    key: 'receivables', title: 'Forderungen aus Lieferungen und Leistungen', match: (a) => a.kind === 'customer' || at('aktiva.B.II.1')(a), aim: 'Die Forderungen bestehen und werden voraussichtlich bezahlt.',
    steps: ['Offene Posten je Kunde mit dem Sachkonto abstimmen.', 'Saldenbestätigungen für eine Stichprobe einholen; wer nicht antwortet, wird über den späteren Zahlungseingang geprüft.', 'Zahlungen nach dem Stichtag den offenen Posten zuordnen.', 'Überfällige Posten ab 90 Tagen besprechen: Wertberichtigung nötig, oder gibt es einen Streit über die Leistung?', 'Kunden mit Guthaben ansehen und bei größeren Beträgen umgliedern.'],
    risk: { title: 'Forderungen sind nicht einbringlich', likelihood: 2, impact: 2, response: 'Zahlungseingang nach dem Stichtag prüfen, alte Posten einzeln bewerten' },
  },
  {
    key: 'cash', title: 'Bank und Kasse', match: at('aktiva.B.IV', 'passiva.C.2'), aim: 'Geld und Bankschulden stimmen mit den Auszügen und der Zählung überein.',
    steps: ['Endbestände aller Bankkonten und Darlehen mit den Auszügen zum Stichtag vergleichen.', 'Bei der Bank nach allen Konten, Sicherheiten und Zeichnungsrechten fragen.', 'Zählprotokoll der Kasse zum Stichtag ansehen; Kassenbuch auf Tage im Minus prüfen.', 'Überträge zwischen eigenen Konten um den Stichtag herum verfolgen: auf beiden Seiten im selben Jahr?', 'Darlehen: Vertrag, Zinssatz und Tilgung prüfen, Zinsabgrenzung nachrechnen, Restlaufzeiten aufteilen.'],
  },
  {
    key: 'otherAssets', title: 'Sonstige Vermögensgegenstände und Abgrenzung', match: at('aktiva.B.II.2', 'aktiva.B.II.3', 'aktiva.B.II.4', 'aktiva.B.III', 'aktiva.C', 'aktiva.D', 'aktiva.E'), aim: 'Jeder Posten hat einen Nachweis und wird im nächsten Jahr aufgelöst oder bezahlt.',
    steps: ['Zusammensetzung jedes Kontos aufstellen; Posten aus Vorjahren begründen lassen.', 'Forderungen an nahestehende Personen: Vertrag, Zins und Rückzahlung prüfen.', 'Abgrenzungen für Versicherung, Miete und Lizenzen aus den Rechnungen nachrechnen.'],
  },
  {
    key: 'equity', title: 'Eigenkapital', match: at('passiva.A', 'passiva.SP', 'passiva.ST', 'passiva.AP', 'aktiva.G', 'aktiva.B.II.einlagen', 'aktiva.B.II.nachschuss'), aim: 'Kapital und Ergebnisverwendung entsprechen Vertrag, Register und Beschlüssen.',
    steps: ['Kapital mit Register, Satzung oder Vertrag vergleichen.', 'Verwendung des Vorjahresergebnisses mit dem Beschluss abgleichen.', 'Entnahmen, Einlagen und Ausschüttungen mit Beschluss und Zahlung belegen.', 'Bei negativem Eigenkapital: Überschuldung und Rangrücktritt klären.'],
  },
  {
    key: 'provisions', title: 'Rückstellungen', match: at('passiva.B'), aim: 'Alle erwartbaren Lasten sind erfasst, in Höhe des wahrscheinlichen Betrags.',
    steps: ['Entwicklung aufstellen: Anfang, Verbrauch, Auflösung, Zuführung, Ende.', 'Verbrauch des Vorjahres mit der Schätzung vergleichen: Wurde bisher zu hoch oder zu niedrig geschätzt?', 'Beim Anwalt und bei der Leitung nach Rechtsstreiten und Gewährleistungsfällen fragen.', 'Urlaub, Überstunden, Abschlusskosten und Aufbewahrung nachrechnen.', 'Steuerrückstellungen mit der Steuerberechnung abstimmen.'],
    risk: { title: 'Lasten fehlen, weil sie noch nicht in Rechnung gestellt sind', likelihood: 2, impact: 2, response: 'Rechnungen und Zahlungen der ersten zwei Monate des neuen Jahres durchsehen' },
  },
  {
    key: 'payables', title: 'Verbindlichkeiten aus Lieferungen und Leistungen', match: (a) => a.kind === 'supplier' || at('passiva.C.3', 'passiva.C.4', 'passiva.C.5')(a), aim: 'Alle Schulden bei Lieferanten sind enthalten.',
    steps: ['Offene Posten je Lieferant mit dem Sachkonto abstimmen.', 'Rechnungen aus den ersten Wochen des neuen Jahres durchsehen: Gehört die Leistung noch ins alte Jahr?', 'Bei den umsatzstärksten Lieferanten Kontoauszüge anfordern, auch wenn der Saldo klein ist.', 'Lieferanten mit Guthaben klären.'],
  },
  {
    key: 'otherDebts', title: 'Sonstige Verbindlichkeiten', match: at('passiva.C.6', 'passiva.C.7', 'passiva.C.8', 'passiva.C.1', 'passiva.D', 'passiva.E'), aim: 'Steuern, Sozialabgaben und übrige Schulden sind vollständig.',
    steps: ['Lohnsteuer und Sozialversicherung mit den letzten Meldungen und der Zahlung im neuen Jahr abstimmen.', 'Darlehen und Konten nahestehender Personen mit Vertrag und Zinsen prüfen.', 'Übrige Konten aufgliedern; alte Posten ausbuchen oder begründen.'],
  },
  {
    key: 'vat', title: 'Umsatzsteuer', match: (a) => a.kind === 'tax_in' || a.kind === 'tax_out', aim: 'Die gebuchte Steuer entspricht den Umsätzen und den Meldungen.',
    steps: ['Umsätze je Steuersatz mit dem Satz malnehmen und mit den Steuerkonten vergleichen.', 'Summe der Voranmeldungen mit den Konten und der Jahreserklärung abstimmen.', 'Steuerfreie Umsätze: Nachweise für Ausfuhr und innergemeinschaftliche Lieferung ansehen.', 'Vorsteuer aus einer Stichprobe von Eingangsrechnungen auf die Pflichtangaben nach § 14 Abs. 4 UStG prüfen.'],
  },
  {
    key: 'sales', title: 'Umsatzerlöse', match: at('guv.1', 'guv.2', 'guv.3'), aim: 'Alle Leistungen des Jahres sind berechnet, und nur diese.',
    steps: ['Umsatz je Monat mit dem Vorjahr und der Auslastung vergleichen; Ausreißer erklären.', 'Stichprobe aus den Rechnungen: Auftrag, Leistungsnachweis und Zahlung zusammenführen.', 'Umgekehrt aus Lieferscheinen oder Stundenzetteln ziehen: Wurde alles berechnet?', 'Letzte Rechnungen des Jahres und erste des neuen: Leistungsdatum prüfen.', 'Gutschriften und Stornos nach dem Stichtag ansehen.', 'Lücken in den Rechnungsnummern begründen lassen.'],
    risk: { title: 'Umsatz steht im falschen Jahr oder fehlt', likelihood: 2, impact: 3, response: 'Leistungsdatum der Rechnungen um den Stichtag prüfen, Nummernkreis auf Lücken auswerten' },
  },
  {
    key: 'material', title: 'Material und bezogene Leistungen', match: at('guv.5a', 'guv.5b'), aim: 'Der Einsatz passt zu Umsatz und Bestand.',
    steps: ['Rohgewinn je Monat berechnen und Sprünge erklären.', 'Stichprobe aus den Eingangsrechnungen: Bestellung, Lieferschein, Freigabe, Zahlung.', 'Fremdleister: Steuerabzug bei Bauleistungen und Steuerschuld des Empfängers prüfen.'],
  },
  {
    key: 'staff', title: 'Personalaufwand', match: at('guv.6a', 'guv.6b'), aim: 'Es werden nur Menschen bezahlt, die dort arbeiten, und zwar was vereinbart ist.',
    steps: ['Lohnjournal mit den Sachkonten abstimmen.', 'Für einige Personen Vertrag, Abrechnung und Zahlung vergleichen.', 'Aufwand je Kopf und Monat mit dem Vorjahr vergleichen.', 'Bezüge der Leitung mit Vertrag und Beschluss abgleichen.', 'Bankverbindungen des Personals mit denen der Lieferanten vergleichen.'],
  },
  {
    key: 'other', title: 'Übrige Aufwendungen und Erträge', match: at('guv.4', 'guv.7a', 'guv.7b', 'guv.8', 'guv.9', 'guv.9a', 'guv.10', 'guv.11', 'guv.12', 'guv.13', 'guv.13a', 'guv.14', 'guv.16', 'guv.16a', 'guv.16b'), aim: 'Der Aufwand ist betrieblich, und einmalige Posten sind erkannt.',
    steps: ['Konten mit großer Veränderung zum Vorjahr erklären lassen.', 'Beratungs-, Reise- und Bewirtungskosten auf betrieblichen Anlass durchsehen.', 'Zinsen gegen die Darlehen rechnen.', 'Steueraufwand aus dem Ergebnis überleiten.'],
  },
  {
    key: 'related', title: 'Geschäfte mit Nahestehenden', aim: 'Geschäfte mit nahestehenden Personen und Firmen sind bekannt und zu üblichen Preisen vereinbart.',
    steps: ['Liste anfordern: wer beteiligt ist oder leitet, die Angehörigen und ihre anderen Firmen.', 'Miete, Darlehen, Gehalt und Lieferungen an diese Personen mit Vertrag und Marktpreis vergleichen.'],
  },
  {
    key: 'later', title: 'Nach dem Stichtag', aim: 'Was im neuen Jahr bekannt wurde und das alte betrifft, ist berücksichtigt.',
    steps: ['Buchungen, Beschlüsse und Post seit dem Stichtag durchsehen.', 'Die Leitung nach besonderen Vorgängen fragen und die Antwort festhalten.'],
  },
  {
    key: 'concern', title: 'Fortbestand', aim: 'Die Zahlungen der nächsten zwölf Monate sind gesichert.',
    steps: ['Planung für zwölf Monate ansehen: Annahmen plausibel, Kreditlinien zugesagt?', 'Zahlungsrückstände bei Finanzamt, Krankenkassen und Vermieter erfragen.', 'Bei Verlust oder negativem Eigenkapital: Maßnahmen und Nachweise der Finanzierung dokumentieren.'],
    risk: { title: 'Zahlungsfähigkeit ist nicht gesichert', likelihood: 1, impact: 3, response: 'Liquiditätsplanung für zwölf Monate anfordern und die Annahmen prüfen' },
  },
]
export const positionOf = (key: string): Position | undefined => [...positions, ...specialPositions].find((p) => p.key === key)
/** Tax accounts also sit among the other assets and debts, but are looked at on their own. */
export const positionFor = (a: Account): Position | undefined => positionOf(a.kind === 'tax_in' || a.kind === 'tax_out' || /^(Umsatzsteuer|Vorsteuer)/.test(a.name) ? 'vat' : (positions.find((p) => p.match?.(a))?.key ?? ''))

export const checklist = [
  { key: 'independent', text: 'Unabhängigkeit vom Unternehmen geprüft, niemand im Team ist beteiligt oder verwandt (§ 319 HGB)' },
  { key: 'agree', text: 'Bilanz und GuV stimmen mit der Summen- und Saldenliste überein' },
  { key: 'notes', text: 'Anhang oder Angaben unter der Bilanz vollständig für Größe und Rechtsform' },
  { key: 'findings', text: 'Alle Auffälligkeiten der Datenanalyse haben einen Vermerk' },
  { key: 'errors', text: 'Nicht gebuchte Korrekturen sind mit der Leitung besprochen' },
  { key: 'statement', text: 'Vollständigkeitserklärung liegt unterschrieben vor' },
  { key: 'review', text: 'Eine zweite Person hat die Arbeitspapiere durchgesehen' },
  { key: 'talk', text: 'Schlussgespräch geführt, Ergebnis festgehalten' },
] as const
type CheckKey = (typeof checklist)[number]['key']
/** What has to be ticked: an audit without the accounts asks nothing about them, a simplified one only for the papers. */
export function checklistOf(purpose: Purpose, cooperative: (CooperativeScope & { withAccounts: boolean }) | null): { key: CheckKey; text: string }[] {
  const without: CheckKey[] = [...(isAudit(purpose) ? [] : ['independent' as const]), ...(cooperative && !cooperative.withAccounts ? ['agree', 'notes', 'findings', 'errors'] as const : []), ...(cooperative?.simple ? ['statement', 'talk'] as const : [])]
  return checklist.filter((c) => !without.includes(c.key)).map((c) => (cooperative && c.key === 'independent' ? { ...c, text: 'Ausschlussgründe bei allen geprüft, die das Ergebnis beeinflussen können (§ 55 Abs. 2 GenG)' } : c))
}
export const purposes = { plausibility: 'Abschluss mit Plausibilitätsbeurteilung', voluntary: 'Freiwillige Prüfung', internal: 'Interne Qualitätssicherung', statutory: 'Gesetzliche Prüfung' } as const
export type Purpose = keyof typeof purposes
/** Only a real audit ends with an opinion and needs an independent auditor. */
export const isAudit = (purpose: Purpose): boolean => purpose === 'statutory' || purpose === 'voluntary'
