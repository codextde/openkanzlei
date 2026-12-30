import { ArrowRightLeft, BookCheck, FileCheck2, FileCode2, FileSpreadsheet, Landmark, ListChecks, Lock, PenLine, UsersRound } from 'lucide-react'
import { lazy } from 'react'
import { legalFormKeys, peopleOf } from '~/core/closing/entity.ts'
import type { CardDef, PageDef } from '../../registry.ts'
import { ClosingCard } from './ClosingCard.tsx'

const base = { scope: 'client', group: 'abschluss', permission: 'abschluss:read', only: 'staff', bar: 'year' } as const

const People = lazy(() => import('./Shareholders.tsx'))
/** One page under the name that fits the legal form: Gesellschafter, Partner, Vorstand; a private person has none. */
const people = [...new Set(legalFormKeys.flatMap((form) => peopleOf(form)?.title ?? []))].map((title): PageDef => ({
  ...base, group: 'stammdaten', path: '/gesellschafter', title, forms: legalFormKeys.filter((form) => peopleOf(form)?.title === title), icon: UsersRound, order: 40,
  words: 'Gesellschafter Inhaber Aktionäre Mitglieder Vorstand Anteile Kapitalkonto Kommanditist Geschäftsführer Sonderbilanz Ergänzungsbilanz Sonderbetriebsvermögen Mitunternehmer', component: People,
}))

export const pages: PageDef[] = [
  { ...base, path: '/abschluss', title: 'Jahresabschluss', icon: BookCheck, order: 10, words: 'Checkliste Arbeitspapiere Bilanzbericht Größenklasse offene Punkte Lead Sheet Gewinnermittlung', component: lazy(() => import('./Workbench.tsx')) },
  { ...base, path: '/abschluss/buchungen', title: 'Abschlussbuchungen', icon: PenLine, order: 11, words: 'Rückstellungen Rechnungsabgrenzung Bestandsveränderung Kfz 1 % Bewirtung latente Steuern Ergebnisverwendung Rücklage Verbindlichkeitenspiegel Inventur Fremdwährung Kurs § 256a Sachentnahmen Eigenverbrauch Zinsstaffel Verrechnungskonto', component: lazy(() => import('./Entries.tsx')) },
  { ...base, path: '/abschluss/bericht', title: 'Bericht und Anhang', icon: FileCheck2, order: 12, words: 'Erstellungsbericht Bescheinigung Lagebericht Vollständigkeitserklärung Bankfassung DiFin Bilanz drucken', component: lazy(() => import('./Report.tsx')) },
  { ...base, path: '/anlage-euer', title: 'Anlage EÜR', icon: FileSpreadsheet, order: 19, words: 'EÜR AVEÜR SZ Anlageverzeichnis Schuldzinsen Überentnahme § 4 Abs. 4a Mein ELSTER Eingabehilfe', component: lazy(() => import('./EurFiling.tsx')) },
  { ...base, path: '/e-bilanz', title: 'E-Bilanz', icon: FileCode2, order: 20, words: 'Taxonomie XBRL Überleitungsrechnung Steuerbilanz § 5b', component: lazy(() => import('./Ebilanz.tsx')) },
  { ...base, path: '/offenlegung', title: 'Offenlegung', icon: Landmark, order: 21, words: 'Unternehmensregister Bundesanzeiger Hinterlegung veröffentlichen § 325', component: lazy(() => import('./Disclosure.tsx')) },
  { ...base, path: '/abschluss/schliessen', title: 'Jahr abschließen', icon: Lock, order: 45, words: 'Jahreswechsel sperren wieder öffnen Freigabe', component: lazy(() => import('./Close.tsx')) },
  { ...base, path: '/abschluss/salden', title: 'Saldenvortrag', icon: ArrowRightLeft, order: 46, words: 'Eröffnungsbilanz EB-Werte vortragen Jahreswechsel', component: lazy(() => import('./Carry.tsx')) },
  ...people,
  { path: '/abschluesse', title: 'Jahresabschlüsse', icon: ListChecks, scope: 'firm', group: 'jahr', order: 1, permission: 'abschluss:read', only: 'staff', words: 'Fortschritt Abschluss Status Übersicht', component: lazy(() => import('./Progress.tsx')) },
]
export const cards: CardDef[] = [{ scope: 'client', order: 45, permission: 'abschluss:read', only: 'staff', component: ClosingCard }]
