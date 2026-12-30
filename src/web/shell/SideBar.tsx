import { type ReactNode, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, Ellipsis, LogOut, type LucideIcon, Monitor, Moon, Search, Sun, UserRound } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { api, queryClient } from '../api.ts'
import { useClient, useMe, useRights } from '../context.tsx'
import { Button, confirm, cx, Menu } from '../kit/index.ts'
import { forget, receiptsOf } from '../lib/offline.ts'
import { HelpButton } from '../pages/assistant/HelpPanel.tsx'
import { clientGroups, firmGroups, type PageDef } from '../registry.ts'
import { menuFor, tabsFor } from './menu.ts'
import { applyTheme, getTheme, type Theme } from './theme.ts'
import { useWaiting } from './waiting.ts'

interface BarProps {
  pages: PageDef[]
  scope: PageDef['scope']
  base: string
}

export function SideBar({ pages, scope, base, onSearch, head }: BarProps & { onSearch: () => void; head?: ReactNode }) {
  const me = useMe()
  const may = useRights()
  const waiting = useWaiting()
  const [location] = useLocation()
  const { top, groups, here } = menuFor(pages.filter((p) => !p.permission || may(p.permission)), scope === 'client' ? clientGroups : firmGroups, me.kind, location)
  const link = (page: PageDef) => <NavLink key={page.path} page={page} base={base} active={page === here} count={waiting[page.path]} />
  const rest = groups.map((g) => <Group key={g.key} name={g.key} label={g.label} here={g.pages.includes(here!)} atFirst={openAtFirst.has(g.key)}>{g.pages.map(link)}</Group>)
  const mac = /Mac|iPhone|iPad/.test(navigator.platform)
  return (
    <>
      <div className="px-3 pt-3 pb-2 grid grid-cols-1 gap-2">
        {head ?? (
          <div className="flex items-center gap-2.5 px-1.5 h-9 font-semibold">
            <img src="/icon.svg" alt="" className="size-6" />
            <span className="min-w-0 leading-tight"><span className="block truncate">{me.firm.name}</span>{me.site && <span className="block truncate text-xs font-normal text-muted">{me.site}</span>}</span>
          </div>
        )}
        <button type="button" onClick={onSearch} className="flex items-center gap-2 h-8 pointer-coarse:h-10 px-2.5 rounded-md border border-line-strong bg-surface text-muted">
          <Search size={15} />
          <span className="flex-1 text-left">Suchen</span>
          <span className="text-xs text-faint pointer-coarse:hidden">{mac ? '⌘K' : 'Strg K'}</span>
        </button>
      </div>
      <nav aria-label="Menü" className="flex-1 overflow-y-auto px-3 pb-3">
        {top.map(link)}
        <div className={cx(top.length > 0 && 'mt-2')}>
          {scope === 'client' && me.kind === 'client' ? rest.length > 0 && <Group name="alle" label="Alle Bereiche" here={here !== undefined && !top.includes(here)}>{rest}</Group> : rest}
        </div>
      </nav>
      <div className="border-t border-line p-2 flex items-center gap-1"><div className="flex-1 min-w-0"><AccountMenu /></div><HelpButton className="max-md:hidden px-2!" /></div>
    </>
  )
}

/** Groups that are open until somebody folds them. */
const openAtFirst = new Set(['arbeit', 'monat'])

/** A part of the menu that folds. The one with the open page unfolds by itself. */
function Group({ name, label, here, atFirst = false, children }: { name: string; label: string; here: boolean; atFirst?: boolean; children: ReactNode }) {
  const key = `menu:${name}`
  const [kept, setKept] = useState(() => localStorage.getItem(key))
  const [folded, setFolded] = useState(false)
  useEffect(() => setFolded(false), [here])
  if (!label) return children
  const open = here ? !folded : kept ? kept === 'open' : atFirst
  const toggle = () => {
    const next = open ? 'closed' : 'open'
    localStorage.setItem(key, next)
    setKept(next)
    setFolded(open)
  }
  return (
    <section className={open ? 'mt-3' : 'mt-0.5'}>
      <button type="button" aria-expanded={open} onClick={toggle} className="w-full flex items-center justify-between h-7 pointer-coarse:h-10 px-2.5 rounded-md text-sm font-medium text-muted hover:text-text">
        {label}
        <ChevronDown size={14} className={cx('text-faint transition-transform', !open && '-rotate-90')} />
      </button>
      {open && children}
    </section>
  )
}

const Count = ({ value, className }: { value: number | undefined; className?: string }) => (value ? <span className={cx('min-w-[18px] h-[18px] px-1 rounded-full bg-accent text-on-accent text-xs leading-[18px] text-center font-medium tabular-nums', className)}>{value > 99 ? '99+' : value}</span> : null)

function NavLink({ page, base, active, count }: { page: PageDef; base: string; active: boolean; count?: number }) {
  const link = useRef<HTMLAnchorElement>(null)
  useEffect(() => void (active && link.current?.scrollIntoView({ block: 'nearest' })), [active])
  return (
    <Link ref={link} href={`~${base}${page.path || (base ? '' : '/')}`} aria-current={active ? 'page' : undefined} className={cx('scroll-my-10 flex items-center gap-2.5 min-h-[30px] py-1 pointer-coarse:min-h-10 px-2.5 rounded-md', active ? 'bg-accent-soft text-accent font-medium' : 'text-text hover:bg-hover')}>
      <page.icon size={16} strokeWidth={1.8} className={cx('shrink-0', !active && 'text-muted')} />
      <span className="min-w-0 flex-1 leading-[18px]">{page.title}</span>
      <Count value={count} />
    </Link>
  )
}

/** The main pages at the thumb, for the people of a client. */
export function TabBar({ pages, base, onMore }: Omit<BarProps, 'scope'> & { onMore: () => void }) {
  const me = useMe()
  const may = useRights()
  const waiting = useWaiting()
  const [location] = useLocation()
  const allowed = pages.filter((p) => !p.permission || may(p.permission))
  const tabs = tabsFor(allowed, me.kind)
  if (tabs.length === 0) return null
  const here = menuFor(allowed, {}, me.kind, location).here
  const look = (active: boolean) => cx('relative flex-1 min-w-0 flex flex-col items-center gap-0.5 pt-2 pb-1.5 text-xs', active ? 'text-accent font-medium' : 'text-muted')
  return (
    <nav aria-label="Bereiche" className="md:hidden no-print shrink-0 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]">
      {tabs.map((p) => (
        <Link key={p.path} href={`~${base}${p.path}`} aria-current={p === here ? 'page' : undefined} className={look(p === here)}>
          <p.icon size={21} strokeWidth={1.8} />
          <span className="max-w-full truncate px-1">{p.title}</span>
          <Count value={waiting[p.path]} className="absolute top-1 left-1/2 ml-1.5" />
        </Link>
      ))}
      <button type="button" onClick={onMore} className={look(!tabs.includes(here!))}><Ellipsis size={21} strokeWidth={1.8} />Mehr</button>
    </nav>
  )
}

/** Name of the client; a click leads to another one, on the same page. */
export function ClientHead({ onSwitch }: { onSwitch: () => void }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const many = (api.clients.list.use().data?.length ?? 0) > 1
  const name = (
    <span className="min-w-0 flex-1">
      <span className="block font-semibold truncate leading-tight">{client.name}</span>
      <span className="block text-xs text-muted leading-tight">{client.number}</span>
    </span>
  )
  return (
    <div className="flex items-center gap-1">
      {staff && <Button look="quiet" size="sm" icon={ChevronLeft} aria-label="Zurück zur Kanzlei" href="~/" />}
      {many ? (
        <button type="button" aria-haspopup="dialog" title="Mandant wechseln" onClick={onSwitch} className="flex-1 min-w-0 flex items-center gap-1 px-1.5 h-10 rounded-md hover:bg-hover text-left">
          {name}
          <ChevronDown size={14} className="text-faint shrink-0" />
        </button>
      ) : <div className="flex-1 min-w-0 flex items-center px-1.5 h-10">{name}</div>}
    </div>
  )
}

const themes: Record<Theme, { label: string; icon: LucideIcon; next: Theme }> = {
  auto: { label: 'Darstellung: wie das System', icon: Monitor, next: 'light' },
  light: { label: 'Darstellung: hell', icon: Sun, next: 'dark' },
  dark: { label: 'Darstellung: dunkel', icon: Moon, next: 'auto' },
}
function AccountMenu() {
  const me = useMe()
  const [theme, setTheme] = useState(getTheme)
  const logout = api.system.logout.useMutation({ onSuccess: () => (void forget(), history.replaceState(null, '', '/'), void queryClient.resetQueries()) })
  const signOut = async () => {
    const waiting = (await receiptsOf(me.id).catch(() => [])).filter((r) => !r.refused).length
    const text = 'Was noch auf diesem Gerät wartet, wird hochgeladen, wenn Sie sich hier wieder anmelden. Andere sehen es in OpenKanzlei nicht.'
    if (waiting === 0 || (await confirm({ title: waiting === 1 ? 'Ein Beleg ist noch nicht hochgeladen' : `${waiting} Belege sind noch nicht hochgeladen`, text, action: 'Abmelden' }))) logout.mutate({})
  }
  return (
    <Menu align="start" trigger={(p) => (
      <button type="button" {...p} className="w-full flex items-center gap-2.5 h-9 px-2 rounded-md hover:bg-hover text-left">
        <span className="grid place-items-center size-6 rounded-full bg-accent-soft text-accent text-xs font-semibold">{me.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('')}</span>
        <span className="truncate">{me.name}</span>
      </button>
    )} items={[
      { label: 'Mein Zugang', icon: UserRound, href: '/ich/zugang' },
      { ...themes[theme], onSelect: () => (applyTheme(themes[theme].next), setTheme(themes[theme].next)) },
      { label: 'Abmelden', icon: LogOut, onSelect: () => void signOut() },
    ]} />
  )
}
