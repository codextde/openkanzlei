import { ArrowLeftRight, BookText, Landmark, Truck } from 'lucide-react'
import { lazy } from 'react'
import type { PageDef } from '../../registry.ts'

export const pages: PageDef[] = [
  { path: '/datev', title: 'Import und Export', bar: 'year', icon: ArrowLeftRight, scope: 'client', group: 'stammdaten', order: 30, permission: 'rewe:read', words: 'DATEV-Format EXTF Buchungsstapel übergeben einlesen Lexware lexoffice sevDesk CSV Schnittstelle API REST Shop Kasse Warenwirtschaft ERP anbinden', component: lazy(() => import('./ExchangePage.tsx')) },
  { path: '/umzug', title: 'Umzug aus einem anderen Programm', icon: Truck, scope: 'client', group: 'stammdaten', order: 31, permission: 'rewe:read', hidden: true, words: 'Umzug von DATEV Mandant übernehmen Migration Übernahme Wechsel', component: lazy(() => import('./MovePage.tsx')) },
  { path: '/betriebspruefung', title: 'Betriebsprüfung', icon: Landmark, scope: 'client', group: 'stammdaten', order: 32, permission: 'rewe:read', words: 'Z3 Z1 GoBD GDPdU IDEA Datenträgerüberlassung Finanzamt Prüfer Außenprüfung', component: lazy(() => import('./TaxAuditPage.tsx')) },
  { path: '/verfahrensdoku', title: 'Verfahrensdokumentation', bar: 'none', icon: BookText, scope: 'client', group: 'stammdaten', order: 33, permission: 'stammdaten:read', words: 'GoBD Verfahrensbeschreibung Kontrollen ersetzendes Scannen', component: lazy(() => import('./ProcedurePage.tsx')) },
  { path: '/pruefung', title: 'Außenprüfung', icon: Landmark, scope: 'self', group: 'start', order: 1, only: 'outside', when: (me) => me.auditor, component: lazy(() => import('./AuditorRoom.tsx')) },
]
