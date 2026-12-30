import { BookOpenText, CalendarDays, Coins, Gavel, Landmark, Scale, Settings2 } from 'lucide-react'
import { lazy } from 'react'
import type { Me } from '../../context.tsx'
import type { CardDef, PageDef } from '../../registry.ts'

const on = (me: Me) => me.legal
/** Statutes and decisions are for every firm, with or without files of its own. */
const library = { scope: 'firm', group: 'kanzlei', only: 'staff', title: 'Gesetze und Urteile', icon: BookOpenText, order: 61 } as const
const base = { scope: 'firm', group: 'recht', permission: 'kanzlei:read', only: 'staff', when: on } as const

export const pages: PageDef[] = [
  { ...base, path: '/akten', title: 'Akten', icon: Scale, order: 1, words: 'Mandat Rechtsanwalt Gegner Aktenzeichen Kollision Interessenkonflikt Prozess beA', component: lazy(() => import('./Matters.tsx')) },
  { ...base, path: '/akten/:id', title: 'Akte', icon: Scale, hidden: true, component: lazy(() => import('./Matter.tsx')) },
  { ...base, path: '/gerichtstermine', title: 'Termine und Fristen', icon: CalendarDays, order: 2, words: 'Terminkalender Verhandlung Notfrist Gericht Berufung', component: lazy(() => import('./Calendar.tsx')) },
  { ...base, path: '/kostenrisiko', title: 'Gebühren und Risiko', icon: Coins, order: 3, words: 'RVG GKG Streitwert Kostenrisiko Prozesskosten Anwaltsgebühren Gerichtskosten', component: lazy(() => import('./Costs.tsx')) },
  { ...base, path: '/fremdgeld', title: 'Fremdgeld', icon: Landmark, order: 4, words: 'Anderkonto Mandantengeld', component: lazy(() => import('./ClientMoney.tsx')) },
  { ...base, path: '/forderungen', title: 'Forderungen', icon: Gavel, order: 5, words: 'Inkasso Mahnbescheid Zwangsvollstreckung Verjährung Ratenzahlung Zinsen', component: lazy(() => import('./Claims.tsx')) },
  { ...library, path: '/gesetze', words: 'Paragraf Paragraph Gesetzestext Rechtsprechung Entscheidung BFH BGH Aktenzeichen Recherche UStG BGB HGB AO EStG', component: lazy(() => import('./Library.tsx')) },
  { ...library, path: '/gesetze/:slug', title: 'Gesetz', hidden: true, component: lazy(() => import('./Law.tsx')) },
  { ...library, path: '/gesetze/:slug/:path', title: 'Vorschrift', hidden: true, component: lazy(() => import('./Law.tsx')) },
  { ...library, path: '/urteile/:id', title: 'Entscheidung', hidden: true, component: lazy(() => import('./Rulings.tsx')) },
  { scope: 'firm', group: 'verwaltung', only: 'admin', path: '/verwaltung/rechtsberatung', title: 'Rechtsberatung', icon: Settings2, order: 30, words: 'Rechtsanwalt Akten einschalten Aktenzeichen Anderkonto', component: lazy(() => import('./LegalSettings.tsx')) },
]
export const cards: CardDef[] = []
