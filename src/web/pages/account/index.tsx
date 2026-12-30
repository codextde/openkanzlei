import { UserRound } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '/zugang', title: 'Mein Zugang', icon: UserRound, scope: 'self', group: 'start', order: 90, component: lazy(() => import('./AccountPage.tsx')), words: 'version lizenz über das programm fehler melden vertretung urlaub passwort ändern passkey zwei faktor abmelden sprache darstellung dunkel api token profil' },
]
