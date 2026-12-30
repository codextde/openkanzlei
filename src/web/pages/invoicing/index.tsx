import { BarChart3, Boxes, BriefcaseBusiness, FileSignature, Package, ReceiptText, RefreshCw, Settings2, UsersRound } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'

const area = { scope: 'client', group: 'auftrag', permission: 'auftrag:read' } as const
const document = lazy(() => import('./Document.tsx'))
export const pages: PageDef[] = [
  { ...area, path: '/rechnungen', title: 'Rechnungen', icon: ReceiptText, order: 1, words: 'Ausgangsrechnung Faktura Rechnung schreiben Gutschrift Storno Abschlag ZUGFeRD XRechnung E-Rechnung', component: lazy(() => import('./Invoices.tsx')) },
  { ...area, path: '/rechnungen/:id', title: 'Rechnung', bar: 'none', icon: ReceiptText, hidden: true, component: document },
  { ...area, path: '/auftrag/angebote', title: 'Angebote und Aufträge', bar: 'none', icon: FileSignature, order: 2, words: 'Angebot Auftragsbestätigung Lieferschein Sammelrechnung', component: lazy(() => import('./Chain.tsx')) },
  { ...area, path: '/auftrag/angebote/:id', title: 'Angebot', bar: 'none', icon: FileSignature, hidden: true, component: document },
  { ...area, path: '/auftrag/abos', title: 'Wiederkehrende Rechnungen', bar: 'none', icon: RefreshCw, order: 3, words: 'Abo Serienrechnung Dauerrechnung Wartungsvertrag', component: lazy(() => import('./Recurring.tsx')) },
  { ...area, path: '/auftrag/projekte', title: 'Projekte und Zeiten', icon: BriefcaseBusiness, order: 3.5, words: 'Zeiterfassung Stunden Stundenzettel Stundensatz Auslagen Timer Stoppuhr nach Aufwand abrechnen', component: lazy(() => import('./Projects.tsx')) },
  { ...area, path: '/auftrag/kunden', title: 'Kunden', bar: 'none', icon: UsersRound, order: 4, words: 'Kundenstamm Adressen Import', component: lazy(() => import('./Customers.tsx')) },
  { ...area, path: '/auftrag/artikel', title: 'Artikel und Leistungen', bar: 'none', icon: Package, order: 5, words: 'Preisliste Staffelpreis Produkte Stundensatz', component: lazy(() => import('./Articles.tsx')) },
  { ...area, path: '/auftrag/lager', title: 'Lager und Bestellungen', bar: 'none', icon: Boxes, order: 6, words: 'Bestand Inventur Wareneingang Bestellung Mindestbestand', component: lazy(() => import('./Stock.tsx')) },
  { ...area, path: '/auftrag/lager/:id', title: 'Bestellung', bar: 'none', icon: Boxes, hidden: true, component: lazy(() => import('./Purchase.tsx')) },
  { ...area, path: '/auftrag/umsatz', title: 'Umsätze', icon: BarChart3, order: 7, words: 'Umsatz Kunde Artikel Statistik Deckungsbeitrag', component: lazy(() => import('./Turnover.tsx')) },
  { ...area, path: '/auftrag/vorlage', title: 'Vorlage und Nummern', bar: 'none', icon: Settings2, order: 8, words: 'Briefpapier Logo Layout Nummernkreis Texte Kleinunternehmer', component: lazy(() => import('./Layout.tsx')) },
  { scope: 'self', group: 'start', only: 'employee', when: (me) => me.projects, path: '/projekte', title: 'Projektzeiten', icon: BriefcaseBusiness, order: 3.5, words: 'Stunden Projekt eintragen', component: lazy(() => import('./MyProjectTimes.tsx')) },
]

export const cards: CardDef[] = [{ scope: 'client', permission: 'auftrag:read', order: 20, component: lazy(() => import('./SalesCard.tsx')) }]
