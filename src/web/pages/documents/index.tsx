import { Archive, FileCheck, FileQuestion, Inbox } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'
import { DocumentsCard } from './DocumentsCard.tsx'

const base = { scope: 'client', group: 'belege' } as const
export const pages: PageDef[] = [
  { ...base, path: '/belege', title: 'Belege', bar: 'none', icon: Inbox, order: 1, permission: 'belege:read', component: lazy(() => import('./Belege.tsx')), words: 'rechnung hochladen foto scan eingang e-rechnung zugferd xrechnung postfach' },
  { ...base, path: '/belege/:id', title: 'Beleg', bar: 'none', icon: Inbox, permission: 'belege:read', hidden: true, component: lazy(() => import('./Beleg.tsx')) },
  { ...base, path: '/rechnungsfreigabe', title: 'Rechnungsfreigabe', bar: 'none', icon: FileCheck, order: 2, permission: 'belege:read', component: lazy(() => import('./Approvals.tsx')), words: 'freigabe genehmigen vier augen eingangsrechnung' },
  { ...base, path: '/fehlende-belege', title: 'Fehlende Belege', icon: FileQuestion, order: 3, permission: 'rewe:read', only: 'staff', component: lazy(() => import('./Missing.tsx')), words: 'buchungen ohne beleg nachfordern' },
  { ...base, path: '/dokumente', title: 'Dokumente', bar: 'none', icon: Archive, order: 4, permission: 'belege:read', only: 'staff', component: lazy(() => import('./Documents.tsx')), words: 'archiv dms ordner vertrag bescheid papierkorb aufbewahrung volltext' },
  { scope: 'firm', group: 'start', path: '/dokumente', title: 'Dokumente', icon: Archive, order: 4, only: 'staff', component: lazy(() => import('./Firm.tsx')), words: 'suche alle mandanten volltext umlauf workflow abzeichnen vertretung löschlauf löschliste aufbewahrung frist gruppen zugriff eigene dokumentart' },
]
export const cards: CardDef[] = [{ scope: 'client', order: 1, permission: 'belege:read', only: 'staff', component: DocumentsCard }]
