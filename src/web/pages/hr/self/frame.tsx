import { type ReactNode, useState } from 'react'
import { CalendarDays, Clock, House, type LucideIcon, Plane, Wallet } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { api } from '../../../api.ts'
import { cx, Page, Select } from '../../../kit/index.ts'

const tabs: { href: string; label: string; icon: LucideIcon }[] = [
  { href: '/', label: 'Start', icon: House }, { href: '/urlaub', label: 'Urlaub', icon: CalendarDays }, { href: '/zeiten', label: 'Zeiten', icon: Clock }, { href: '/reisen', label: 'Reisen', icon: Plane }, { href: '/lohn', label: 'Lohn', icon: Wallet },
]

/** Somebody with two employers picks one; the choice stays on this device. */
export function useJob() {
  const jobs = api.hr.myJobs.use()
  const [chosen, setChosen] = useState(() => Number(localStorage.getItem('job')) || undefined)
  const list = jobs.data ?? []
  const job = list.length > 1 ? (list.find((j) => j.id === chosen)?.id ?? list[0]!.id) : undefined
  return { /** Only with several jobs; the server takes the one otherwise. */ job, id: job ?? list[0]?.id ?? 0, list, choose: (id: number) => (localStorage.setItem('job', String(id)), setChosen(id)) }
}

/** Page of the self-service with the tab bar on phones. */
export function SelfPage({ title, hint, actions, jobs, children }: { title: ReactNode; hint?: ReactNode; actions?: ReactNode; jobs: ReturnType<typeof useJob>; children: ReactNode }) {
  const [location] = useLocation()
  return (
    <>
      <div className="max-md:pb-16">
        <Page narrow title={title} hint={hint} actions={<>{jobs.list.length > 1 && <Select aria-label="Arbeitgeber" className="w-auto!" value={jobs.job} onChange={jobs.choose} options={jobs.list.map((j) => ({ value: j.id, label: j.employer }))} />}{actions}</>}>{children}</Page>
      </div>
      <nav aria-label="Bereiche" className="md:hidden no-print fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]">
        {tabs.map((t) => {
          const active = location === t.href
          return <Link key={t.href} href={t.href} aria-current={active ? 'page' : undefined} className={cx('flex flex-col items-center gap-0.5 pt-2 pb-1.5 text-xs', active ? 'text-accent font-medium' : 'text-muted')}><t.icon size={21} strokeWidth={1.8} />{t.label}</Link>
        })}
      </nav>
    </>
  )
}
