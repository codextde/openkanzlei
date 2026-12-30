import { HandCoins } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Card, Empty, Output, Spinner, Table } from '../../kit/index.ts'
import { file, plural } from './parts.tsx'

const decisions = { full: ['erstattet', 'good'], part: ['zum Teil', 'warn'], none: ['abgelehnt', 'bad'] } as const

/** What the health insurers pay back for sickness (U1) and maternity (U2). */
export function LevyTab({ year }: { year: number }) {
  const client = useClient()
  const { data } = api.payroll.levyClaims.use({ clientId: client.id, year })
  if (!data) return <Spinner />
  return (
    <>
      <p className="text-muted">Die Krankenkasse erstattet auf Antrag einen Teil der Entgeltfortzahlung (U1) und die Kosten bei Mutterschaft (U2). Der Anspruch verjährt nach vier Jahren.</p>
      <Card flush title={`Erstattungen ${year}`} actions={data.length > 0 && <Output size="sm" files={[{ label: 'Excel', href: file(client.id, `levies?year=${year}`) }]} />}>
        <Table rows={data.map((r, i) => ({ ...r, i }))} rowKey={(r) => r.i} empty={<Empty icon={HandCoins} title="Nichts zu erstatten">Sobald ein Monat mit Krankheitstagen oder Mutterschutz festgeschrieben ist, steht der Betrag hier.</Empty>} columns={[
          { key: 'month', label: 'Monat', width: 130, render: (r) => formatMonth(r.month) }, { key: 'name', label: 'Mitarbeiter', render: (r) => <><div>{r.name}</div><div className="text-sm text-muted">{r.insurer}</div></> },
          { key: 'kind', label: '', width: 50, render: (r) => <Badge>{r.kind}</Badge> }, { key: 'from', label: 'Zeitraum', wide: true, render: (r) => <><div>{formatDate(r.from)} bis {formatDate(r.to)}</div><div className="text-sm text-muted">{r.reason}, {plural(r.days, 'Tag', 'Tage')}</div></> },
          { key: 'pay', label: 'Entgelt', type: 'money', width: 110, wide: true }, { key: 'percent', label: 'Satz', width: 70, render: (r) => `${r.percent} %` }, { key: 'refund', label: 'Erstattung', type: 'money', width: 120, total: true },
          ...(data.some((r) => r.decision) ? [{ key: 'decision' as const, label: 'Entscheidung', width: 130, render: (r: (typeof data)[number]) => r.decision && <Badge tone={decisions[r.decision][1]}>{decisions[r.decision][0]}</Badge> }] : []),
        ]} />
      </Card>
    </>
  )
}
