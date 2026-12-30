import { Banknote, Building2, ChartColumn, ClipboardList, Contact, FileCheck2, Settings2 } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '/lohn', title: 'Lohnabrechnung', icon: Banknote, scope: 'client', group: 'lohn', order: 10, permission: 'lohn:read', words: 'Gehalt Entgeltabrechnung Lohnlauf Probeabrechnung Netto Brutto Korrektur Auszahlung', component: lazy(() => import('./RunPage.tsx')) },
  { path: '/mitarbeiter', title: 'Mitarbeiter', icon: Contact, scope: 'client', group: 'lohn', order: 11, permission: 'lohn:read', words: 'Personal Stammdaten Personalstamm Eintritt Austritt Steuerklasse Krankenkasse Pfändung Firmenwagen bAV', component: lazy(() => import('./People.tsx')) },
  { path: '/bewegungsdaten', title: 'Bewegungsdaten', icon: ClipboardList, scope: 'client', group: 'lohn', order: 12, permission: 'lohn:read', words: 'Stunden Überstunden Zuschläge Prämie erfassen LODAS Import', component: lazy(() => import('./GridPage.tsx')) },
  { path: '/lohn-meldungen', title: 'Meldungen', icon: FileCheck2, scope: 'client', group: 'lohn', order: 13, permission: 'lohn:read', words: 'Kurzarbeit Kurzarbeitergeld Kug SOKA-BAU Sozialkasse Urlaubskonto Beitragsnachweis Lohnsteuer-Anmeldung DEÜV Anmeldung Abmeldung Jahresmeldung ELStAM U1 U2 Erstattung SV-Meldeportal eAU', component: lazy(() => import('./OfficePage.tsx')) },
  { path: '/lohn-auswertungen', title: 'Lohnauswertungen', icon: ChartColumn, scope: 'client', group: 'lohn', order: 14, permission: 'lohn:read', words: 'Lohnjournal Lohnkonto Personalkosten Lohnsteuerbescheinigung Jahresende Berufsgenossenschaft Ausgleichsabgabe Statistik Verdiensterhebung Entgelttransparenz Entgeltgleichheit Frauen Männer Auskunft', component: lazy(() => import('./ReportsPage.tsx')) },
  { path: '/lohn-einstellungen', title: 'Lohn-Einstellungen', bar: 'none', icon: Settings2, scope: 'client', group: 'lohn', order: 90, permission: 'lohn:read', words: 'Baugewerbe Sozialkasse Mindestlohn Betriebsnummer Lohnarten Umlage Zahltag Berufsgenossenschaft Gefahrtarif', component: lazy(() => import('./SettingsPage.tsx')) },
  { path: '/lohn-monat', title: 'Lohn aller Mandanten', icon: Building2, scope: 'firm', group: 'monat', order: 2, permission: 'lohn:read', words: 'Lohnabrechnung alle Mandanten Lohnlauf Übersicht', component: lazy(() => import('./FirmMonth.tsx')) },
]
export const cards: CardDef[] = [{ scope: 'client', order: 40, permission: 'lohn:read', only: 'staff', component: lazy(() => import('./PayrollCard.tsx')) }]
