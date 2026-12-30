import { useState } from 'react'
import { FileDown } from 'lucide-react'
import { formatDate, today, year as yearOf } from '~/core/dates.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, Select, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'
import { useParam } from '../taxes/shared.tsx'
import { DutySheet } from './DutySheet.tsx'
import { TwoLine } from '../reliefs/shared.tsx'

export type Data = Out<'reliefs', 'duties'>
export type Duty = Data['rows'][number]

export function StateBadge({ duty: d }: { duty: Duty }) {
  if (d.doneOn) return <Badge tone="good">Erledigt am {formatDate(d.doneOn)}</Badge>
  if (d.state === 'duty') return <Badge tone="warn">Pflicht</Badge>
  if (d.state === 'light') return <Badge tone="accent">Beachten</Badge>
  if (d.state === 'none') return <Badge>Keine Pflicht</Badge>
  return <Badge tone="bad">Angaben fehlen</Badge>
}

/** Reports that few firms owe and that nobody should miss: a few questions each, with the reason and the date. */
export default function Duties() {
  const client = useClient()
  const now = yearOf(today())
  const [param, setParam] = useParam<string>('jahr', '')
  const year = /^20\d\d$/.test(param) && Number(param) >= now - 3 && Number(param) <= now + 1 ? Number(param) : now
  const { data } = api.reliefs.duties.use({ clientId: client.id, year })
  const [open, setOpen] = useState<string | null>(null)
  if (!data) return <Spinner />
  const urgent = (d: Duty) => (d.doneOn ? 4 : ['duty', 'ask', 'light', 'none'].indexOf(d.state))
  const count = (state: Duty['state']) => data.rows.filter((d) => d.state === state && !d.doneOn).length
  const next = data.rows.filter((d) => !d.doneOn).flatMap((d) => d.dates).filter((d) => d.due >= today()).sort((a, b) => a.due.localeCompare(b.due))[0]
  const duty = data.rows.find((d) => d.id === open)
  return (
    <>
      <Toolbar>
        <Select aria-label="Jahr" className="w-auto!" value={year} onChange={(y) => setParam(String(y))} options={Array.from({ length: 5 }, (_, i) => ({ value: now + 1 - i, label: String(now + 1 - i) }))} />
        <Spacer />
        <Button icon={FileDown} href={fileUrl(`reliefs/${client.id}/duties/${year}/check.pdf`)}>Prüfung als PDF</Button>
      </Toolbar>
      <Stats>
        <Stat label="Pflichten offen" value={count('duty')} />
        <Stat label="Noch zu klären" value={count('ask')} />
        <Stat label="Nächster Termin" value={next ? formatDate(next.due) : 'Keiner'} delta={next?.title} />
      </Stats>
      <Card flush>
        <Table rows={data.rows.toSorted((a, b) => urgent(a) - urgent(b))} rowKey={(d) => d.id} onRow={(d) => setOpen(d.id)} columns={[
          { key: 'title', label: 'Pflicht', render: (d) => <TwoLine title={d.title} note={d.short} /> },
          { key: 'state', label: 'Ergebnis', sortable: false, render: (d) => <StateBadge duty={d} /> },
          { key: 'why', label: 'Warum', wide: true, sortable: false, render: (d) => <span className="text-muted">{d.why}</span> },
          { key: 'due', label: 'Bis', type: 'date', wide: true, value: (d) => d.dates[0]?.due ?? null },
        ]} />
      </Card>
      <p className="text-sm text-muted">Gesetzesstand {formatDate(data.checked)}.</p>
      {duty && <DutySheet key={duty.id} data={data} duty={duty} onClose={() => setOpen(null)} />}
    </>
  )
}
