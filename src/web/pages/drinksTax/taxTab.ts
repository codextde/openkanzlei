import { lazy } from 'react'
import type { TaxTab } from '../taxes/More.tsx'

export const tab: TaxTab = { id: 'zuckergetraenke', title: 'Zuckergetränkesteuer', order: 70, when: (client) => client.legalForm !== 'privat', component: lazy(() => import('./Drinks.tsx')) }
