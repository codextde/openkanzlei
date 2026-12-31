import { lazy } from 'react'
import type { PackTab } from '../tabs.ts'

export const tabs: PackTab[] = [
  { id: 'umsatzsteuer', label: 'Umsatzsteuer', component: lazy(() => import('./Vat.tsx')) },
  { id: 'flaechen', label: 'Flächen', component: lazy(() => import('./Land.tsx')) },
  { id: 'anbauverzeichnis', label: 'Anbauverzeichnis', component: lazy(() => import('./Crops.tsx')) },
  { id: 'tiere', label: 'Tiere', component: lazy(() => import('./Herds.tsx')) },
  { id: 'inventur', label: 'Inventur', component: lazy(() => import('./Stock.tsx')) },
  { id: 'gewinn', label: 'Gewinn', component: lazy(() => import('./Profit.tsx')) },
]
