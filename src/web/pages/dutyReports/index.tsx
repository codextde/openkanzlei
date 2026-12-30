import { Send } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { scope: 'client', group: 'steuern', permission: 'steuern:read', path: '/weitere-steuern/meldung/:kind', title: 'Meldung', bar: 'none', icon: Send, hidden: true, component: lazy(() => import('./Report.tsx')) },
]
