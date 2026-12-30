import { BarChart3, Briefcase, CalendarClock, Clock, Mails, ReceiptEuro, SquareCheckBig, Users } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'
import { ClientWorkCard, DeadlinesCard, TasksCard, TimerCard } from './cards.tsx'

const base = { scope: 'firm', group: 'arbeit', permission: 'kanzlei:read', only: 'staff' } as const

export const pages: PageDef[] = [
  { ...base, path: '/fristen', title: 'Fristen', icon: CalendarClock, order: 10, words: 'Fristenkontrollbuch Vorfrist Einspruch Verlängerung Termine Abgabe Kalender Kontingent Vorabanforderung Outlook iCal Abonnement', component: lazy(() => import('./Deadlines.tsx')) },
  { ...base, path: '/aufgaben', title: 'Aufgaben', icon: SquareCheckBig, order: 11, words: 'Handbuch Kapitel Nachschau Feststellung Maßnahme Stichprobe Qualitätssicherung QM IDW QMS 1 Wirksamkeit To-do Checkliste Ablauf Qualitätsmanagement Vorgang Wiedervorlage', component: lazy(() => import('./Tasks.tsx')) },
  { ...base, path: '/auftraege', title: 'Aufträge', icon: Briefcase, order: 12, words: 'Angebot Kostenvoranschlag Auftragsarten Unterauftrag automatische Verlängerung Auftragswesen Leistungen Jahresübernahme Bearbeitungsstand Budget Monatsstand', component: lazy(() => import('./Engagements.tsx')) },
  { ...base, path: '/zeiten', title: 'Zeiten', icon: Clock, order: 13, words: 'Team Qualifikation Fortbildung Schulung Homeoffice Arbeitsort Zeiterfassung Stundenzettel Timer Urlaub Abwesenheit Kapazität Auslastung', component: lazy(() => import('./Times.tsx')) },
  { ...base, group: 'kanzlei', path: '/honorare', title: 'Honorare', icon: ReceiptEuro, order: 14, words: 'laufende Arbeit nicht abgerechnet StBVV Gebühren Rechnung schreiben Honorarrechnung Lastschrift Mahnung Vorschuss Auslagen', component: lazy(() => import('./Fees.tsx')) },
  { ...base, group: 'start', path: '/post', title: 'Post', icon: Mails, order: 5, words: 'Postbuch Posteingang Postausgang Bescheid Brief Vorlage Unterlagen anfordern Serienbrief', component: lazy(() => import('./Post.tsx')) },
  { ...base, group: 'start', path: '/mandanten', title: 'Mandanten', icon: Users, order: 1, words: 'Risikoanalyse Verdachtsfall Verdachtsmeldung Gesprächsnotiz Telefonnotiz Rundschreiben Newsletter Einwilligung Haftungsbegrenzung Auftragsbedingungen Mandantenliste Kontakte GwG Geldwäsche Vollmacht Mandatsvereinbarung Geburtstage Merkmale', component: lazy(() => import('./Clients.tsx')) },
  { ...base, group: 'kanzlei', path: '/auswertung', title: 'Kennzahlen der Kanzlei', icon: BarChart3, order: 20, permission: 'kanzlei:commit', words: 'Frühwarnung Budget überschritten Ertrag je Mandant Honorarumsatz Deckungsbeitrag Statistik Controlling Rentabilität Prognose', component: lazy(() => import('./Stats.tsx')) },
]

export const cards: CardDef[] = [
  { scope: 'firm', order: 1, span: 2, permission: 'kanzlei:read', only: 'staff', component: TimerCard },
  { scope: 'firm', order: 2, permission: 'kanzlei:read', only: 'staff', component: DeadlinesCard },
  { scope: 'firm', order: 3, permission: 'kanzlei:read', only: 'staff', component: TasksCard },
  { scope: 'client', order: 40, permission: 'kanzlei:read', only: 'staff', component: ClientWorkCard },
]
