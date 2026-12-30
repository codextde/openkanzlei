import { Link } from 'wouter'
import { formatMonth } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Card, Facts } from '../../kit/index.ts'
import { entryCount } from './shared.tsx'

export default function OverviewCard() {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data } = api.booking.overview.use({ clientId: client.id, fiscalYearId: period.year.id, month: period.month })
  if (!data) return <Card title="Buchführung"><div className="h-24" /></Card>
  return (
    <Card title="Buchführung" actions={mayWrite ? <Button size="sm" href="/buchen">Buchen</Button> : <Button size="sm" href="/journal">Journal</Button>}>
      <Facts items={[
        [`Buchungen im ${formatMonth(data.month)}`, data.entries.toLocaleString('de-DE')],
        ['Offene Stapel', data.openBatches === 0 ? 'keine' : `${data.openBatches} mit ${entryCount(data.openEntries)}`],
        ['Festgeschrieben bis', data.lockedUntil ? formatMonth(data.lockedUntil) : 'noch nichts'],
        ['Wiederkehrende Buchungen', data.due === 0 ? 'nichts fällig' : mayWrite ? <Link key="due" href="/wiederkehrend" className="text-accent hover:underline">{data.due} fällig</Link> : `${data.due} fällig`],
      ]} />
    </Card>
  )
}
