import { ChevronRight, Play } from 'lucide-react'
import { Link } from 'wouter'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, cx } from '../../kit/index.ts'
import { relative } from './parts.tsx'
import { RunningTimer } from './Timer.tsx'

const Line = ({ href, title, note, right }: { href: string; title: string; note?: string | null; right?: React.ReactNode }) => (
  <Link href={href} className="flex items-center gap-3 px-4 py-2 min-h-11 border-t border-line first:border-0 hover:bg-hover">
    <span className="min-w-0 flex-1"><span className="block truncate">{title}</span>{note && <span className="block truncate text-sm text-muted">{note}</span>}</span>
    {right}
    <ChevronRight size={16} className="text-faint shrink-0" />
  </Link>
)

/** Overdue, due today, and what the book warns about in the next days. */
export function DeadlinesCard() {
  const counts = api.practice.deadlineCounts.use({})
  const { data } = api.practice.deadlines.use({ state: 'open', to: addDays(today(), 7) })
  if (!data || !counts.data) return null
  const open = data.filter((d) => d.status === 'open')
  const urgent = open.filter((d) => d.due <= today())
  const rows = (urgent.length ? urgent : open).slice(0, 6)
  return (
    <Card title={urgent.length ? 'Heute fällig' : 'Nächste Fristen'} flush actions={<Button look="quiet" size="sm" href="/fristen">{counts.data.check ? `${counts.data.check === 1 ? 'Eine wartet' : `${counts.data.check} warten`} auf die zweite Prüfung` : 'Fristenbuch'}</Button>}>
      {rows.length === 0 && <p className="px-4 pb-4 text-muted">In den nächsten sieben Tagen läuft keine Frist ab.</p>}
      {rows.map((d) => <Line key={d.id} href={`/fristen?id=${d.id}`} title={d.title} note={d.clientName ?? 'Kanzlei'} right={<Badge tone={d.due < today() ? 'bad' : d.due === today() ? 'warn' : 'plain'}>{relative(d.due)}</Badge>} />)}
      {urgent.length > rows.length && <Link href="/fristen" className="block px-4 py-2 border-t border-line text-sm text-accent">{urgent.length - rows.length} weitere</Link>}
    </Card>
  )
}

export function TasksCard() {
  const me = useMe()
  const { data } = api.practice.tasks.use({ userId: me.id, state: 'active' })
  if (!data) return null
  const rows = [...data].sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9')).slice(0, 6)
  return (
    <Card title="Meine Aufgaben" flush actions={<Button look="quiet" size="sm" href="/aufgaben">{data.length > rows.length ? `Alle ${data.length}` : 'Alle Aufgaben'}</Button>}>
      {rows.length === 0 && <p className="px-4 pb-4 text-muted">Ihnen ist gerade nichts zugewiesen.</p>}
      {rows.map((t) => <Line key={t.id} href={`/aufgaben?id=${t.id}`} title={t.title} note={[t.clientName ?? 'Kanzlei', t.userId !== me.id && `Vertretung für ${t.userName}`].filter(Boolean).join(', ')} right={t.due && <span className={cx('text-sm whitespace-nowrap', t.due < today() ? 'text-bad' : 'text-muted')}>{relative(t.due)}</span>} />)}
    </Card>
  )
}

export function TimerCard() {
  const mayWrite = useCan('kanzlei:write')
  const { data } = api.practice.timer.use(undefined, { refetchInterval: 60_000 })
  if (!data || !mayWrite) return null
  return <Card title="Ihre Zeit läuft" actions={<Button look="quiet" size="sm" href="/zeiten">Stundenzettel</Button>}><RunningTimer timer={data} /></Card>
}

/** On a client's overview: what the firm owes this client, and the clock. */
export function ClientWorkCard() {
  const client = useClient()
  const mayWrite = useCan('kanzlei:write')
  const deadlines = api.practice.deadlines.use({ clientId: client.id, state: 'open' })
  const tasks = api.practice.tasks.use({ clientId: client.id, state: 'active' })
  const timer = api.practice.timer.use()
  const usual = api.practice.usual.use()
  const start = api.practice.startTimer.useMutation({ success: 'Zeit läuft.' })
  if (!deadlines.data || !tasks.data) return null
  const next = usual.data?.find((u) => u.clientId === client.id) ?? { engagementId: null, activity: usual.data?.[0]?.activity }
  const running = timer.data?.clientId === client.id
  return (
    <Card title="Fristen und Aufgaben" flush actions={mayWrite && next.activity && !running && <Button look="quiet" size="sm" icon={Play} busy={start.isPending} onClick={() => start.mutate({ clientId: client.id, engagementId: next.engagementId, activity: next.activity! })}>Zeit starten</Button>}>
      {deadlines.data.length + tasks.data.length === 0 && <p className="px-4 pb-4 text-muted">Nichts offen.</p>}
      {deadlines.data.filter((d) => d.status === 'open').slice(0, 4).map((d) => <Line key={`d${d.id}`} href={`~/fristen?id=${d.id}`} title={d.title} note="Frist" right={<span className={cx('text-sm whitespace-nowrap', d.due < today() ? 'text-bad' : 'text-muted')}>{relative(d.due)}</span>} />)}
      {tasks.data.slice(0, 3).map((t) => <Line key={`t${t.id}`} href={`~/aufgaben?id=${t.id}`} title={t.title} note={['Aufgabe', t.userName].filter(Boolean).join(', ')} right={t.due && <span className="text-sm text-muted whitespace-nowrap">{formatDate(t.due)}</span>} />)}
    </Card>
  )
}
