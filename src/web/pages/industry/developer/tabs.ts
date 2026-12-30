import { lazy } from 'react'
import type { PackTab } from '../tabs.ts'

export const tabs: PackTab[] = [
  { id: 'vorhaben', label: 'Bauvorhaben', component: lazy(() => import('./Sites.tsx')) },
  { id: 'kundengelder', label: 'Kundengelder', component: lazy(() => import('./Trust.tsx')) },
  { id: 'uebergang', label: 'Übergabe', component: lazy(() => import('./Transfers.tsx')) },
  { id: 'bewertung', label: 'Bauten zum Verkauf', component: lazy(() => import('./Stock.tsx')) },
  { id: 'vorsteuer', label: 'Vorsteuer', component: lazy(() => import('./InputTax.tsx')) },
]
