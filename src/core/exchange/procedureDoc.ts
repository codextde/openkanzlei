import { formatDate } from '../dates.ts'

/** Procedure documentation (GoBD, paragraphs 151 to 155): own text blocks, filled from the settings of the client and a few answers. */

export interface Facts {
  company: { name: string; legalForm: string; address: string; taxNumber: string | null; vatId: string | null; industry: string | null; contact: string | null }
  firm: { name: string; address: string }
  books: { chart: string; accountLength: number; profit: string; vat: string; vatPeriod: string; years: string[]; costCenters: number }
  /** Ways entries of the last twelve months came in, most frequent first. */
  origins: string[]
  /** Days between the end of a month and its locking, middle value; null without a locked month. */
  lockDays: number | null
  documents: { ways: string[]; mailbox: string | null; approvals: boolean }
  invoices: { number: string | null; format: string } | null
  cash: { account: string; name: string }[]
  bank: { name: string; iban: string | null }[]
  payroll: number
  assets: boolean
  people: { name: string; side: 'firm' | 'client'; rights: string }[]
  security: { twoFactor: string; backup: string | null }
  program: string
}

interface Question {
  key: string
  group: string
  label: string
  type: 'text' | 'long' | 'choice'
  options?: Record<string, string>
  hint?: string
  /** Without it a final version is not possible. */
  needed?: boolean
  when?: (f: Facts, a: Answers) => boolean
}
export type Answers = Record<string, string>

export const questions: Question[] = [
  { key: 'responsible', group: 'Zuständigkeit', label: 'Verantwortlich im Unternehmen', type: 'text', needed: true, hint: 'Name und Funktion' },
  { key: 'deputy', group: 'Zuständigkeit', label: 'Vertretung', type: 'text' },
  { key: 'purpose', group: 'Zuständigkeit', label: 'Was macht das Unternehmen?', type: 'long', needed: true, hint: 'Zwei, drei Sätze: Leistungen, Standorte, Zahl der Beschäftigten' },
  { key: 'paper', group: 'Belege', label: 'Papierbelege', type: 'choice', needed: true, options: { none: 'Es gibt keine', keep: 'Werden erfasst, das Papier bleibt im Ordner', destroy: 'Werden erfasst, das Papier wird danach vernichtet' } },
  { key: 'scanner', group: 'Belege', label: 'Wer erfasst Papier, wann und womit?', type: 'long', needed: true, hint: 'Zum Beispiel: Büro, wöchentlich, Handy-Kamera über das Portal', when: (_, a) => a.paper === 'keep' || a.paper === 'destroy' },
  { key: 'scanCheck', group: 'Belege', label: 'Wie wird das Bild geprüft?', type: 'long', needed: true, hint: 'Lesbar, vollständig, Rückseiten, Farbe wo sie etwas bedeutet', when: (_, a) => a.paper === 'destroy' },
  { key: 'handover', group: 'Belege', label: 'Wie oft gehen Belege an die Kanzlei?', type: 'choice', needed: true, options: { daily: 'Laufend', weekly: 'Wöchentlich', monthly: 'Monatlich' } },
  { key: 'invoiceTool', group: 'Ausgangsrechnungen', label: 'Mit welchem Programm schreiben Sie Rechnungen?', type: 'text', needed: true, when: (f) => !f.invoices },
  { key: 'invoiceNumbers', group: 'Ausgangsrechnungen', label: 'Wie entstehen die Rechnungsnummern?', type: 'text', needed: true, when: (f) => !f.invoices },
  { key: 'orders', group: 'Ausgangsrechnungen', label: 'Weitere Programme vor der Buchführung', type: 'long', hint: 'Warenwirtschaft, Shop, Zeiterfassung und was sie an Zahlen liefern' },
  { key: 'cashKind', group: 'Kasse', label: 'Art der Kasse', type: 'choice', needed: true, options: { register: 'Elektronische Kasse mit technischer Sicherheitseinrichtung', open: 'Offene Ladenkasse', petty: 'Nur Auslagen, keine Bareinnahmen' }, when: (f) => f.cash.length > 0 },
  { key: 'cashName', group: 'Kasse', label: 'Kassensystem und Seriennummer', type: 'text', needed: true, when: (f, a) => f.cash.length > 0 && a.cashKind === 'register' },
  { key: 'cashCount', group: 'Kasse', label: 'Wer zählt die Kasse, und wann?', type: 'text', needed: true, when: (f) => f.cash.length > 0 },
  { key: 'timeRecords', group: 'Lohn', label: 'Wie werden Arbeitszeiten aufgezeichnet?', type: 'text', when: (f) => f.payroll > 0 },
  { key: 'controls', group: 'Kontrollen', label: 'Weitere Kontrollen im Betrieb', type: 'long', hint: 'Zum Beispiel: Rechnungen über 1.000 € zeichnet die Geschäftsführung ab' },
  { key: 'operator', group: 'Technik', label: 'Wer betreibt den Server von OpenKanzlei?', type: 'text', needed: true, hint: 'Firma, Standort, Ansprechpartner' },
  { key: 'restore', group: 'Technik', label: 'Wann wurde das Zurückspielen einer Sicherung zuletzt geprobt?', type: 'text' },
  { key: 'other', group: 'Technik', label: 'Ergänzungen', type: 'long' },
]
export const asked = (f: Facts, a: Answers): Question[] => questions.filter((q) => !q.when || q.when(f, a))
export const missing = (f: Facts, a: Answers): string[] => asked(f, a).filter((q) => q.needed && !a[q.key]?.trim()).map((q) => q.label)

export interface Section {
  title: string
  text: string[]
  list?: string[]
  table?: { head: string[]; rows: string[][] }
}

const join = (list: string[]) => (list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} und ${list.at(-1)}`)
const gap = '[fehlt noch]'

export function buildDocument(f: Facts, a: Answers): Section[] {
  const say = (key: string) => a[key]?.trim() || gap
  const maybe = (key: string, before = '') => (a[key]?.trim() ? [`${before}${a[key]!.trim()}`] : [])
  const paper = { none: 'Papierbelege gibt es nicht. Alle Belege gehen elektronisch ein und bleiben in dem Format, in dem sie angekommen sind.', keep: 'Papierbelege werden elektronisch erfasst. Das Papier bleibt zusätzlich geordnet abgelegt.', destroy: 'Papierbelege werden elektronisch erfasst und nach der Prüfung des Bildes vernichtet (ersetzendes Scannen). Belege, die im Original gebraucht werden, bleiben auf Papier: Urkunden, notarielle Verträge, Wertpapiere und Zollbelege, deren Original das Gesetz verlangt.' }[a.paper ?? ''] ?? gap
  const list: Section[] = [
    { title: 'Worum es geht', text: [
      `Diese Verfahrensdokumentation beschreibt, wie ${f.company.name} Geschäftsvorfälle erfasst, verbucht und aufbewahrt. Sie folgt den Grundsätzen zur ordnungsmäßigen Führung und Aufbewahrung von Büchern, Aufzeichnungen und Unterlagen in elektronischer Form (GoBD, BMF-Schreiben vom 28.11.2019, zuletzt geändert am 14.07.2025).`,
      'Sie gilt zusammen mit der Beschreibung des Programms und wird bei jeder Änderung des Ablaufs neu gefasst. Frühere Fassungen bleiben erhalten.',
    ] },
    { title: 'Das Unternehmen', text: [say('purpose')], table: { head: ['Angabe', 'Inhalt'], rows: [['Firma', f.company.name], ['Rechtsform', f.company.legalForm], ['Anschrift', f.company.address], ...(f.company.industry ? [['Branche', f.company.industry]] : []), ['Steuernummer', f.company.taxNumber ?? '–'], ['USt-IdNr.', f.company.vatId ?? '–'], ['Verantwortlich', say('responsible')], ['Vertretung', a.deputy?.trim() || '–'], ['Steuerberatung', `${f.firm.name}, ${f.firm.address}`]] } },
    { title: 'Wer arbeitet mit den Daten', text: [`Jede Person hat einen eigenen Zugang mit eigenem Passwort. ${f.security.twoFactor} Rechte werden je Mandant und Aufgabenbereich vergeben: lesen, bearbeiten, festschreiben. Jede Änderung von Rechten steht im Protokoll.`], table: { head: ['Person', 'Seite', 'Rechte'], rows: f.people.map((p) => [p.name, p.side === 'firm' ? 'Kanzlei' : 'Unternehmen', p.rights]) } },
    { title: 'Belegeingang', text: [
      f.documents.ways.length ? `Belege kommen auf diesen Wegen in das Programm: ${join(f.documents.ways)}.` : 'Belege werden in das Programm hochgeladen oder über das Portal fotografiert.',
      ...(f.documents.mailbox ? [`Das Postfach ${f.documents.mailbox} wird automatisch abgerufen.`] : []), paper, ...maybe('scanner', 'Erfassung: '), ...(a.paper === 'destroy' ? maybe('scanCheck', 'Prüfung vor dem Vernichten: ') : []),
      `An die Kanzlei gehen Belege ${{ daily: 'laufend', weekly: 'jede Woche', monthly: 'jeden Monat' }[a.handover ?? ''] ?? gap}.`,
      'Beim Ablegen bildet das Programm eine Prüfsumme (SHA-256) der Datei. Die Datei liegt unter dieser Prüfsumme, eine nachträgliche Änderung fiele beim nächsten Öffnen auf. Elektronische Rechnungen bleiben in ihrem strukturierten Originalformat erhalten, die lesbare Ansicht wird daraus erzeugt.',
      ...(f.documents.approvals ? ['Eingangsrechnungen durchlaufen eine Freigabe. Wer wann freigegeben oder abgelehnt hat, steht am Beleg.'] : []),
    ] },
    { title: 'Buchen', text: [
      `Gebucht wird nach ${f.books.chart} mit ${f.books.accountLength}-stelligen Sachkonten. Gewinnermittlung: ${f.books.profit}. Umsatzsteuer: ${f.books.vat}, Voranmeldung ${f.books.vatPeriod}.${f.books.costCenters ? ` Es gibt ${f.books.costCenters} Kostenstellen.` : ''}`,
      ...(f.origins.length ? [`Buchungen entstehen aus: ${join(f.origins)}. Bei jeder Buchung sind Herkunft, Person und Zeitpunkt gespeichert, bei automatischen Buchungen der auslösende Vorgang.`] : []),
      'Jede Buchung nennt Datum, Betrag, Konto, Gegenkonto, Belegnummer und Text und lässt sich mit dem Beleg verbinden. Das Programm nimmt nur Buchungen an, bei denen Soll und Haben gleich sind und beide Konten existieren.',
    ] },
    { title: 'Festschreiben', text: [
      `Buchungen liegen in Stapeln. Vor dem Festschreiben sind Änderungen möglich und werden protokolliert. Beim Festschreiben erhält jede Buchung eine lückenlose Journalnummer und eine Prüfsumme, in die die Prüfsumme der Buchung davor eingeht. Danach lässt das Programm weder Ändern noch Löschen zu, Korrekturen sind Stornobuchungen mit Verweis auf das Original.`,
      f.lockDays === null ? 'Bisher ist noch kein Monat festgeschrieben.' : `Festgeschrieben wird je Monat, üblicherweise ${f.lockDays <= 1 ? 'am Monatsende' : `${f.lockDays} Tage nach Monatsende`}. Die GoBD verlangen das spätestens bis zum Ende des Folgemonats, bei verlängerter Voranmeldung einen Monat später.`,
    ] },
    { title: 'Ausgangsrechnungen', text: f.invoices
      ? [`Rechnungen entstehen in OpenKanzlei${f.invoices.number ? ` mit fortlaufenden Nummern nach dem Muster ${f.invoices.number}` : ' mit fortlaufenden Nummern'}, Format ${f.invoices.format}. Mit dem Abschließen ist eine Rechnung unveränderbar, ihre Nummer wird nicht noch einmal vergeben. Fehler werden mit einer Stornorechnung berichtigt. Die Buchung entsteht beim Abschließen.`, ...maybe('orders', 'Vorgelagert: ')]
      : [`Rechnungen entstehen mit: ${say('invoiceTool')}. Rechnungsnummern: ${say('invoiceNumbers')}. Ein Doppel jeder Rechnung geht in die Belegablage.`, ...maybe('orders', 'Vorgelagert: ')] },
    { title: 'Bank', text: [f.bank.length ? 'Kontoumsätze werden elektronisch übernommen und einzeln gebucht. Nach jeder Übernahme vergleicht das Programm den Endsaldo des Auszugs mit dem Sachkonto.' : 'Kontoumsätze werden nach dem Kontoauszug gebucht. Der Auszug liegt in der Belegablage.'], ...(f.bank.length ? { table: { head: ['Konto', 'IBAN'], rows: f.bank.map((b) => [b.name, b.iban ?? '–']) } } : {}) },
  ]
  if (f.cash.length) list.push({ title: 'Kasse', text: [
    `Bargeld wird auf ${join(f.cash.map((c) => `${c.account} ${c.name}`))} geführt. ${{ register: `Es gibt eine elektronische Kasse: ${say('cashName')}. Ihre Einzeldaten und der Export der technischen Sicherheitseinrichtung werden aufbewahrt.`, open: 'Es gibt eine offene Ladenkasse. Die Tageseinnahme ergibt sich aus dem gezählten Bestand (Kassenbericht).', petty: 'Aus der Kasse werden nur Auslagen bezahlt, Bareinnahmen gibt es nicht.' }[a.cashKind ?? ''] ?? gap}`,
    `Kasseneinnahmen und -ausgaben werden täglich festgehalten (§ 146 Abs. 1 AO). Kassensturz: ${say('cashCount')}.`,
  ] })
  if (f.payroll) list.push({ title: 'Lohn', text: [`Abgerechnet werden derzeit ${f.payroll} Beschäftigte. Abgeschlossene Abrechnungen sind festgeschrieben, Änderungen laufen über Rückrechnungen. Die Lohnbuchungen gehen als eigener Stapel in die Buchführung.`, ...maybe('timeRecords', 'Arbeitszeiten: ')] })
  if (f.assets) list.push({ title: 'Anlagen', text: ['Wirtschaftsgüter stehen im Anlagenverzeichnis mit Anschaffungstag, Kosten, Nutzungsdauer und Abschreibung. Das Programm bucht die Abschreibungen daraus und stimmt das Verzeichnis mit den Sachkonten ab.'] })
  list.push(
    { title: 'Kontrollen', text: ['Diese Kontrollen laufen im Programm oder gehören zum Monatsabschluss:'], list: ['Soll und Haben jeder Buchung sind gleich, Steuer und Bemessungsgrundlage passen zusammen.', 'Doppelte Rechnungen (gleiche Nummer, gleicher Betrag, gleicher Partner) werden vor dem Buchen gemeldet.', 'Banksalden und Sachkonten werden verglichen, offene Posten mit den Sammelkonten.', 'Umsatzsteuerkonten werden vor jeder Voranmeldung mit den Umsätzen verprobt.', 'Datenanalysen suchen nach Lücken in Rechnungsnummern, auffälligen Beträgen und ungewöhnlichen Buchungen.', 'Die Kette der Prüfsummen im Journal wird vor jeder Datenüberlassung geprüft.', ...maybe('controls')] },
    { title: 'Aufbewahren und löschen', text: ['Fristen nach § 147 Abs. 3 AO und § 257 Abs. 4 HGB, gerechnet ab dem Ende des Kalenderjahres. Solange Steuern noch festgesetzt werden können, laufen sie nicht ab. Gelöscht wird erst danach und nur von berechtigten Personen, mit Eintrag im Protokoll.'], table: { head: ['Unterlagen', 'Frist'], rows: [['Bücher, Journale, Inventare, Abschlüsse, Lageberichte, diese Dokumentation', '10 Jahre'], ['Buchungsbelege: Rechnungen, Kontoauszüge, Lohnbelege, Kassenbelege', '8 Jahre'], ['Geschäftsbriefe und andere steuerlich wichtige Unterlagen', '6 Jahre']] } },
    { title: 'Das Programm', text: [
      `Eingesetzt wird ${f.program}, eine quelloffene Anwendung für Steuerkanzleien. Quelltext, Änderungen je Version und technische Beschreibung sind öffentlich und lassen sich zu jedem Stand nachlesen. Betreiber: ${say('operator')}.`,
      'Die Daten liegen in einer SQLite-Datenbank, Belege als Dateien daneben. Regeln in der Datenbank selbst verhindern, dass festgeschriebene Buchungen und Protokolleinträge geändert werden. Bei einer neuen Version passt das Programm die Datenbank schrittweise an und vermerkt jeden Schritt.',
      'Das Änderungsprotokoll hält fest, wer wann was angelegt, geändert, gelöscht, festgeschrieben oder ausgegeben hat.',
    ] },
    { title: 'Sicherung und Betrieb', text: [f.security.backup ?? 'Eine automatische Sicherung ist im Programm nicht eingerichtet. Die Sicherung übernimmt der Betreiber.', ...maybe('restore', 'Zurückspielen zuletzt geprobt: '), 'Beim Zurückspielen prüft das Programm die Datenbank und die Prüfsummen der Belege.', ...maybe('other')] },
    { title: 'Zugriff der Finanzverwaltung', text: ['Für eine Außenprüfung (§ 147 Abs. 6 AO) sind drei Wege vorgesehen:'], list: ['Unmittelbarer Zugriff (Z1): ein befristeter Zugang, der nur liest und nur den Prüfungszeitraum zeigt.', 'Mittelbarer Zugriff (Z2): Auswertungen nach Vorgabe der Prüfung durch die Kanzlei.', 'Datenüberlassung (Z3): Tabellen mit Beschreibung nach dem Beschreibungsstandard der Finanzverwaltung, auf Wunsch mit den Belegen.'] },
  )
  return list
}

/** What a reader of the last version has to know: one line per section that differs. */
export function changesBetween(before: Section[], now: Section[]): string[] {
  const flat = (s: Section) => JSON.stringify([s.text, s.list ?? [], s.table?.rows ?? []])
  const old = new Map(before.map((s) => [s.title, s]))
  const list: string[] = []
  for (const s of now) {
    const was = old.get(s.title)
    if (!was) list.push(`${s.title}: neu`)
    else if (flat(was) !== flat(s)) list.push(`${s.title}: ${describe(was, s)}`)
  }
  for (const s of before) if (!now.some((n) => n.title === s.title)) list.push(`${s.title}: entfällt`)
  return list
}
function describe(was: Section, s: Section): string {
  const rows = (x: Section) => new Set((x.table?.rows ?? []).map((r) => r.join(' · ')))
  const [a, b] = [rows(was), rows(s)]
  const added = [...b].filter((r) => !a.has(r))
  const gone = [...a].filter((r) => !b.has(r))
  if (JSON.stringify(was.text) === JSON.stringify(s.text) && (added.length || gone.length)) return [...added.slice(0, 3).map((r) => `jetzt „${r}“`), ...gone.slice(0, 3).map((r) => `bisher „${r}“`)].join(', ')
  return 'Text geändert'
}
export const versionLine = (version: number, validFrom: string | null): string => `Fassung ${version}${validFrom ? `, gültig ab ${formatDate(validFrom)}` : ', Entwurf'}`
