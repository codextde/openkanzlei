import { BellRing, CircleDollarSign, Percent } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'
import { OpenItemsCard } from './OpenItemsCard.tsx'

export const pages: PageDef[] = [
  { path: '/op', title: 'Offene Posten', icon: CircleDollarSign, scope: 'client', group: 'zahlung', order: 10, permission: 'rewe:read', words: 'OPOS Debitoren Kreditoren Forderungen Verbindlichkeiten Saldenliste Saldenbestätigung Ausgleich Verrechnung', component: lazy(() => import('./OpenItems.tsx')) },
  { path: '/op/:account', title: 'Offene Posten', icon: CircleDollarSign, scope: 'client', group: 'zahlung', permission: 'rewe:read', hidden: true, component: lazy(() => import('./AccountPage.tsx')) },
  { path: '/mahnungen', title: 'Mahnungen', bar: 'none', icon: BellRing, scope: 'client', group: 'zahlung', order: 11, permission: 'rewe:read', words: 'Mahnlauf Zahlungserinnerung Verzugszinsen Zinsabrechnung Pauschale Mahnstufe Inkasso Basiszinssatz', component: lazy(() => import('./Dunning.tsx')) },
  { path: '/wertberichtigung', title: 'Wertberichtigungen', bar: 'year', icon: Percent, scope: 'client', group: 'abschluss', order: 40, permission: 'abschluss:read', words: 'Einzelwertberichtigung Pauschalwertberichtigung Forderungen EWB PWB', component: lazy(() => import('./Allowances.tsx')) },
]
export const cards: CardDef[] = [{ scope: 'client', order: 30, permission: 'rewe:read', component: OpenItemsCard }]
