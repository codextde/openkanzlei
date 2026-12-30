import type { LucideIcon } from 'lucide-react'
import type { ComponentType, LazyExoticComponent } from 'react'
import type { LegalForm, Permission } from '~/server/module.ts'
import type { ClientInfo, Me } from './context.tsx'
import type { MenuClient } from './shell/menu.ts'

/** Sections of the side bar, in the order of the work: the month, the people, the year, the rest. */
export const clientGroups = {
  start: '',
  belege: 'Belege und Dokumente',
  rewe: 'Buchführung',
  kommunal: 'Kommunal',
  zahlung: 'Bank und Zahlungen',
  auswertung: 'Auswertungen',
  lohn: 'Lohn',
  personal: 'Personal',
  abschluss: 'Abschluss',
  steuern: 'Steuern',
  auftrag: 'Rechnungen',
  beratung: 'Beratung',
  stammdaten: 'Mandant',
} as const
export const firmGroups = {
  start: '',
  arbeit: 'Termine und Arbeit',
  monat: 'Jeden Monat',
  jahr: 'Jedes Jahr',
  kanzlei: 'Kanzlei',
  recht: 'Rechtsberatung',
  verwaltung: 'Verwaltung',
} as const

/** What the bar on top offers: year and months, only the year, or nothing because the page does not go by it. */
export type Bar = 'month' | 'year' | 'none'
interface Base {
  permission?: Permission
  order?: number
  /** Only for clients of these legal forms. */
  forms?: LegalForm[]
}
export interface PageDef extends Base {
  /** Pages that this one stands in for: they leave the menu of the clients in `forms`. */
  replaces?: string[]
  /** Below /m/:clientId for scope client, below / for firm, below /ich for personal. */
  path: '' | `/${string}`
  title: string
  icon: LucideIcon
  scope: 'client' | 'firm' | 'self'
  group: keyof typeof clientGroups | keyof typeof firmGroups
  component: LazyExoticComponent<ComponentType> | ComponentType
  /** Reachable by link and search, not in the side bar. */
  hidden?: boolean
  /** Other words people search for. */
  words?: string
  /** Further condition on the client: without it the page leaves the menu, a link still opens it. */
  concerns?: (client: MenuClient) => boolean
  /** "month" when missing. Only for pages of a client. */
  bar?: Bar | ((client: ClientInfo) => Bar)
  /** Who sees it; everybody with the right when missing. `admin` runs the whole firm, `siteAdmin` that or one site. */
  only?: 'staff' | 'admin' | 'siteAdmin' | 'employee' | 'outside'
  /** Further condition, e.g. a part of the firm that is switched off. */
  when?: (me: Me) => boolean
}
/** A box on the overview of a client or of the firm. */
export interface CardDef extends Base {
  scope: 'client' | 'firm'
  /** Columns out of 2. */
  span?: 1 | 2
  component: ComponentType
  only?: 'staff'
}
interface PageModule {
  pages: PageDef[]
  cards?: CardDef[]
}

const found = import.meta.glob<PageModule>('./pages/*/index.tsx', { eager: true })
const byOrder = <T extends Base>(a: T, b: T) => (a.order ?? 50) - (b.order ?? 50)
export const pages: PageDef[] = Object.values(found).flatMap((m) => m.pages).sort(byOrder)
export const cards: CardDef[] = Object.values(found).flatMap((m) => m.cards ?? []).sort(byOrder)
