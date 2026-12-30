import { expect, test } from 'bun:test'
import { join } from 'node:path'
import type { ClientInfo, Me } from '../../src/web/context.tsx'
import type { PageDef } from '../../src/web/registry.ts'
import { fits, type MenuClient, menuFor, pageAt, samePage, suits, tabsFor } from '../../src/web/shell/menu.ts'
import { findHits, type SearchClient } from '../../src/web/shell/search.ts'
import { loadPages } from '../assistant/handbookCheck.ts'

const all: PageDef[] = (await loadPages()).sort((a, b) => (a.order ?? 50) - (b.order ?? 50))
// The registry needs the build; its groups are read from the text.
const source = await Bun.file(join(import.meta.dir, '../../src/web/registry.ts')).text()
const groupsOf = (name: string) => Object.fromEntries([...source.split(`export const ${name} = {`)[1]!.split('}')[0]!.matchAll(/(\w+): '([^']*)'/g)].map((m) => [m[1]!, m[2]!]))
const [clientGroups, firmGroups] = [groupsOf('clientGroups'), groupsOf('firmGroups')]

const person = (kind: Me['kind'], extra: Partial<Me> = {}) => ({ kind, role: kind === 'staff' ? 'staff' : kind, siteAdmin: false, ...extra }) as Me
const [owner, bookkeeper] = [person('client'), person('staff')]
const gmbh: MenuClient = { legalForm: 'gmbh', vat: true }
/** What the shell hands to the menu; without the rights, which only take pages away. */
const pagesFor = (me: Me, scope: PageDef['scope'], client: MenuClient = gmbh) =>
  all.filter((p) => p.scope === scope && fits(p, me) && (scope !== 'client' || !p.forms || p.forms.includes(client.legalForm))).map((p) => (scope === 'client' && !suits(all, p, client) ? { ...p, hidden: true } : p))
const titles = (list: PageDef[]) => list.map((p) => p.title)
const owners = (path: string) => menuFor(pagesFor(owner, 'client').filter((p) => p.permission !== 'rewe:write'), clientGroups, 'client', path)

test('the owner sees ten entries, the rest stands below in its groups and none is lost', () => {
  const menu = owners('/')
  expect(titles(menu.top)).toEqual(['Übersicht', 'Belege', 'Fragen', 'Freigaben', 'Nachrichten', 'Dokumente', 'Rechnungen', 'BWA', 'Personal heute', 'Kontakt'])
  const shown = pagesFor(owner, 'client').filter((p) => !p.hidden && p.permission !== 'rewe:write')
  expect(menu.top.length + menu.groups.reduce((n, g) => n + g.pages.length, 0)).toBe(shown.length)
  expect(titles(tabsFor(pagesFor(owner, 'client'), 'client'))).toEqual(['Übersicht', 'Belege', 'Fragen', 'Nachrichten'])
  expect(tabsFor(pagesFor(bookkeeper, 'client'), 'staff')).toEqual([])
})
test('a private person has the own taxes in sight, a town its budget and its cash office', () => {
  const top = (legalForm: MenuClient['legalForm'], vat = true) => menuFor(pagesFor(owner, 'client', { legalForm, vat }), clientGroups, 'client', '/').top.map((p) => p.path)
  expect(top('privat', false)).toContain('/meine-steuern')
  expect(top('gmbh')).not.toContain('/meine-steuern')
  expect(top('kommune')).toEqual(expect.arrayContaining(['/haushalt', '/gemeindekasse']))
  expect(top('kommune')).not.toContain('/bwa')
})
test('every page of the firm and of a client has a group that exists, and an address that starts with a slash', () => {
  for (const p of all) {
    expect([p.path, p.path === '' || p.path.startsWith('/')]).toEqual([p.path, true])
    if (p.scope !== 'self') expect([p.path, p.group in (p.scope === 'client' ? clientGroups : firmGroups)]).toEqual([p.path, true])
  }
  for (const scope of ['firm', 'client'] as const) for (const g of menuFor(pagesFor(person('staff', { role: 'admin' }), scope), scope === 'firm' ? firmGroups : clientGroups, 'staff', '/').groups) expect([g.label, g.pages.length <= 11]).toEqual([g.label, true])
})
test('the menu shows where one is: one entry, also below a page, and for a page that has none', () => {
  const here = (path: string) => menuFor(pagesFor(bookkeeper, 'client'), clientGroups, 'staff', path).here?.path
  expect([here('/'), here('/belege/77'), here('/abschluss/buchungen'), here('/abschluss')]).toEqual(['', '/belege', '/abschluss/buchungen', '/abschluss'])
  expect([here('/anlagen/erfassen'), here('/gibt-es-nicht')]).toEqual(['/anlagen', undefined])
  const moving = menuFor(pagesFor(bookkeeper, 'client'), clientGroups, 'staff', '/umzug')
  expect(moving.here?.path).toBe('/umzug')
  expect(moving.groups.find((g) => g.key === 'stammdaten')!.pages).toContain(moving.here!)
  expect(menuFor(pagesFor(bookkeeper, 'client'), clientGroups, 'staff', '/').groups.flatMap((g) => g.pages.map((p) => p.path))).not.toContain('/umzug')
})
test('the page of an address, for the bar on top', () => {
  const at = (path: string) => pageAt(pagesFor(bookkeeper, 'client'), path)
  expect([at('/')?.path, at('/belege/7')?.path, at('/bescheide/neu')?.path, at('/bescheide/7')?.path]).toEqual(['', '/belege/:id', '/bescheide/neu', '/bescheide/:id'])
  expect(at('/kontakt')).toBeUndefined()
  const bar = at('/umsatzsteuer')!.bar as (c: ClientInfo) => string
  expect([bar({ vatPeriod: 'month' } as ClientInfo), bar({ vatPeriod: 'none' } as ClientInfo)]).toEqual(['year', 'month'])
})

const clients: SearchClient[] = [
  { id: 1, number: 10001, name: 'Tischlerei Brandt GmbH', city: 'Hall', ...gmbh }, { id: 2, number: 10002, name: 'Café Linde', city: 'Hall', legalForm: 'einzelunternehmen', vat: true },
  { id: 9, number: 10020, name: 'Gemeinde Auenrode', city: null, legalForm: 'kommune', vat: true }, ...Array.from({ length: 300 }, (_, i) => ({ id: 100 + i, number: 20_000 + i, name: `Mandant ${i}`, city: null, ...gmbh })),
]
const find = (text: string, location: string, me = bookkeeper, onlyClients = false) => findHits({ pages: all, clients, me, text, location, onlyClients })
test('another client opens on the same page', () => {
  const to = (location: string, text = 'linde') => find(text, location, bookkeeper, true)[0]?.href
  expect([to('/m/1/bwa'), to('/m/1'), to('/m/1/belege/77'), to('/m/1/abschluss/buchungen'), to('/m/1/op/10001')]).toEqual(['/m/2/bwa', '/m/2', '/m/2/belege', '/m/2/abschluss/buchungen', '/m/2/op'])
  // A town has no BWA in its menu.
  expect(to('/m/1/bwa', 'auenrode')).toBe('/m/9')
  expect(samePage(all, gmbh, '/haushalt')).toBe('')
  expect(find('linde', '/m/1/bwa')[0]?.href).toBe('/m/2/bwa')
  expect(find('linde susa', '/m/1/bwa').map((h) => h.href)).toContain('/m/2/susa')
  // From the firm's own pages a client opens on its overview.
  expect(find('linde', '/fristen')[0]?.href).toBe('/m/2')
})
test('the list to switch holds every client but the open one', () => {
  expect(find('', '/m/1/bwa', bookkeeper, true)).toHaveLength(clients.length - 1)
  expect(find('20299', '/m/1/bwa', bookkeeper, true).map((h) => h.label)).toEqual(['Mandant 299'])
})
test('search finds every page of the menu, and none of another side', () => {
  for (const page of pagesFor(owner, 'client').filter((p) => !p.hidden)) expect(find(page.title, '/m/1/belege', owner).map((h) => h.href), page.title).toContain(`/m/1${page.path}`)
  expect(find('kontakt', '/m/1/bwa').map((h) => h.href)).not.toContain('/m/1/kontakt')
  expect(find('protokoll', '/').map((h) => h.href)).not.toContain('/verwaltung/protokoll')
  expect(find('zugang', '/m/1', owner).map((h) => h.href)).toContain('/ich/zugang')
})
