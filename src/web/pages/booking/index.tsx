import { BookOpenText, CalendarClock, LayoutTemplate, ListTree, NotebookPen, Users } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '/buchen', title: 'Buchen', icon: NotebookPen, scope: 'client', group: 'rewe', order: 1, permission: 'rewe:write', words: 'erfassen stapel festschreiben buchungssatz primanota', component: lazy(() => import('./Entry.tsx')) },
  { path: '/journal', title: 'Journal', icon: BookOpenText, scope: 'client', group: 'rewe', order: 2, permission: 'rewe:read', words: 'buchungen suchen storno verlauf', component: lazy(() => import('./Journal.tsx')) },
  { path: '/konten', title: 'Konten', icon: ListTree, scope: 'client', group: 'rewe', order: 3, permission: 'rewe:read', words: 'kontenplan kontenrahmen kontoblatt sachkonten saldo', component: lazy(() => import('./Accounts.tsx')) },
  { path: '/konten/:nr', title: 'Kontoblatt', icon: ListTree, scope: 'client', group: 'rewe', permission: 'rewe:read', hidden: true, component: lazy(() => import('./AccountSheet.tsx')) },
  { path: '/adressen', title: 'Adressen', bar: 'none', icon: Users, scope: 'client', group: 'rewe', order: 5, permission: 'rewe:read', words: 'debitoren kreditoren kunden lieferanten iban', component: lazy(() => import('./Partners.tsx')) },
  { path: '/wiederkehrend', title: 'Wiederkehrend', icon: CalendarClock, scope: 'client', group: 'rewe', order: 6, permission: 'rewe:write', words: 'dauerbuchung miete abgrenzung rap', component: lazy(() => import('./Recurring.tsx')) },
  { path: '/vorlagen', title: 'Vorlagen', bar: 'none', icon: LayoutTemplate, scope: 'client', group: 'rewe', order: 7, permission: 'rewe:write', words: 'buchungsvorlagen', component: lazy(() => import('./Templates.tsx')) },
]
export const cards: CardDef[] = [{ scope: 'client', order: 10, permission: 'rewe:read', only: 'staff', component: lazy(() => import('./OverviewCard.tsx')) }]
