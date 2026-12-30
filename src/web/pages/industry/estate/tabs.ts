import { lazy } from 'react'
import type { PackTab } from '../tabs.ts'

export const tabs: PackTab[] = [
  { id: 'objekte', label: 'Objekte', component: lazy(() => import('./Objects.tsx')) },
  { id: 'mieten', label: 'Mieten und Hausgeld', component: lazy(() => import('./Rents.tsx')) },
  { id: 'zaehler', label: 'Zähler', component: lazy(() => import('./Meters.tsx')) },
  { id: 'abrechnung', label: 'Abrechnung', component: lazy(() => import('./Statement.tsx')) },
  { id: 'plan', label: 'Wirtschaftsplan', component: lazy(() => import('./Plan.tsx')) },
]
