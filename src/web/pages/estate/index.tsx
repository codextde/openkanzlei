import { ScrollText } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { scope: 'client', group: 'steuern', permission: 'steuern:read', path: '/weitere-steuern/erbschaft/:id', title: 'Erbschaft und Schenkung', bar: 'none', icon: ScrollText, hidden: true, component: lazy(() => import('./Case.tsx')) },
]
