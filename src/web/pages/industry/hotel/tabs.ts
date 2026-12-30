import { lazy } from 'react'
import type { PackTab } from '../tabs.ts'

export const tabs: PackTab[] = [
  { id: 'uebersicht', label: 'Speisen und Getränke', component: lazy(() => import('./Overview.tsx')) },
  { id: 'aufteilen', label: 'Einnahmen aufteilen', component: lazy(() => import('./SplitPage.tsx')) },
  { id: 'steuersaetze', label: 'Steuersätze prüfen', component: lazy(() => import('./Rates.tsx')) },
  { id: 'auslastung', label: 'Auslastung', component: lazy(() => import('./Occupancy.tsx')) },
  { id: 'mahlzeiten', label: 'Mahlzeiten', component: lazy(() => import('./Meals.tsx')) },
]
