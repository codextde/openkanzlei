import { LayoutDashboard } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '', title: 'Übersicht', icon: LayoutDashboard, scope: 'firm', group: 'start', order: 0, component: lazy(() => import('./FirmHome.tsx')) },
  { path: '', title: 'Übersicht', icon: LayoutDashboard, scope: 'client', group: 'start', order: 0, bar: ({ access }) => (access.rewe === 'none' ? 'none' : 'month'), component: lazy(() => import('./ClientHome.tsx')) },
]
