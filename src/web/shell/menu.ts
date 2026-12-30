import type { LegalForm } from '~/server/module.ts'
import type { Me } from '../context.tsx'
import type { PageDef } from '../registry.ts'

/** What the menu of a client goes by. */
export type MenuClient = { legalForm: LegalForm; vat: boolean }
type Person = Pick<Me, 'kind' | 'role' | 'siteAdmin'>

/** What somebody opens every day stays in sight, in this order. Everything else stands below in its group. */
const daily: Record<'client' | 'staff', PageDef['path'][]> = {
  client: ['', '/meine-steuern', '/belege', '/anfragen', '/freigaben', '/nachrichten', '/austausch', '/rechnungen', '/buchen', '/bwa', '/haushalt', '/gemeindekasse', '/personal', '/kontakt'],
  staff: ['', '/belege', '/buchen', '/bank', '/op', '/journal', '/konten', '/haushalt', '/gemeindekasse', '/bwa', '/susa', '/umsatzsteuer', '/lohn', '/anfragen'],
}
/** The bar at the bottom of a phone, for the people of a client; "Mehr" stands behind these. */
const onPhone: PageDef['path'][] = ['', '/belege', '/anfragen', '/nachrichten']

/** May this person open the page at all? */
export function fits(page: Pick<PageDef, 'only' | 'when'>, me: Me): boolean {
  if (page.when && !page.when(me)) return false
  return !page.only || roles[page.only](me)
}
const roles: Record<NonNullable<PageDef['only']>, (me: Person) => boolean> = {
  staff: (me) => me.kind === 'staff',
  admin: (me) => me.role === 'admin',
  siteAdmin: (me) => me.role === 'admin' || me.siteAdmin,
  employee: (me) => me.kind === 'employee',
  outside: (me) => me.kind === 'client',
}
/** Does this client see the page in its menu? */
export const suits = (all: PageDef[], page: PageDef, client: MenuClient): boolean =>
  (!page.forms || page.forms.includes(client.legalForm)) && (page.concerns?.(client) ?? true) && !all.some((p) => p.replaces?.includes(page.path) && p.forms?.includes(client.legalForm))

/** `path` is the page itself or something below it. */
const under = (path: string, page: PageDef['path']) => (page === '' ? path === '/' || path === '' : path === page || path.startsWith(`${page}/`))
const nearest = (list: PageDef[], path: string) => list.filter((p) => under(path, p.path)).sort((a, b) => b.path.length - a.path.length)[0]

/** The page an address opens: /belege/7 is /belege/:id. */
export function pageAt(list: PageDef[], path: string): PageDef | undefined {
  const parts = path.split('/').filter(Boolean)
  const found = list.filter((p) => {
    const own = p.path.split('/').filter(Boolean)
    return own.length === parts.length && own.every((s, i) => s.startsWith(':') || s === parts[i])
  })
  return found.find((p) => !p.path.includes(':')) ?? found[0]
}

/** The same page at another client. One receipt or account belongs to one client only, so there its list opens. */
export const samePage = (all: PageDef[], client: MenuClient, path: string): string =>
  nearest(all.filter((p) => p.scope === 'client' && !p.path.includes(':') && suits(all, p, client)), path)?.path ?? ''

export interface MenuGroup {
  key: string
  label: string
  pages: PageDef[]
}
export interface MenuView {
  top: PageDef[]
  groups: MenuGroup[]
  /** The entry of the open page, or of the page it belongs to. */
  here: PageDef | undefined
}
/** The side bar for the pages a person may see. A page without an entry gets one for as long as it is open, unless it belongs to one. */
export function menuFor(pages: PageDef[], groups: Record<string, string>, kind: Me['kind'], path: string): MenuView {
  const usual = pages.filter((p) => !p.hidden)
  const open = nearest(usual, path) ? undefined : pageAt(pages, path)
  const shown = open && !open.path.includes(':') ? pages.filter((p) => !p.hidden || p === open) : usual
  const order = pages[0]?.scope === 'client' && kind !== 'employee' ? daily[kind] : []
  const top = order.flatMap((d) => shown.filter((p) => p.path === d))
  const rest = shown.filter((p) => !top.includes(p))
  const all = Object.entries(groups).map(([key, label]) => ({ key, label, pages: rest.filter((p) => p.group === key) })).filter((g) => g.pages.length > 0)
  return { top, groups: all, here: nearest(shown, path) }
}

/** Entries of the bar at the bottom of a phone; none for the firm, which has the menu. */
export const tabsFor = (pages: PageDef[], kind: Me['kind']): PageDef[] =>
  kind === 'client' && pages[0]?.scope === 'client' ? onPhone.flatMap((path) => pages.filter((p) => p.path === path && !p.hidden)) : []
