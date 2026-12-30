import { Send, ShieldCheck } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

const words = 'Finanzamt BZSt Transferticket Protokoll Übertragungsprotokoll abgegeben senden Postausgang'

export const pages: PageDef[] = [
  { path: '/uebermittlungen', title: 'Übermittlungen', bar: 'none', icon: Send, scope: 'client', group: 'steuern', order: 60, only: 'staff', words, component: lazy(() => import('./Outbox.tsx').then((m) => ({ default: m.ClientOutbox }))) },
  { path: '/uebermittlungen', title: 'Übermittlungen', icon: Send, scope: 'firm', group: 'monat', order: 4, only: 'staff', words, component: lazy(() => import('./Outbox.tsx').then((m) => ({ default: m.FirmOutbox }))) },
  { path: '/elster', title: 'ELSTER', icon: ShieldCheck, scope: 'firm', group: 'verwaltung', order: 40, permission: 'stammdaten:read', only: 'staff', words: 'ERiC Zertifikat PIN HerstellerID Testmerker Übermittlung einrichten', component: lazy(() => import('./Setup.tsx')) },
]
