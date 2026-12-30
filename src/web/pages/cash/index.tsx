import { Coins } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '/kasse', title: 'Kasse', icon: Coins, scope: 'client', group: 'zahlung', order: 4, permission: 'bank:read', words: 'Kassenbuch Kassenbericht Bargeld Barkasse Zählprotokoll Kassensturz Z-Bericht DSFinV-K DFKA Taxonomie Kassenarchiv Einzelbelege Registrierkasse TSE Signatur Kartenzahlungen Tageseinnahme', component: lazy(() => import('./Cash.tsx')) },
]
export const cards: CardDef[] = [{ scope: 'client', permission: 'bank:read', order: 25, component: lazy(() => import('./CashCard.tsx')) }]
