import { Blocks } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  {
    path: '/branche', title: 'Branche', icon: Blocks, scope: 'client', group: 'auswertung', order: 70, permission: 'rewe:read',
    words: 'Verein Spenden Zuwendungsbestätigung Mitglieder Beiträge Gemeinnützigkeit Stiftung Kirche Arzt Zahnarzt Pflege Apotheke Hotel Gastronomie Restaurant Landwirtschaft Bau Handwerk Bauabzugsteuer Bauträger MaBV Raten Kundengelder Hausverwaltung WEG Nebenkosten Onlineshop Amazon eBay PayPal Shopify Branchenpaket',
    component: lazy(() => import('./IndustryPage.tsx')),
  },
]
export const cards: CardDef[] = [{ scope: 'client', order: 46, permission: 'rewe:read', component: lazy(() => import('./ChecksCard.tsx')) }]
