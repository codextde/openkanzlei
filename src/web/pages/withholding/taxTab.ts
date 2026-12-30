import { lazy } from 'react'
import type { TaxTab } from '../taxes/More.tsx'

export const tab: TaxTab = { id: 'steuerabzug', title: 'Steuerabzug', order: 25, when: (client) => client.legalForm !== 'privat', component: lazy(() => import('./List.tsx')) }
