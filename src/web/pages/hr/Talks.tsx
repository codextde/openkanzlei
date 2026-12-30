import { useState } from 'react'
import { MessagesSquare } from 'lucide-react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Card, Empty, Table } from '../../kit/index.ts'
import { TalkSheet } from './TalkSheet.tsx'

type Row = Out<'hr', 'talks'>[number]

/** Yearly talks and target agreements of everybody. */
export function Talks({ year }: { year: number }) {
  const client = useClient()
  const write = useCan('lohn:write')
  const { data } = api.hr.talks.use({ clientId: client.id, year })
  const [shown, setShown] = useState<number | null>(null)
  return (
    <Card flush>
      <Table<Row> rows={data} rowKey={(r) => r.id} onRow={(r) => setShown(r.id)} current={shown} empty={<Empty icon={MessagesSquare} title="Noch keine Mitarbeiter">Mitarbeiter kommen aus der Lohnabrechnung.</Empty>}
        columns={[
          { key: 'name', label: 'Mitarbeiter' }, { key: 'jobTitle', label: 'Tätigkeit', wide: true }, { key: 'last', label: 'Letztes Gespräch', type: 'date', wide: true },
          { key: 'due', label: 'Nächstes Gespräch', render: (r) => (r.planned ? <Badge tone="accent">Termin {formatDate(r.planned)}</Badge> : r.due < today() ? <Badge tone="warn">{r.last ? `seit ${formatDate(r.due)}` : 'noch keines'}</Badge> : r.due <= addDays(today(), 30) ? <Badge tone="warn">bis {formatDate(r.due)}</Badge> : formatDate(r.due)) },
          { key: 'goals', label: `Ziele ${year}`, type: 'number', render: (r) => r.goals || '' }, { key: 'reached', label: 'Erreicht', type: 'number', wide: true, render: (r) => (r.reached === null ? '' : `${r.reached.toLocaleString('de-DE')} %`) },
          { key: 'bonus', label: 'Bonus', type: 'number', wide: true, render: (r) => (r.paid !== null ? <Badge tone="good">{formatEuro(r.paid)} im Lohn</Badge> : r.bonus ? `bis ${formatEuro(r.bonus)}` : '') },
        ]} />
      {shown !== null && <TalkSheet employeeId={shown} year={year} write={write} onClose={() => setShown(null)} />}
    </Card>
  )
}
