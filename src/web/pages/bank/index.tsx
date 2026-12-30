import { ArrowLeftRight, Landmark, Send } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'
import { LiquidityCard } from './LiquidityCard.tsx'
import { WaitingCard } from './WaitingCard.tsx'

export const pages: PageDef[] = [
  { path: '/bank', title: 'Bank', icon: ArrowLeftRight, scope: 'client', group: 'zahlung', order: 1, permission: 'bank:read', words: 'Kontoauszug Umsätze Kontoauszüge einlesen CAMT MT940 CSV buchen Geldtransit', component: lazy(() => import('./Bank.tsx')) },
  { path: '/zahlungen', title: 'Zahlungen', bar: 'none', icon: Send, scope: 'client', group: 'zahlung', order: 2, permission: 'bank:read', words: 'Überweisung Zahlungsvorschlag SEPA Lastschrift Mandat Skonto GiroCode Zahllauf pain.001 pain.008', component: lazy(() => import('./Payments.tsx')) },
  { path: '/bankkonten', title: 'Bankkonten', icon: Landmark, scope: 'client', group: 'zahlung', order: 3, permission: 'bank:read', words: 'IBAN Auszüge Regeln EBICS Bankzugang Bankrechner', component: lazy(() => import('./Accounts.tsx')) },
]
export const cards: CardDef[] = [
  { scope: 'client', order: 25, permission: 'bank:read', component: LiquidityCard },
  { scope: 'firm', order: 4, permission: 'bank:read', only: 'staff', component: WaitingCard },
]
