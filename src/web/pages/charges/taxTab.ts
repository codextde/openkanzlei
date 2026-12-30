import { lazy } from 'react'
import type { TaxTab } from '../taxes/More.tsx'

export const tab: TaxTab = { id: 'zinsen', title: 'Zinsen und Zuschläge', order: 60, component: lazy(() => import('./List.tsx')) }
