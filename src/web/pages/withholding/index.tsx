import { ReceiptText } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '/weitere-steuern/steuerabzug/:id', title: 'Anmeldung des Steuerabzugs', bar: 'none', icon: ReceiptText, scope: 'client', group: 'steuern', permission: 'steuern:read', hidden: true, component: lazy(() => import('./Return.tsx')) },
]
