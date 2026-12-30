import { Bell, CalendarDays, CircleHelp, FileCheck2, FolderOpen, Headset, MessageSquare, Users } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'
import { NoticeCard, StartCard } from './cards.tsx'

const Messages = lazy(() => import('./Messages.tsx'))
const Approvals = lazy(() => import('./Approvals.tsx'))
const Approval = lazy(() => import('./Approval.tsx'))
const Requests = lazy(() => import('./Requests.tsx'))
const Exchange = lazy(() => import('./Exchange.tsx'))
const Appointments = lazy(() => import('./Appointments.tsx'))
const Notices = lazy(() => import('./Notices.tsx'))

const words = {
  messages: 'chat post schreiben mandantenportal', approvals: 'freizeichnung unterschrift genehmigung freigeben', requests: 'rückfragen fehlende belege nachfordern anfragen', exchange: 'austausch ordner dateien hochladen dokumente', dates: 'termin buchen besprechung gespräch video kalender absagen verschieben',
}
/** The same pages for both sides: at the top for the client, below "Mandant" for the firm. */
const shared = (only: 'outside' | 'staff'): PageDef[] => {
  const outside = only === 'outside'
  const base = { scope: 'client', group: outside ? 'start' : 'stammdaten', permission: 'stammdaten:read', only, bar: 'none' } as const
  return [
    { ...base, path: '/nachrichten', title: 'Nachrichten', icon: MessageSquare, order: 2, component: Messages, words: words.messages },
    { ...base, path: '/nachrichten/:id', title: 'Nachrichten', icon: MessageSquare, component: Messages, hidden: true },
    { ...base, path: '/freigaben', title: 'Freigaben', icon: FileCheck2, order: 3, component: Approvals, words: words.approvals },
    { ...base, path: '/freigaben/:id', title: 'Freigabe', icon: FileCheck2, component: Approval, hidden: true },
    { ...base, path: '/anfragen', title: outside ? 'Fragen' : 'Fragen und Unterlagen', icon: CircleHelp, order: 4, component: Requests, words: words.requests },
    { ...base, path: '/austausch', title: outside ? 'Dokumente' : 'Dokumente austauschen', icon: FolderOpen, order: 5, component: Exchange, words: words.exchange },
    { ...base, path: '/termine', title: 'Termine', icon: CalendarDays, order: 6, component: Appointments, words: words.dates },
  ]
}

export const pages: PageDef[] = [
  ...shared('outside'),
  ...shared('staff'),
  { path: '/kontakt', title: 'Kontakt', bar: 'none', icon: Headset, scope: 'client', group: 'start', order: 7, only: 'outside', component: lazy(() => import('./Contacts.tsx')), words: 'ansprechpartner telefon kanzlei' },
  { path: '/zugaenge', title: 'Zugänge', bar: 'none', icon: Users, scope: 'client', group: 'stammdaten', order: 60, only: 'outside', component: lazy(() => import('./People.tsx')), words: 'personen kollegen rechte einladen' },
  { path: '/mitteilungen', title: 'Mitteilungen', bar: 'none', icon: Bell, scope: 'client', group: 'start', order: 6, only: 'outside', component: Notices, words: 'neuigkeiten benachrichtigungen' },
  { path: '/nachrichten', title: 'Nachrichten', icon: MessageSquare, scope: 'firm', group: 'start', order: 2, component: lazy(() => import('./Inbox.tsx')), words: `${words.messages} posteingang anfragen freigaben` },
  { path: '/termine', title: 'Termine', icon: CalendarDays, scope: 'firm', group: 'arbeit', order: 11.5, only: 'staff', permission: 'stammdaten:read', component: lazy(() => import('./Offers.tsx')), words: words.dates },
  { path: '/mitteilungen', title: 'Mitteilungen', icon: Bell, scope: 'firm', group: 'start', order: 3, component: Notices, words: 'neuigkeiten benachrichtigungen glocke' },
  { path: '/mitteilungen', title: 'Mitteilungen', icon: Bell, scope: 'self', group: 'start', order: 5, component: Notices },
]

export const cards: CardDef[] = [
  { scope: 'client', order: -10, span: 2, permission: 'stammdaten:read', only: 'staff', component: StartCard },
  { scope: 'firm', order: 5, component: NoticeCard },
]
