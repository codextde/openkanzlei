import { Building2, Calculator, ChartSpline, Layers, Package, Waves } from 'lucide-react'
import { lazy } from 'react'
import type { CardDef, PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '/kostenstellen', title: 'Kostenstellen', icon: Layers, scope: 'client', group: 'auswertung', order: 60, permission: 'rewe:read', words: 'Kostenrechnung KOST1 kalkulatorische Kosten Kostenstellenblatt', component: lazy(() => import('./Centers.tsx')) },
  { path: '/bab', title: 'BAB und Umlagen', icon: Calculator, scope: 'client', group: 'auswertung', order: 61, permission: 'rewe:read', words: 'Betriebsabrechnungsbogen Zuschlagssätze Verteilungsschlüssel Gemeinkosten', component: lazy(() => import('./BabPage.tsx')) },
  { path: '/kostentraeger', title: 'Kostenträger', icon: Package, scope: 'client', group: 'auswertung', order: 62, permission: 'rewe:read', words: 'Projekte Deckungsbeitrag Kalkulation KOST2 Aufträge', component: lazy(() => import('./Units.tsx')) },
  { path: '/planung', title: 'Planung', icon: ChartSpline, scope: 'client', group: 'beratung', order: 20, permission: 'beratung:read', words: 'Budget Forecast Hochrechnung Businessplan Bank Szenario Plan Ist', component: lazy(() => import('./PlanPage.tsx')) },
  { path: '/liquiditaet', title: 'Liquidität', icon: Waves, scope: 'client', group: 'beratung', order: 21, permission: 'beratung:read', words: 'Vorschau 13 Wochen Zahlungsplan Cashflow', component: lazy(() => import('./Liquidity.tsx')) },
  { path: '/konzern', title: 'Konzernabschluss', icon: Building2, scope: 'firm', group: 'jahr', order: 70, permission: 'abschluss:read', words: 'Konsolidierung Tochterunternehmen Holding Gruppe', component: lazy(() => import('./Groups.tsx')) },
]
export const cards: CardDef[] = [{ scope: 'client', order: 45, permission: 'beratung:read', only: 'staff', component: lazy(() => import('./LiquidityCard.tsx')) }]
