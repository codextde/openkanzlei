import { ClipboardCheck, ScanSearch } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '/analyse', title: 'Datenanalyse', bar: 'year', icon: ScanSearch, scope: 'client', group: 'beratung', order: 10, permission: 'beratung:read', only: 'staff', words: 'Benford Doppelte Rechnungen Lücken Rechnungsnummern Auffälligkeiten Zeitreihenvergleich Richtsatzsammlung Rohgewinnaufschlag Kassenminus Betrug', component: lazy(() => import('./AnalysisPage.tsx')) },
  { path: '/pruefung', title: 'Abschlussprüfung', bar: 'year', icon: ClipboardCheck, scope: 'client', group: 'beratung', order: 11, permission: 'beratung:read', only: 'staff', words: 'Arbeitspapiere Wesentlichkeit Stichprobe Risiko Prüfungsprogramm Plausibilitätsbeurteilung Saldenbestätigung', component: lazy(() => import('./AuditPage.tsx')) },
]
