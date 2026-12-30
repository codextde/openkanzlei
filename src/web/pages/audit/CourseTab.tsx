import { formatMonth, monthNames } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Badge, Callout, Card, Chart, Empty, Spinner, Table } from '../../kit/index.ts'
import { percent } from './shared.tsx'

/** Sales, goods and markup month by month: the comparison a tax auditor starts with. */
export function CourseTab() {
  const client = useClient()
  const { year } = usePeriod()
  const { data, error } = api.audit.course.use({ clientId: client.id, fiscalYearId: year.id }, { keepPrevious: false })
  if (error) return <Callout tone="bad">{error.message}</Callout>
  if (!data) return <Spinner />
  if (!data.points.length) return <Card><Empty title="Noch keine Buchungen">Sobald Erlöse und Wareneinsatz gebucht sind, erscheint hier der Verlauf.</Empty></Card>
  const before = (i: number) => data.before[i]
  const odd = data.points.filter((p) => p.odd)
  const labels = data.points.map((p) => monthNames[Number(p.month.slice(5)) - 1]!.slice(0, 3))
  return (
    <>
      {data.middle === null ? <Callout>Ohne Wareneinsatz lässt sich kein Aufschlag berechnen. Die Erlöse stehen in der Tabelle.</Callout> : odd.length > 0 && (
        <Callout tone="warn" title={`${odd.map((p) => formatMonth(p.month)).join(', ')}: weit vom üblichen Aufschlag`}>Üblich sind in diesem Jahr etwa {percent(data.middle)}. Typische Gründe: Rechnungen im falschen Monat, Einkauf auf Vorrat, fehlende Erlöse.</Callout>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Erlöse und Wareneinsatz"><Chart labels={labels} series={[{ label: 'Erlöse', values: data.points.map((p) => p.sales) }, { label: 'Wareneinsatz', values: data.points.map((p) => p.goods) }]} /></Card>
        <Card title="Rohgewinnaufschlag"><Chart kind="line" labels={labels} series={[{ label: year.name, values: data.points.map((p) => p.markup) }, ...(data.before.length ? [{ label: 'Vorjahr', values: data.points.map((_, i) => before(i)?.markup ?? null) }] : [])]} format={(v) => percent(v, 0)} /></Card>
      </div>
      <Card flush>
        <Table rows={data.points.map((p, i) => ({ ...p, before: before(i)?.markup ?? null, salesBefore: before(i)?.sales ?? null }))} rowKey={(p) => p.month} columns={[
          { key: 'month', label: 'Monat', render: (p) => <span className="flex items-center gap-2">{formatMonth(p.month)}{p.odd && <Badge tone="warn">Auffällig</Badge>}</span> },
          { key: 'sales', label: 'Erlöse', type: 'money', total: true },
          { key: 'salesBefore', label: 'Vorjahr', type: 'money', total: true, wide: true },
          { key: 'goods', label: 'Wareneinsatz', type: 'money', total: true },
          { key: 'markup', label: 'Aufschlag', type: 'number', render: (p) => (p.markup === null ? '–' : percent(p.markup)) },
          { key: 'before', label: 'Vorjahr', type: 'number', wide: true, render: (p) => (p.before === null ? '–' : percent(p.before)) },
        ]} />
      </Card>
    </>
  )
}
