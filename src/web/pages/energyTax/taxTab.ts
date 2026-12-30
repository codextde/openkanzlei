import { lazy } from 'react'
import type { TaxTab } from '../taxes/More.tsx'

export const tab: TaxTab = { id: 'energiesteuer', title: 'Strom- und Energiesteuer', order: 40, when: (client) => client.legalForm !== 'privat', component: lazy(() => import('./Energy.tsx')) }
