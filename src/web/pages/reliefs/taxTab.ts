import { lazy } from 'react'
import type { TaxTab } from '../taxes/More.tsx'

export const tab: TaxTab = { id: 'forschungszulage', title: 'Forschungszulage', order: 30, when: (client) => client.legalForm !== 'privat', component: lazy(() => import('./Research.tsx')) }
