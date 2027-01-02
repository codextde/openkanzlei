import { useMemo, useState } from 'react'
import { CalendarSync, ChevronLeft, ChevronRight } from 'lucide-react'
import { Link } from 'wouter'
import { addDays, addMonths, endOfMonth, formatDate, formatMonth, localDay, startOfMonth, today, weekday } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Card, cx, Empty, Page, Segmented, Spacer, Spinner, Toolbar } from '../../kit/index.ts'
import { CalendarDialog } from '../practice/CalendarDialog.tsx'
import { relative, weekdays } from '../practice/parts.tsx'

type Entry = Out<'legal', 'calendar'>[number]
const dayOf = (e: Entry) => localDay(e.at)
const hour = (e: Entry) => (e.type === 'hearing' ? e.at.slice(11, 16) : '')

export default function Calendar() {
  const [view, setView] = useState<'list' | 'month'>('list')
  const [month, setMonth] = useState(today().slice(0, 7))
  const [subscribing, setSubscribing] = useState(false)
  const first = startOfMonth(`${month}-01`)
  const range = view === 'month' ? { from: addDays(first, 1 - weekday(first)), to: addDays(endOfMonth(first), 7 - weekday(endOfMonth(first))) } : {}
  const { data, error } = api.legal.calendar.use(range)
  const list = useMemo(() => data?.filter((e) => view === 'month' || (!e.done && (dayOf(e) >= today() || e.type === 'deadline'))), [data, view])
  return (
    <Page title="Termine und Fristen" hint="Gerichtstermine und Prozessfristen aller Akten; erledigt werden Fristen im Fristenbuch der Kanzlei">
      <Toolbar>
        <Segmented label="Ansicht" value={view} onChange={setView} items={[{ value: 'list', label: 'Liste' }, { value: 'month', label: 'Monat' }]} />
        {view === 'month' && <><Button icon={ChevronLeft} aria-label="Voriger Monat" onClick={() => setMonth(addMonths(first, -1).slice(0, 7))} /><span className="font-semibold min-w-32 text-center">{formatMonth(month)}</span><Button icon={ChevronRight} aria-label="Nächster Monat" onClick={() => setMonth(addMonths(first, 1).slice(0, 7))} /></>}
        <Spacer />
        <Button icon={CalendarSync} onClick={() => setSubscribing(true)}>In Outlook, Apple, Google</Button>
        <Button href="/fristen">Fristenbuch</Button>
      </Toolbar>
      {subscribing && <CalendarDialog onClose={() => setSubscribing(false)} />}
      {error ? <Card><Empty title={error.message} /></Card> : !list ? <Spinner /> : view === 'month' ? <Month from={range.from!} to={range.to!} month={month} entries={list} /> : <List entries={list} />}
    </Page>
  )
}

function List({ entries }: { entries: Entry[] }) {
  const days = [...Map.groupBy(entries, dayOf)]
  if (!days.length) return <Card><Empty title="Keine Termine und keine offenen Fristen" /></Card>
  return (
    <Card flush>
      {days.map(([day, list]) => (
        <section key={day} className="grid md:grid-cols-[210px_minmax(0,1fr)] gap-x-4 px-4 py-3 border-t border-line first:border-0">
          <div className="max-md:mb-1.5"><span className={cx('font-medium', day < today() && 'text-bad')}>{weekdays[weekday(day) - 1]}, {formatDate(day)}</span><span className="text-sm text-muted md:block max-md:ml-2">{relative(day) === formatDate(day) ? '' : relative(day)}</span></div>
          <ul className="grid gap-2">
            {list.map((e) => (
              <li key={e.id} className="grid grid-cols-[48px_minmax(0,1fr)_auto] gap-3 items-start">
                <span className="text-muted">{hour(e)}</span>
                <span className="min-w-0"><Link href={`/akten/${e.matterId}`} className="font-medium hover:text-accent">{e.label}</Link><span className="block text-sm text-muted">{e.matterNumber} {e.matterTitle}, {e.clientName}{e.place && `, ${e.place}`}{e.userName && `, ${e.userName}`}</span></span>
                {e.type === 'hearing' ? <Badge tone="accent">Termin</Badge> : <Badge tone={day < today() ? 'bad' : 'warn'}>Frist</Badge>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Card>
  )
}

function Month({ from, to, month, entries }: { from: string; to: string; month: string; entries: Entry[] }) {
  const days: string[] = []
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d)
  return (
    <Card flush className="overflow-x-auto">
      <div className="grid grid-cols-7 min-w-[760px]">
        {weekdays.map((w) => <div key={w} className="px-2 py-1.5 text-sm text-muted border-b border-line">{w}</div>)}
        {days.map((d) => (
          <div key={d} className={cx('min-h-24 p-1.5 border-b border-r border-line nth-[7n+1]:border-r-0', d.slice(0, 7) !== month && 'bg-sunken text-faint')}>
            <span className={cx('inline-grid place-items-center size-6 rounded-full text-sm', d === today() && 'bg-accent text-on-accent')}>{Number(d.slice(8))}</span>
            {entries.filter((e) => dayOf(e) === d).map((e) => (
              <Link key={e.id} href={`/akten/${e.matterId}`} title={`${e.label}, ${e.matterNumber} ${e.matterTitle}`} className={cx('block truncate rounded-sm px-1.5 py-0.5 mt-0.5 text-xs', e.done ? 'text-faint line-through' : e.type === 'hearing' ? 'bg-accent-soft text-accent' : 'bg-warn-soft text-warn')}>{hour(e)} {e.label}</Link>
            ))}
          </div>
        ))}
      </div>
    </Card>
  )
}
