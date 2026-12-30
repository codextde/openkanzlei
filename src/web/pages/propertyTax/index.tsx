import { Landmark } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { scope: 'client', group: 'steuern', permission: 'steuern:read', path: '/weitere-steuern/grundsteuer/:id', title: 'Grundstück', bar: 'none', icon: Landmark, hidden: true, component: lazy(() => import('./Detail.tsx')) },
]
