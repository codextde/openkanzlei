import { addDays, today } from '../../../core/dates.ts'
import { splitBook } from '../../../core/legal/library/book.ts'
import { normPath } from '../../../core/legal/library/law.ts'
import { readFacts, splitPaper } from '../../../core/legal/library/paper.ts'
import examples from '../../../data/recht/beispiele.json'
import type { Db } from '../../db.ts'
import { demoClient } from '../../demo.ts'
import { addComment } from './comments.ts'
import { addLaw } from './library.ts'
import { saveVersion } from './libraryVersions.ts'

/** A short ordinance in two versions, a letter of the ministry, notices of newer ones, and what the firm wrote about them. */
export function demoLibrary(db: Db, userId: number | null): void {
  const now = new Date().toISOString()
  const { svev, letter, notices } = examples
  const { before } = svev
  const law = addLaw(db, 'svev', svev.title, userId)
  const add = (lawId: number, v: Pick<Parameters<typeof saveVersion>[2], 'norms' | 'validFrom' | 'validTo' | 'state' | 'source'>) => saveVersion(db, lawId, { ...v, known: true, userId })
  add(law, { norms: svev.norms.map((n) => (n.key === before.path ? { ...n, text: before.replace.reduce((t, [a, b]) => t.replace(a!, b!), n.text) } : n)), validFrom: before.validFrom, validTo: before.validTo, state: before.state, source: 'file' })
  add(law, { norms: svev.norms, validFrom: '2026-01-01', validTo: null, state: svev.state, source: 'site' })
  db.update('laws', law, { abbr: svev.abbr, issued: svev.issued, state: svev.state, loadedAt: now, checkedAt: now })

  const { stand: _, date, ...facts } = readFacts(letter.text)
  const paper = db.insert('laws', { ...facts, slug: 'bmf-e-rechnung-2024', kind: 'letter', abbr: 'BMF v. 15.10.2024', issued: date, url: letter.url, loadedAt: now, checkedAt: now, addedAt: now, addedBy: userId })
  add(paper, { norms: splitPaper(letter.text, 'letter'), validFrom: date, validTo: null, state: '', source: 'link' })
  for (const n of notices) db.insert('laws', { slug: `bmf-${normPath(n.name)}`.slice(0, 80), kind: 'letter', abbr: `BMF v. ${n.date.split('-').reverse().join('.')}`, title: n.title, issuer: 'BMF', issued: n.date, url: n.url, addedAt: now })

  const note = (client: Parameters<typeof demoClient>[1], day: number, subject: string, text: string) => db.insert('clientNotes', { clientId: demoClient(db, client).id, date: addDays(today(), day), kind: 'call', subject, text, createdAt: now, createdBy: userId })
  note('brandt', -9, 'E-Rechnungen empfangen', 'Frage, ob ein eigenes Postfach nötig ist. Nach BMF v. 15.10.2024, Rz. 40 reicht ein gewöhnliches E-Mail-Postfach. Die Ausgangsrechnungen stellt die Tischlerei bis zum Ende der Übergangsfrist um (Rz. 63).')
  note('linde', -16, 'Mahlzeiten der Aushilfen', 'Die Mitarbeiter essen mittags im Café. Ansatz mit dem Sachbezugswert nach § 2 Abs. 1 SvEV, die Werte ändern sich zum Jahreswechsel.')
  if (userId) for (const [lawId, path] of [[law, '2'], [paper, '']] as const) db.insert('lawWatches', { userId, lawId, path, createdAt: new Date().toISOString() })
}

/** Written for the demo, so that nobody's licence is touched. */
const booklet = `§ 14 Rechnung
1 Eine Rechnung nennt Namen und Anschrift beider Seiten, Steuernummer oder Umsatzsteuer-Identifikationsnummer des Ausstellers, Datum, fortlaufende Nummer, Menge und Art der Leistung, ihren Zeitpunkt, das Entgelt nach Steuersätzen und den Steuerbetrag (§ 14 Abs. 4 UStG).
2 Bis 250 € einschließlich Steuer genügt eine Kleinbetragsrechnung. Name und Anschrift des Kunden, Nummer und Leistungszeitpunkt dürfen fehlen, Entgelt und Steuer stehen in einer Summe mit dem Steuersatz (§ 33 UStDV).
3 Für Leistungen zwischen Unternehmern im Inland ist die E-Rechnung vorgeschrieben. Empfangen muss sie jeder Unternehmer seit dem 1. Januar 2025. Für das Ausstellen gibt es Übergangsfristen in § 27 Abs. 38 UStG.
4 Wer eine E-Rechnung empfängt, bewahrt die Datei auf und nicht nur den Ausdruck. Zum Lesen reicht eine Anzeige, geprüft wird der strukturierte Teil.
5 Fehlt eine Angabe, darf nur der Aussteller sie ergänzen. Die Berichtigung nennt die ursprüngliche Rechnung eindeutig (§ 31 Abs. 5 UStDV).
§ 14c Unrichtiger oder unberechtigter Steuerausweis
1 Wer in einer Rechnung einen höheren Steuerbetrag ausweist, als er schuldet, schuldet auch den Mehrbetrag (§ 14c Abs. 1 UStG). Der Kunde zieht trotzdem nur die gesetzlich geschuldete Steuer als Vorsteuer ab.
2 Der Aussteller kann den Betrag berichtigen. Hat der Kunde schon bezahlt, gehört dazu, dass er das zu viel Gezahlte zurückbekommt.
3 Ein Beleg ohne Leistung oder von jemandem, der kein Unternehmer ist, führt zur Steuer nach § 14c Abs. 2 UStG.`
/** Two notes of the firm, one of them with an earlier version, and a small work it may let the assistant read. */
export function demoOwnLibrary(db: Db, userId: number | null): void {
  const at = (day: number) => `${addDays(today(), day)}T09:30:00.000Z`
  const meals = addComment(db, { place: '§ 2 Abs. 1 SvEV', title: 'Mahlzeiten der Aushilfen im Café', text: 'Wir setzen für jede Mahlzeit den Sachbezugswert an, auch wenn die Karte teurer ist.', siteId: null }, userId, at(-240))
  db.insert('lawCommentVersions', { commentId: meals, title: 'Mahlzeiten der Aushilfen im Café', text: 'Wir setzen für jede Mahlzeit, die der Betrieb selbst zubereitet, den Sachbezugswert an, auch wenn die Karte teurer ist.\nFür jeden Mitarbeiter verlangen wir eine Liste mit den Tagen. Ohne Liste schätzen wir nicht, sondern setzen jeden Arbeitstag an.', at: at(-31), userId })
  addComment(db, { place: 'BMF v. 15.10.2024, Rz. 40', title: 'Postfach für E-Rechnungen', text: 'Ein gewöhnliches Postfach reicht. Wir raten trotzdem zu einer eigenen Adresse nur für Rechnungen, damit der Import in die Belege ohne Sortieren läuft.', siteId: null }, userId, at(-60))
  const { by, parts } = splitBook([{ page: '', text: booklet }], 'margin')
  const book = db.insert('books', { title: 'Rechnungen in der Praxis (Beispiel)', short: 'Praxisheft Rechnungen', authors: '', publisher: 'Eigener Text für die Demo', edition: 'Stand 2026', unit: by, mayAsk: 1, note: 'Selbst geschrieben, darf jeder lesen.', fileName: 'praxisheft.txt', ready: 1, loadedAt: at(-12), loadedBy: userId })
  for (const [position, p] of parts.entries()) db.insert('bookParts', { bookId: book, position, ...p })
}
