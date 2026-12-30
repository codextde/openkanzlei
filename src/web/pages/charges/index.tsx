import { Percent } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '/weitere-steuern/zinsen/:id', title: 'Zinsen und Zuschläge berechnen', bar: 'none', icon: Percent, scope: 'client', group: 'steuern', permission: 'steuern:read', hidden: true, component: lazy(() => import('./Calculator.tsx')) },
]
