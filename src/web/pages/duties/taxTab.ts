import { lazy } from 'react'
import type { TaxTab } from '../taxes/More.tsx'

export const tab: TaxTab = { id: 'meldepflichten', title: 'Meldepflichten', order: 50, component: lazy(() => import('./Duties.tsx')) }
