import { Building2, FileSearch, type LucideIcon } from 'lucide-react'
import type { Me } from '../context.tsx'
import type { PageDef } from '../registry.ts'
import { fits, type MenuClient, samePage, suits } from './menu.ts'

export interface Hit {
  key: string
  label: string
  note: string
  icon: LucideIcon
  href: string
  /** Set when the hit leads to another client. */
  clientId?: number
}
export type SearchClient = MenuClient & { id: number; number: number; name: string; city: string | null }

/** Where somebody is: "/m/12/bwa" is client 12 on "/bwa". */
export function placeOf(location: string): { clientId: number | null; path: string } {
  const [, id, path] = location.match(/^\/m\/(\d+)(\/.*)?$/) ?? []
  return { clientId: id ? Number(id) : null, path: path ?? '' }
}

const has = (haystack: string, words: string[]) => words.every((w) => haystack.toLowerCase().includes(w))
const nameOf = (c: SearchClient) => `${c.number} ${c.name}`

/** Clients, pages, and pages of a client: "brandt bwa". A client opens on the page that is open now. */
export function findHits({ pages, clients, me, text, location, onlyClients }: { pages: PageDef[]; clients: SearchClient[]; me: Me; text: string; location: string; onlyClients?: boolean }): Hit[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  const here = placeOf(location)
  const clientHit = (c: SearchClient): Hit => ({ key: `c${c.id}`, label: c.name, note: String(c.number), icon: Building2, href: `/m/${c.id}${here.clientId ? samePage(pages, c, here.path) : ''}`, clientId: c.id })
  const named = clients.filter((c) => c.id !== here.clientId && has(`${nameOf(c)} ${c.city ?? ''}`, words)).map(clientHit)
  if (onlyClients) return named

  const visible = pages.filter((p) => fits(p, me) && !p.path.includes(':'))
  const says = (p: PageDef, list: string[]) => has(`${p.title} ${p.words ?? ''}`, list)
  const pageHit = (p: PageDef, client?: SearchClient): Hit => ({
    key: `${client?.id ?? ''}${p.scope}${p.path}`, label: p.title, note: client?.name ?? (p.scope === 'firm' ? 'Kanzlei' : 'Persönlich'), icon: p.icon,
    href: client ? `/m/${client.id}${p.path}` : p.scope === 'self' ? `/ich${p.path}` : p.path || '/', clientId: client?.id,
  })
  const pagesOf = (c: SearchClient, list: string[]) => visible.filter((p) => p.scope === 'client' && suits(pages, p, c) && says(p, list)).map((p) => pageHit(p, c))
  const current = clients.find((c) => c.id === here.clientId)
  const result = [
    ...(current ? pagesOf(current, words) : []), ...named,
    ...visible.filter((p) => (p.scope === 'firm' ? me.kind === 'staff' : p.scope === 'self') && says(p, words)).map((p) => pageHit(p)),
    ...clients.flatMap((c) => {
      const rest = words.filter((w) => !nameOf(c).toLowerCase().includes(w))
      return rest.length === words.length || rest.length === 0 ? [] : pagesOf(c, rest)
    }),
  ]
  const found = result.filter((h, i) => result.findIndex((o) => o.key === h.key) === i).slice(0, 40)
  const wanted = text.trim()
  if (me.kind === 'staff' && wanted.length > 1) found.push({ key: 'documents', label: `„${wanted}“ in allen Dokumenten suchen`, note: 'Dokumente', icon: FileSearch, href: `/dokumente?suche=${encodeURIComponent(wanted)}` })
  return found
}
