import { lazy } from 'react'
import type { TaxTab } from '../taxes/More.tsx'

export const tab: TaxTab = { id: 'erbschaft', title: 'Erbschaft und Schenkung', order: 20, component: lazy(() => import('./List.tsx')) }
