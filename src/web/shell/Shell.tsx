import { type ReactNode, Suspense, useContext, useEffect, useRef, useState } from 'react'
import { ChevronDown, Menu as MenuIcon } from 'lucide-react'
import { Link, Redirect, Route, Switch, useLocation, useParams } from 'wouter'
import { formatMonth, monthNames } from '~/core/dates.ts'
import { api, useUnreadable } from '../api.ts'
import { ClientContext, ClientProvider, useCan, useClient, useMe, usePeriod } from '../context.tsx'
import { Button, Callout, cx, Empty, Menu, Spinner } from '../kit/index.ts'
import { useRememberedClient, useSending } from '../lib/offline.ts'
import { usePush } from '../lib/push.ts'
import { HelpButton, HelpPanel, useHelpKey } from '../pages/assistant/HelpPanel.tsx'
import { type Bar, cards, type PageDef, pages } from '../registry.ts'
import { Boundary } from './Boundary.tsx'
import { fits, pageAt, suits, tabsFor } from './menu.ts'
import { Palette } from './Palette.tsx'
import { ClientHead, SideBar, TabBar } from './SideBar.tsx'

export function useVisiblePages(scope: PageDef['scope']): PageDef[] {
  const me = useMe()
  const client = useContext(ClientContext)?.client
  return pages.filter((p) => p.scope === scope && fits(p, me) && (!p.forms || (client && p.forms.includes(client.legalForm)))).map((p) => (client && !suits(pages, p, client) ? { ...p, hidden: true } : p))
}

export function Shell() {
  const me = useMe()
  useSending(me)
  usePush(me.id)
  const [searching, setSearching] = useState<false | 'all' | 'clients'>(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') (e.preventDefault(), setSearching('all'))
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  useHelpKey()
  const openSearch = () => setSearching('all')
  return (
    <>
      <Switch>
        <Route path="/m/:clientId" nest>{() => <ClientArea onSearch={openSearch} onSwitch={() => setSearching('clients')} />}</Route>
        <Route path="/ich" nest>{() => <Area scope="self" base="/ich" onSearch={openSearch} />}</Route>
        <Route>{() => (me.kind === 'employee' ? <Redirect to="/ich" /> : me.kind === 'client' ? <OutsideStart /> : <Area scope="firm" base="" onSearch={openSearch} />)}</Route>
      </Switch>
      {searching && <Palette key={searching} onlyClients={searching === 'clients'} onClose={() => setSearching(false)} />}
    </>
  )
}

/** A Mandant lands in their company; with several they pick one. */
function OutsideStart() {
  const me = useMe()
  const list = api.clients.list.use()
  if (!list.data) return <Spinner />
  if (list.data.length === 1) return <Redirect to={`/m/${list.data[0]!.id}`} />
  if (me.auditor && list.data.length === 0) return <Redirect to="/ich/pruefung" />
  return (
    <main className="max-w-[560px] mx-auto px-5 py-14">
      <h1 className="text-2xl font-semibold mb-4">Ihre Unternehmen</h1>
      <div className="grid gap-2">{list.data.map((c) => <Link key={c.id} href={`/m/${c.id}`} className="block bg-surface border border-line rounded-lg px-4 py-3 hover:border-line-strong font-medium">{c.name}</Link>)}</div>
    </main>
  )
}

function ClientArea({ onSearch, onSwitch }: { onSearch: () => void; onSwitch: () => void }) {
  const { clientId } = useParams<{ clientId: string }>()
  const client = api.clients.get.use({ clientId: Number(clientId) }, { keepPrevious: false })
  useRememberedClient(useMe(), client.data)
  if (client.error) return <Empty title={client.error.message} action={<Button href="~/">Zur Übersicht</Button>} />
  if (!client.data) return <Spinner />
  return (
    <ClientProvider key={client.data.id} client={client.data}>
      <Area scope="client" base={`/m/${client.data.id}`} onSearch={onSearch} head={<ClientHead onSwitch={onSwitch} />} />
    </ClientProvider>
  )
}

function Area({ scope, base, onSearch, head }: { scope: PageDef['scope']; base: string; onSearch: () => void; head?: ReactNode }) {
  const me = useMe()
  const client = useContext(ClientContext)?.client
  const list = useVisiblePages(scope)
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLElement>(null)
  const [location] = useLocation()
  useEffect(() => setOpen(false), [location])
  useEffect(() => {
    if (!open) return
    menu.current!.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [open])
  const { bar = 'month' } = pageAt(list, location) ?? {}
  const shown: Bar = !client ? 'none' : typeof bar === 'function' ? bar(client) : bar
  // "Mehr" sits at the right edge of the bar below, so the menu comes from there.
  const more = tabsFor(list, me.kind).length > 0
  return (
    <div className="h-dvh flex">
      <aside ref={menu} tabIndex={-1} className={cx('no-print outline-none w-[236px] shrink-0 border-line bg-bg flex flex-col md:border-r max-md:fixed max-md:inset-y-0 max-md:z-40 max-md:w-[min(300px,85vw)] max-md:transition-[translate,visibility]', more ? 'max-md:right-0 max-md:border-l' : 'max-md:left-0 max-md:border-r', !open && (more ? 'max-md:translate-x-full max-md:invisible' : 'max-md:-translate-x-full max-md:invisible'))}>
        <SideBar pages={list} scope={scope} base={base} onSearch={onSearch} head={head} />
      </aside>
      {open && <button type="button" aria-label="Menü schließen" className="md:hidden fixed inset-0 z-30 bg-text/20" onClick={() => setOpen(false)} />}
      <div className="flex-1 min-w-0 flex flex-col">
        <div className={cx('no-print h-12 shrink-0 border-b border-line flex items-center gap-2 px-3 md:px-7', shown === 'none' && 'md:hidden')}>
          {!more && <Button look="quiet" icon={MenuIcon} aria-label="Menü" className="md:hidden" onClick={() => setOpen(true)} />}
          {shown === 'none' ? <span className={cx('min-w-0 truncate font-semibold', more && 'px-1')}>{client?.name ?? me.firm.name}</span> : <ClientBar months={shown === 'month'} />}
          <HelpButton className="md:hidden ml-auto" />
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto">
          <Unreadable />
          <Boundary at={location}><Suspense fallback={<Spinner />}>
            <Switch>
              {list.map((p) => <Route key={p.path} path={scope === 'firm' && p.path === '' ? '/' : p.path || '/'}>{() => <Guard page={p} />}</Route>)}
              <Route>{() => <Empty title="Diese Seite gibt es nicht." action={<Button href="/">Zur Übersicht</Button>} />}</Route>
            </Switch>
          </Suspense></Boundary>
        </div>
        <TabBar pages={list} base={base} onMore={() => setOpen(true)} />
      </div>
      <HelpPanel base={base} />
    </div>
  )
}

/** What the page had to leave out, because the row in the database is broken. */
function Unreadable() {
  const entries = useUnreadable()
  if (!entries.length) return null
  return (
    <div className="px-4 md:px-7 pt-5">
      <Callout tone="warn" title="Nicht lesbar">
        {entries.map((name) => <div key={name}>{name}</div>)}
        {entries.length === 1 ? 'Dieser Eintrag fehlt' : 'Diese Einträge fehlen'} auf der Seite und in ihren Summen. Eine ältere Datensicherung kann {entries.length === 1 ? 'ihn' : 'sie'} noch enthalten.
      </Callout>
    </div>
  )
}

function Guard({ page }: { page: PageDef }) {
  const allowed = useCan(page.permission ?? 'stammdaten:read')
  useEffect(() => void (document.title = `${page.title} · OpenKanzlei`), [page.title])
  if (page.permission && !allowed) return <Empty title="Dafür fehlt Ihnen das Recht." />
  return <page.component />
}

/** Year and month for every page that goes by them. */
function ClientBar({ months }: { months: boolean }) {
  const period = usePeriod()
  const { fiscalYears } = useClient()
  const sameYear = period.year.start.endsWith('-01-01')
  return (
    <div className="flex items-center gap-1 min-w-0">
      <Menu align="start" trigger={(p) => <button type="button" {...p} className="flex items-center gap-1 h-8 px-2 rounded-md font-semibold hover:bg-hover">{period.year.name}<ChevronDown size={14} className="text-faint" /></button>}
        items={fiscalYears.map((y) => ({ label: `${y.name}${y.status === 'closed' ? ' (abgeschlossen)' : ''}`, onSelect: () => period.set({ yearId: y.id, month: null }) }))} />
      {months && (
        <>
          <div className="flex items-center overflow-x-auto max-sm:hidden" role="radiogroup" aria-label="Zeitraum">
            <MonthButton active={period.month === null} onClick={() => period.set({ month: null })}>Jahr</MonthButton>
            {period.months.map((m) => <MonthButton key={m} active={period.month === m} label={formatMonth(m)} onClick={() => period.set({ month: m })}>{monthNames[Number(m.slice(5)) - 1]!.slice(0, 3)}{!sameYear && m.endsWith('-01') ? ` ${m.slice(2, 4)}` : ''}</MonthButton>)}
          </div>
          <select aria-label="Monat" className="control sm:hidden h-8!" value={period.month ?? ''} onChange={(e) => period.set({ month: e.target.value || null })}>
            <option value="">Ganzes Jahr</option>
            {period.months.map((m) => <option key={m} value={m}>{formatMonth(m)}</option>)}
          </select>
        </>
      )}
    </div>
  )
}
const MonthButton = ({ active, onClick, children, label }: { active: boolean; onClick: () => void; children: ReactNode; label?: string }) => (
  <button type="button" role="radio" aria-checked={active} aria-label={label} onClick={onClick} className={cx('h-7 px-2 rounded-md text-sm whitespace-nowrap', active ? 'bg-accent-soft text-accent font-medium' : 'text-muted hover:bg-hover hover:text-text')}>{children}</button>
)

/** The overview boxes of all modules. */
export function Cards({ scope }: { scope: 'client' | 'firm' }) {
  const me = useMe()
  const form = useContext(ClientContext)?.client.legalForm
  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      {cards.filter((c) => c.scope === scope && (!c.only || me.kind === 'staff') && (!c.forms || (form && c.forms.includes(form)))).map((c, i) => <CardGuard key={i} card={c} />)}
    </div>
  )
}
function CardGuard({ card }: { card: (typeof cards)[number] }) {
  const may = useCan(card.permission ?? 'stammdaten:read')
  if (card.permission && !may) return null
  return <div className={cx('min-w-0 empty:hidden', card.span === 2 && 'lg:col-span-2')}><Boundary at="" fallback={null}><Suspense fallback={null}><card.component /></Suspense></Boundary></div>
}
