import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card } from '../../kit/index.ts'
import { plural } from './parts.tsx'

/** Box on the overview of the client. */
export function TodayCard() {
  const client = useClient()
  const { data } = api.hr.todayCard.use({ clientId: client.id })
  if (!data?.staff) return null
  return (
    <Card title="Personal heute" actions={<Button look="quiet" size="sm" href="/personal">{data.open ? `${plural(data.open, 'Antrag', 'Anträge')} offen` : 'Öffnen'}</Button>}>
      <div className="grid grid-cols-1 gap-1.5">
        <div className="flex justify-between gap-4"><span className="text-muted">Im Dienst</span><span>{data.here} von {data.staff}</span></div>
        {data.absent.map((a) => <div key={a.name} className="flex justify-between gap-4"><span className="truncate">{a.name}</span><Badge tone="warn">{a.label}</Badge></div>)}
        {data.reminders.map((r) => <div key={r.title + r.name} className="flex justify-between gap-4"><span className="truncate">{[r.title, r.name].filter(Boolean).join(', ')}</span><span className="text-sm text-muted whitespace-nowrap">{formatDate(r.due)}</span></div>)}
      </div>
    </Card>
  )
}
