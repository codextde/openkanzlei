import { lazy } from 'react'
import type { TaxTab } from '../taxes/More.tsx'

export const tab: TaxTab = { id: 'grundsteuer', title: 'Grundsteuer', order: 10, component: lazy(() => import('./List.tsx')) }
