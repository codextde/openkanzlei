import { lazy } from 'react'
import type { PackTab } from '../tabs.ts'

export const tabs: PackTab[] = [
  { id: 'projekte', label: 'Projekte', component: lazy(() => import('./Projects.tsx')) },
  { id: 'einbehalte', label: 'Einbehalte', component: lazy(() => import('./Retentions.tsx')) },
  { id: 'nachweise', label: 'Nachweise', component: lazy(() => import('./Certificates.tsx')) },
  { id: 'bauabzug', label: 'Bauabzugsteuer', component: lazy(() => import('./Withholding.tsx')) },
  { id: 'bewertung', label: 'Bewertung', component: lazy(() => import('./Valuation.tsx')) },
  { id: 'handwerker', label: 'Privatkunden', component: lazy(() => import('./Labour.tsx')) },
]
