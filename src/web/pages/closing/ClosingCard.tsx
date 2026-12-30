import { formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Card, Progress } from '../../kit/index.ts'
import { publicityNews } from './PublicityDialog.tsx'

/** Work on the accounts of the year that is due: the one in view when it is over, otherwise the one before. */
export function ClosingCard() {
  const client = useClient()
  const { year } = usePeriod()
  const due = client.fiscalYears.filter((y) => y.end < today() && y.end <= year.end).sort((a, b) => b.end.localeCompare(a.end))[0]
  const { data } = api.closing.overview.use(due ? { clientId: client.id, fiscalYearId: due.id } : false)
  if (!due || !data) return null
  const { progress } = data
  const open = data.points.filter((p) => p.status === 'open').length
  return (
    <Card title={<>{data.books ? 'Jahresabschluss' : 'Gewinnermittlung'} {due.name} {due.status === 'closed' && <Badge tone="good">abgeschlossen</Badge>}</>} actions={<Button size="sm" look="quiet" className="-mr-2" href="/abschluss">Öffnen</Button>}>
      <div className="grid gap-2">
        <Progress tone="good" value={progress.total ? progress.done / progress.total : 0} />
        {data.publicity !== 'none' && <p><Badge tone={publicityNews[data.publicity].tone}>{publicityNews[data.publicity].title}</Badge>{data.publicity === 'duty' && data.due && <span className="text-muted"> aufzustellen bis {formatDate(data.due)}</span>}</p>}
        <p className="text-muted">{progress.done} von {progress.total} Schritten erledigt{open > 0 && `, ${open} offene ${open === 1 ? 'Frage' : 'Fragen'}`}</p>
      </div>
    </Card>
  )
}
