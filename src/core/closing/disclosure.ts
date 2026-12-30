import { type Entity, entityOf, hasSizes } from './entity.ts'
import { type SizeClass, sizeClasses } from './size.ts'
import type { LegalForm } from '../../server/module.ts'

/** Legal forms that have to disclose their accounts (§§ 264a, 325, 339 HGB). */
export const mustDisclose = (legalForm: LegalForm): boolean => hasSizes(entityOf({ legalForm }))

/** Why this client keeps its accounts to itself. */
export function undisclosed(e: Entity): string {
  const big = 'Sehr große Unternehmen müssen nach dem Publizitätsgesetz trotzdem offenlegen (§§ 1, 3, 9 PublG).'
  if (e.law === 'merchant') return `Eine natürliche Person haftet unbeschränkt. Deshalb schreibt das Handelsgesetzbuch keine Offenlegung vor (§§ 264a, 325 HGB). ${big}`
  if (e.form === 'verein' || e.form === 'stiftung') return `Das Handelsgesetzbuch schreibt ${e.name.dat} keine Offenlegung vor. ${e.form === 'stiftung' ? 'Was die Stiftungsaufsicht bekommt, regelt das Landesrecht.' : 'Der Vorstand legt der Mitgliederversammlung Rechnung (§ 27 Abs. 3, § 666 BGB).'} Mit einem sehr großen Gewerbebetrieb gilt das Publizitätsgesetz (§§ 1, 3, 9 PublG).`
  if (e.form === 'bga') return 'Der Betrieb gehört rechtlich zu seinem Träger. Das Handelsgesetzbuch schreibt keine Offenlegung vor; ob der Abschluss bekannt zu machen ist, regelt das Landesrecht.'
  if (e.form === 'kommune') return 'Für den Jahresabschluss der Körperschaft gilt das Haushaltsrecht des Landes, auch für die Bekanntmachung.'
  return 'Für diese Rechtsform schreibt das Handelsgesetzbuch keine Offenlegung vor.'
}

export type PublicationWay = 'publish' | 'deposit'
export type PublicationPart = 'bilanz' | 'guv' | 'anlage' | 'unterBilanz' | 'anhang' | 'lage' | 'aufsichtsrat' | 'pruefung' | 'verwendung'
export interface PublicationDocument {
  key: PublicationPart
  title: string
  law: string
  note: string
}

/** What a client of this size has to hand in, already with every relief (§§ 326, 327 HGB); a cooperative follows § 339 HGB. */
export function publicationDocuments(size: SizeClass, e: Entity, o: { board: boolean }): PublicationDocument[] {
  const at = sizeClasses.indexOf(size)
  const cooperative = e.law === 'cooperative'
  const base = cooperative ? '§ 339 Abs. 1 Satz 1 HGB' : '§ 325 Abs. 1 Satz 1 HGB'
  const list: (PublicationDocument | false)[] = [
    {
      key: 'bilanz', title: 'Bilanz', law: [cooperative ? '§ 266 Abs. 1 Satz 4, § 337 Abs. 4 HGB' : '§ 266 Abs. 1 Satz 4 HGB', '§ 266 Abs. 1 Satz 3 HGB', '§ 327 Nr. 1 HGB', '§ 266 HGB'][at]!,
      note: ['Nur die Posten mit Buchstaben.', 'Posten mit Buchstaben und römischen Zahlen.', 'Wie in der kleinen Klasse, dazu die Posten nach § 327 Nr. 1 HGB.', 'Alle Posten.'][at]!,
    },
    at === 0 && { key: 'unterBilanz', title: 'Angaben unter der Bilanz', law: cooperative ? '§ 338 Abs. 4 HGB' : '§ 264 Abs. 1 Satz 5 HGB', note: 'Statt eines Anhangs. Ohne diese Angaben ist ein Anhang nötig.' },
    at === 1 && { key: 'anhang', title: 'Anhang ohne Angaben zur GuV', law: '§ 326 Abs. 1 Satz 2 HGB', note: 'Die Gewinn- und Verlustrechnung und alles, was sie betrifft, bleibt im Haus.' },
    at >= 2 && { key: 'guv', title: 'Gewinn- und Verlustrechnung', law: at === 2 ? `${base.replace(' HGB', '')}, § 276 HGB` : base, note: at === 2 ? 'Auf Wunsch mit Rohergebnis.' : 'Vollständig.' },
    at >= 2 && { key: 'anhang', title: 'Anhang', law: at === 2 ? '§ 327 Nr. 2 HGB' : base, note: at === 2 ? 'Ohne die Angaben nach § 285 Nr. 2, 8 Buchst. a und 12 HGB.' : 'Vollständig.' },
    at >= 2 && { key: 'lage', title: 'Lagebericht', law: base, note: '' },
    at >= 2 && o.board && { key: 'aufsichtsrat', title: 'Bericht des Aufsichtsrats', law: base, note: 'Bitte als PDF beilegen.' },
    cooperative
      ? at === 3 && { key: 'pruefung', title: 'Bestätigungsvermerk', law: '§ 339 Abs. 1 Satz 2 HGB, § 58 Abs. 2 GenG', note: 'Vom Prüfungsverband. Bitte als PDF beilegen.' }
      : at >= 2 && { key: 'pruefung', title: 'Bestätigungsvermerk', law: '§ 325 Abs. 1 Satz 1, § 316 HGB', note: 'Vom Abschlussprüfer. Bitte als PDF beilegen.' },
    // The notes of a small company hold no proposal, so there is nothing to follow up (§§ 288, 326 Abs. 1 HGB).
    at >= 2 && e.law === 'corporation' && { key: 'verwendung', title: 'Beschluss über die Ergebnisverwendung', law: '§ 325 Abs. 1b HGB', note: 'Wenn der Anhang nur den Vorschlag enthält.' },
  ]
  return list.filter((d): d is PublicationDocument => Boolean(d))
}

/** The same under the Publizitätsgesetz: no relief for the size, but one for merchants who keep their income to themselves (§ 9 PublG). */
export function publicityDocuments(e: Entity, o: { listed: boolean; shortIncome: boolean; oneEquity: boolean; board: boolean }): PublicationDocument[] {
  const merchant = e.law === 'merchant'
  const wide = !merchant || o.listed
  /** Only partnerships may do so. */
  const one = merchant && o.oneEquity && e.form !== 'einzelunternehmen'
  const list: (PublicationDocument | false)[] = [
    { key: 'bilanz', title: 'Bilanz', law: `§ 9 Abs. 1${one ? ', 3' : ''} PublG, § 266 HGB`, note: `Alle Posten.${one ? ' Das Eigenkapital steht in einem Posten.' : ''}` },
    merchant && o.shortIncome
      ? { key: 'anlage', title: 'Anlage zur Bilanz', law: '§ 5 Abs. 5 Satz 3, § 9 Abs. 2 PublG', note: 'Statt der Gewinn- und Verlustrechnung und des Beschlusses über das Ergebnis.' }
      : { key: 'guv', title: 'Gewinn- und Verlustrechnung', law: '§ 9 Abs. 1 PublG', note: 'Vollständig.' },
    wide && { key: 'anhang', title: 'Anhang', law: merchant ? '§ 5 Abs. 2a, § 9 Abs. 1 PublG' : '§ 5 Abs. 2, § 9 Abs. 1 PublG', note: 'Vollständig.' },
    wide && { key: 'lage', title: 'Lagebericht', law: merchant ? '§ 5 Abs. 2a, § 9 Abs. 1 PublG' : '§ 5 Abs. 2, § 9 Abs. 1 PublG', note: '' },
    o.board && { key: 'aufsichtsrat', title: 'Bericht des Aufsichtsrats', law: '§ 7, § 9 Abs. 1 PublG', note: 'Bitte als PDF beilegen.' },
    { key: 'pruefung', title: 'Bestätigungsvermerk', law: '§ 6, § 9 Abs. 1 PublG', note: 'Vom Abschlussprüfer. Bitte als PDF beilegen.' },
  ]
  return list.filter((d): d is PublicationDocument => Boolean(d))
}

type Row = { id: string; label: string; amount: number; previous: number; children: Row[]; accounts: unknown[] }
/** Equity of a partnership in one row, less what the partners owe it (§ 9 Abs. 3 PublG). Returns by how much both totals shrink. */
export function equityInOneRow<T extends Row>(aktiva: T[], passiva: T[]): { aktiva: T[]; passiva: T[]; less: { amount: number; previous: number } } {
  const owed = aktiva.filter((n) => n.id === 'aktiva.G')
  const less = { amount: owed.reduce((t, n) => t + n.amount, 0), previous: owed.reduce((t, n) => t + n.previous, 0) }
  return { less, aktiva: aktiva.filter((n) => !owed.includes(n)), passiva: passiva.map((n) => (n.id === 'passiva.A' ? { ...n, label: 'Eigenkapital', amount: n.amount - less.amount, previous: n.previous - less.previous, children: [], accounts: [] } : n)) }
}

/** Items a medium-sized company still has to show on their own (§ 327 Nr. 1 HGB). */
const shownByMedium = /^(aktiva\.A\.I\.(1|3)|aktiva\.A\.II\.[1-4]|aktiva\.A\.III\.[1-4]|aktiva\.B\.II\.[23]|aktiva\.B\.III\.1|passiva\.C\.(1|2|6|7))(\.|$)/
export function shortenMedium<T extends { id: string; children: T[] }>(nodes: T[]): T[] {
  const numbered = /^(aktiva|passiva)\.[A-Z](\.[IVX]+)?\.\d/
  return nodes.flatMap((n) => (numbered.test(n.id) && !shownByMedium.test(n.id) ? [] : [{ ...n, children: shortenMedium(n.children) }]))
}

/** Blocks of the notes that stay in the house. */
export function withheldNote(size: SizeClass, block: { id: string; section: string; law?: string | null }): boolean {
  if (size === 'klein') return block.section === 'guv'
  // § 285 Nr. 2, 8 Buchst. a, 12 HGB.
  return size === 'mittel' && /§ 285 (Satz 1 )?Nr\. (2|8a|8 Buchst\. a|12)(?!\d)/.test(block.law ?? '')
}

/** Fine and its reductions when the accounts come late, cents (§ 335 Abs. 1a, 4 HGB). */
export const lateFine = (size: SizeClass, way: PublicationWay): { from: number; reduced: number } => ({ from: 2_500_00, reduced: size === 'kleinst' && way === 'deposit' ? 500_00 : size === 'kleinst' || size === 'klein' ? 1_000_00 : 2_500_00 })
