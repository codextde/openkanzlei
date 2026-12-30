import { ChartNoAxesCombined, FileStack, Gauge, ListOrdered, Scale, TrendingUp, Wallet, Waypoints } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '/bwa', title: 'BWA', icon: TrendingUp, scope: 'client', group: 'auswertung', order: 10, permission: 'rewe:read', words: 'Betriebswirtschaftliche Auswertung Ergebnis Gewinn Vorjahresvergleich Planvergleich', component: lazy(() => import('./BwaPage.tsx')) },
  { path: '/susa', title: 'Summen und Salden', icon: ListOrdered, scope: 'client', group: 'auswertung', order: 11, permission: 'rewe:read', words: 'SuSa Saldenliste Debitoren Kreditoren', component: lazy(() => import('./TrialPage.tsx')) },
  { path: '/bilanz', title: 'Bilanz und GuV', icon: Scale, scope: 'client', group: 'auswertung', order: 12, permission: 'rewe:read', words: 'Zwischenabschluss Gewinn- und Verlustrechnung Kontennachweis', component: lazy(() => import('./StatementPage.tsx')) },
  { path: '/euer', title: 'Einnahmenüberschuss', bar: 'year', icon: Wallet, scope: 'client', group: 'auswertung', order: 13, permission: 'rewe:read', words: 'EÜR Anlage EÜR Überschussrechnung § 4 Abs. 3', component: lazy(() => import('./EurPage.tsx')) },
  { path: '/kennzahlen', title: 'Kennzahlen', icon: Gauge, scope: 'client', group: 'auswertung', order: 14, permission: 'rewe:read', words: 'Eigenkapitalquote Liquidität Rentabilität Break-even DSO Frühwarnung Grenzen Branchenvergleich Betriebsvergleich', component: lazy(() => import('./RatiosPage.tsx')) },
  { path: '/kapitalfluss', title: 'Kapitalfluss', icon: Waypoints, scope: 'client', group: 'auswertung', order: 15, permission: 'rewe:read', words: 'Cashflow DRS 21 Bewegungsbilanz', component: lazy(() => import('./CashflowPage.tsx')) },
  { path: '/berichte', title: 'Berichte', icon: FileStack, scope: 'client', group: 'auswertung', order: 16, permission: 'rewe:read', words: 'Monatsbericht Berichtspaket eigene Auswertung Präsentation Folien Jahresgespräch', component: lazy(() => import('./ReportsPage.tsx')) },
  { path: '/auswertungen', title: 'Auswertungen aller Mandanten', icon: ChartNoAxesCombined, scope: 'firm', group: 'monat', order: 3, permission: 'rewe:read', only: 'staff', words: 'BWA alle Mandanten Monatsbericht Sammelauswertung Frühwarnung Vergleichsgruppen Branchenvergleich BWA-Schema Aufbau Branchen-BWA', component: lazy(() => import('./FirmReports.tsx')) },
]
