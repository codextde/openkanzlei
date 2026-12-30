import { lazy } from 'react'
import type { PackTab } from '../tabs.ts'

export const tabs: PackTab[] = [{ id: 'auswertung', label: 'Auswertung', component: lazy(() => import('./Overview.tsx')) }]
