import { type ReactNode, useMemo, useState } from 'react'
import { CalendarPlus, CalendarSync, ChevronLeft, ChevronRight, ListChecks, Plus, Printer } from 'lucide-react'
import { addDays, addMonths, endOfMonth, formatDate, formatMonth, startOfMonth, today, weekday } from '~/core/dates.ts'
import { deadlineKinds } from '~/server/modules/practice/kinds.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, cx, Empty, Menu, Page, SearchInput, Segmented, Select, Spacer, Spinner, Tabs, Toolbar } from '../../kit/index.ts'
import { DeadlineForm, DeadlineSheet } from './DeadlineSheet.tsx'
import { ClientName, PersonFilter, relative, useParam, usePerson, useStaff, weekdays } from './parts.tsx'
import { CalendarDialog } from './CalendarDialog.tsx'
import { PlanDialog } from './PlanDialog.tsx'
import { Returns } from './Returns.tsx'

type Row = Out<'practice', 'deadlines'>[number]
type Grouping = 'day' | 'week' | 'person' | 'client' | 'month'

function groupOf(row: Row, by: Grouping): [key: string, label: ReactNode] {
  if (by === 'person') return [row.userName ?? '~', row.userName ?? 'Niemandem zugewiesen']
  if (by === 'client') return [String(row.clientNumber ?? 0).padStart(9, '0'), row.clientName ?? 'Kanzlei']
  if (row.due < today()) return ['0', 'Überfällig']
  if (by === 'day') return [row.due, `${weekdays[weekday(row.due) - 1]}, ${formatDate(row.due)}${row.due === today() ? ' (heute)' : ''}`]
  const monday = addDays(row.due, 1 - weekday(row.due))
  return [monday, `${formatDate(monday).slice(0, 6)} bis ${formatDate(addDays(monday, 6))}${monday <= today() ? ' (diese Woche)' : ''}`]
}

export default function Deadlines() {
  const mayWrite = useCan('kanzlei:write')
  const person = usePerson('deadlines')
  const [open, setOpen] = useParam('id')
  const [tab, setTab] = useState<'open' | 'returns' | 'check' | 'done' | 'void'>('open')
  const [by, setBy] = useState<Grouping>('day')
  const [span, setSpan] = useState<'30' | '90' | 'all'>('30')
  const [kind, setKind] = useState<string>('')
  const [search, setSearch] = useState('')
  const [month, setMonth] = useState(today().slice(0, 7))
  const [picked, setPicked] = useState(new Set<number>())
  const [adding, setAdding] = useState(false)
  const [planning, setPlanning] = useState(false)
  const [sharing, setSharing] = useState(false)
  const counts = api.practice.deadlineCounts.use({ userId: person.userId })
  const list = api.practice.deadlines.use({
    userId: person.userId, state: tab === 'check' || tab === 'returns' ? 'open' : tab, kind: (kind || undefined) as keyof typeof deadlineKinds | undefined,
    ...(tab !== 'open' ? {} : by === 'month' ? { from: startOfMonth(`${month}-01`), to: endOfMonth(`${month}-01`) } : span === 'all' ? {} : { to: addDays(today(), Number(span)) }),
  })
  const finish = api.practice.completeDeadlines.useMutation({ success: (o, i) => (o.waiting ? `Erledigt. ${o.waiting === 1 ? 'Eine Frist wartet' : `${o.waiting} Fristen warten`} auf die zweite Prüfung.` : i.ids.length === 1 ? 'Frist erledigt.' : `${i.ids.length} Fristen erledigt.`), onSuccess: () => setPicked(new Set()) })

  const staff = useStaff()
  const assign = api.practice.assignDeadlines.useMutation({ success: 'Zugewiesen.', onSuccess: () => setPicked(new Set()) })

  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return (list.data ?? []).filter((r) => (tab === 'check' ? r.status === 'check' : tab !== 'open' || r.status === 'open') && words.every((w) => `${r.title} ${r.clientName ?? 'kanzlei'} ${r.clientNumber ?? ''}`.toLowerCase().includes(w)))
  }, [list.data, tab, search])
  const groups = useMemo(() => {
    const map = new Map<string, { label: ReactNode; rows: Row[] }>()
    for (const row of rows) {
      const [key, label] = tab === 'open' || by === 'person' || by === 'client' ? groupOf(row, by) : [row.due.slice(0, 7), formatMonth(row.due)]
      if (!map.has(key)) map.set(key, { label, rows: [] })
      map.get(key)!.rows.push(row)
    }
    const sorted = [...map].sort(([a], [b]) => a.localeCompare(b, 'de'))
    return tab === 'done' || tab === 'void' ? sorted.reverse() : sorted
  }, [rows, by, tab])
  const c = counts.data

  return (
    <Page title="Fristen" hint={c && `${c.today} heute, ${c.notice} in der Vorfrist, ${c.week} in den nächsten sieben Tagen`}
      actions={<>
        <Menu trigger={(p) => <Button {...p} icon={Printer}>Drucken</Button>} items={[{ label: 'Tagesliste für heute', href: fileUrl(`/practice/deadlines/day.pdf${person.userId ? `?userId=${person.userId}` : ''}`) }, { label: 'Tagesliste für morgen', href: fileUrl(`/practice/deadlines/day.pdf?day=${addDays(today(), 1)}`) }, { label: `Fristenbuch ${today().slice(0, 4)}`, href: fileUrl(`/practice/deadlines/book.pdf?from=${today().slice(0, 4)}-01-01&to=${today().slice(0, 4)}-12-31`) }]} />
        <Button icon={CalendarSync} onClick={() => setSharing(true)}>Kalender</Button>
        {mayWrite && <Button icon={CalendarPlus} onClick={() => setPlanning(true)}>Jahr anlegen</Button>}
        {mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Frist eintragen</Button>}
      </>}>
      {c && c.overdue > 0 && tab === 'open' && <Callout tone="bad" title={c.overdue === 1 ? 'Eine Frist ist überfällig.' : `${c.overdue} Fristen sind überfällig.`}>Erledigen, verlängern oder mit Grund streichen.</Callout>}
      <Tabs value={tab} onChange={(t) => (setTab(t), setPicked(new Set()))} items={[{ value: 'open', label: 'Offen' }, { value: 'returns', label: 'Erklärungsfristen' }, { value: 'check', label: 'Zweite Prüfung', count: c?.check }, { value: 'done', label: 'Erledigt' }, { value: 'void', label: 'Gestrichen' }]} />
      {tab === 'returns' ? <Returns onOpen={(id) => setOpen(String(id))} onPlan={() => setPlanning(true)} /> : <>
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Mandant oder Frist" className="w-56!" />
        <PersonFilter {...person} />
        <Select aria-label="Art" className="w-44!" value={kind} onChange={setKind} options={deadlineKinds} empty="Alle Arten" />
        <Spacer />
        {tab === 'open' && by !== 'month' && <Select aria-label="Zeitraum" className="w-40!" value={span} onChange={setSpan} options={[{ value: '30', label: 'Nächste 30 Tage' }, { value: '90', label: 'Nächste 90 Tage' }, { value: 'all', label: 'Alle' }]} />}
        {tab === 'open' && <Segmented label="Ordnen nach" value={by} onChange={setBy} items={[{ value: 'day', label: 'Tag' }, { value: 'week', label: 'Woche' }, { value: 'month', label: 'Monat' }, { value: 'person', label: 'Person' }, { value: 'client', label: 'Mandant' }]} />}
      </Toolbar>

      {!list.data ? <Spinner /> : by === 'month' && tab === 'open' ? <MonthView month={month} setMonth={setMonth} rows={rows} onOpen={(id) => setOpen(String(id))} /> : (
        <Card flush className="overflow-hidden">
          {rows.length === 0 ? (
            <Empty icon={ListChecks} title={tab === 'open' ? 'Keine offenen Fristen' : tab === 'check' ? 'Nichts wartet auf die zweite Prüfung' : 'Hier steht noch nichts'} action={tab === 'open' && mayWrite && <Button onClick={() => setPlanning(true)}>Standardfristen des Jahres anlegen</Button>}>
              {tab === 'open' ? 'Das Buch füllt sich aus den Stammdaten der Mandanten, aus Bescheiden im Postbuch und von Hand.' : tab === 'check' ? 'Ausschlussfristen erledigt eine Person, eine andere prüft nach.' : undefined}
            </Empty>
          ) : <GroupTable groups={groups} picked={picked} setPicked={mayWrite && tab === 'open' ? setPicked : undefined} onOpen={(id) => setOpen(String(id))} by={by} />}
        </Card>
      )}
      {picked.size > 0 && (
        <div className="sticky bottom-3 pop flex items-center gap-3 px-4 py-2.5 self-center">
          <span>{picked.size} gewählt</span>
          <Button look="primary" busy={finish.isPending} onClick={() => finish.mutate({ ids: [...picked] })}>Als erledigt abzeichnen</Button>
          <Menu align="start" trigger={(p) => <Button {...p}>Zuweisen</Button>} items={staff.map((s) => ({ label: s.name, onSelect: () => assign.mutate({ ids: [...picked], userId: s.id }) }))} />
          <Button look="quiet" onClick={() => setPicked(new Set())}>Auswahl aufheben</Button>
        </div>
      )}
      </>}
      {open && <DeadlineSheet id={Number(open)} onClose={() => setOpen(null)} />}
      {adding && <DeadlineForm onClose={() => setAdding(false)} />}
      {planning && <PlanDialog onClose={() => setPlanning(false)} />}
      {sharing && <CalendarDialog onClose={() => setSharing(false)} />}
    </Page>
  )
}

export const DeadlineState = ({ row }: { row: Pick<Row, 'status' | 'strict' | 'due' | 'notice' | 'extensionState'> }) =>
  row.status === 'void' ? <Badge>Gestrichen</Badge> : row.status === 'done' ? <Badge tone="good">Erledigt</Badge> : row.status === 'check' ? <Badge tone="accent">Zweite Prüfung</Badge>
    : row.due < today() ? <Badge tone="bad">{relative(row.due)}</Badge> : row.due === today() ? <Badge tone="warn">Heute</Badge> : row.extensionState === 'requested' ? <Badge tone="accent">Verlängerung beantragt</Badge> : row.notice <= today() ? <Badge tone="warn">Vorfrist</Badge> : null

function GroupTable({ groups, picked, setPicked, onOpen, by }: { groups: [string, { label: ReactNode; rows: Row[] }][]; picked: Set<number>; setPicked?: (next: Set<number>) => void; onOpen: (id: number) => void; by: Grouping }) {
  const toggle = (ids: number[], on: boolean) => {
    const next = new Set(picked)
    for (const id of ids) on ? next.add(id) : next.delete(id)
    setPicked?.(next)
  }
  const focus = (e: React.KeyboardEvent<HTMLTableSectionElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const all = [...e.currentTarget.closest('table')!.querySelectorAll<HTMLElement>('tr[tabindex]')]
    const next = all[all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)]
    if (next) (e.preventDefault(), next.focus())
  }
  const showDate = by !== 'day'
  return (
    <div className="overflow-x-auto">
      <table className="grid-table">
        {groups.map(([key, group]) => (
          <tbody key={key} onKeyDown={focus}>
            <tr>
              {setPicked && <td className="w-10 bg-sunken"><input type="checkbox" aria-label="Alle dieser Gruppe wählen" className="size-4 align-middle accent-(--accent)" checked={group.rows.every((r) => picked.has(r.id))} onChange={(e) => toggle(group.rows.map((r) => r.id), e.target.checked)} /></td>}
              <td colSpan={6} className={cx('bg-sunken font-semibold', key === '0' && 'text-bad')}>{group.label}<span className="ml-2 font-normal text-muted">{group.rows.length}</span></td>
            </tr>
            {group.rows.map((r) => (
              <tr key={r.id} tabIndex={0} className="is-row cursor-pointer outline-offset-[-2px]" onClick={(e) => !(e.target as HTMLElement).closest('input') && onOpen(r.id)}
                onKeyDown={(e) => e.target === e.currentTarget && (e.key === 'Enter' ? onOpen(r.id) : e.key === ' ' && setPicked && (e.preventDefault(), toggle([r.id], !picked.has(r.id))))}>
                {setPicked && <td className="w-10"><input type="checkbox" aria-label="Auswählen" className="size-4 align-middle accent-(--accent)" checked={picked.has(r.id)} onChange={(e) => toggle([r.id], e.target.checked)} /></td>}
                {showDate && <td className="w-24 whitespace-nowrap max-md:hidden">{formatDate(r.due)}</td>}
                <td className="max-w-0 w-full md:w-[45%]">
                  <div className="flex max-md:flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                    <span className="max-md:w-full md:truncate">{r.title}</span>
                    {(showDate || key === '0') && <span className={cx('text-muted whitespace-nowrap', showDate && 'md:hidden')}>{formatDate(r.due)}</span>}
                    {Boolean(r.strict) && <Badge>Ausschlussfrist</Badge>}
                    <span className="md:hidden"><DeadlineState row={r} /></span>
                  </div>
                  {by !== 'client' && <div className="md:hidden text-sm text-muted truncate pt-0.5">{r.clientName ?? 'Kanzlei'}</div>}
                </td>
                <td className="max-w-0 w-[30%] hidden md:table-cell">{by !== 'client' && <ClientName name={r.clientName} number={r.clientNumber} />}</td>
                <td className="hidden lg:table-cell whitespace-nowrap text-muted w-40">{by !== 'person' && r.userName}</td>
                <td className="md:w-40 text-right max-md:hidden"><DeadlineState row={r} /></td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  )
}

function MonthView({ month, setMonth, rows, onOpen }: { month: string; setMonth: (month: string) => void; rows: Row[]; onOpen: (id: number) => void }) {
  const first = `${month}-01`
  const start = addDays(first, 1 - weekday(first))
  const days = Array.from({ length: addDays(start, 35) <= endOfMonth(first) ? 42 : 35 }, (_, i) => addDays(start, i))
  const byDay = Map.groupBy(rows, (r) => r.due)
  return (
    <Card flush>
      <div className="flex items-center gap-1 px-3 py-2 border-b border-line">
        <Button look="quiet" size="sm" icon={ChevronLeft} aria-label="Voriger Monat" onClick={() => setMonth(addMonths(first, -1).slice(0, 7))} />
        <span className="font-semibold min-w-36 text-center">{formatMonth(month)}</span>
        <Button look="quiet" size="sm" icon={ChevronRight} aria-label="Nächster Monat" onClick={() => setMonth(addMonths(first, 1).slice(0, 7))} />
      </div>
      <div className="overflow-x-auto">
        <div className="grid grid-cols-7 min-w-[760px]">
          {weekdays.map((d) => <div key={d} className="px-2 py-1.5 text-sm text-muted border-b border-line">{d}</div>)}
          {days.map((d) => {
            const list = byDay.get(d) ?? []
            return (
              <div key={d} className={cx('min-h-24 border-b border-r border-line p-1.5 min-w-0 nth-[7n]:border-r-0', d.slice(0, 7) !== month && 'opacity-45', weekday(d) > 5 && 'bg-sunken')}>
                <div className={cx('text-sm mb-1', d === today() ? 'font-semibold text-accent' : 'text-muted')}>{Number(d.slice(8))}</div>
                {list.slice(0, 4).map((r) => <button key={r.id} type="button" title={`${r.clientName ?? 'Kanzlei'}: ${r.title}`} onClick={() => onOpen(r.id)} className={cx('block w-full truncate text-left text-sm leading-5 px-1 rounded-sm hover:bg-hover', r.due < today() && 'text-bad', Boolean(r.strict) && 'font-medium')}>{r.clientName ?? 'Kanzlei'}<span className="text-muted"> {r.title}</span></button>)}
                {list.length > 4 && <Menu align="start" trigger={(p) => <button type="button" {...p} className="text-sm text-accent px-1">{list.length - 4} weitere</button>} items={list.slice(4).map((r) => ({ label: `${r.clientName ?? 'Kanzlei'}: ${r.title}`, onSelect: () => onOpen(r.id) }))} />}
              </div>
            )
          })}
        </div>
      </div>
    </Card>
  )
}
