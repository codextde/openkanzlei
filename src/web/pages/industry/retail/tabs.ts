import { lazy } from 'react'
import type { PackTab } from '../tabs.ts'

export const tabs: PackTab[] = [
  { id: 'abrechnungen', label: 'Abrechnungen', component: lazy(() => import('./Settlements.tsx')) },
  { id: 'rohertrag', label: 'Rohertrag', component: lazy(() => import('./Profit.tsx')) },
  { id: 'lager', label: 'Lager', component: lazy(() => import('./Stock.tsx')) },
]
