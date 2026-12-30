import { GraduationCap } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, Empty, Money, Output, Spinner, Table } from '../../kit/index.ts'
import { file } from './parts.tsx'

/** Training pay the building fund pays back, month by month. */
export function ConstructionTraining({ year }: { year: number }) {
  const client = useClient()
  const { data } = api.payroll.trainingRefunds.use({ clientId: client.id, year })
  if (!data) return <Spinner />
  if (data.berlin) return <Card><Empty icon={GraduationCap} title="In Berlin erstattet eine andere Kasse">Die Sozialkasse des Berliner Baugewerbes hat eigene Regeln. Bitte beantragen Sie die Erstattung dort.</Empty></Card>
  const rows = data.rows.flatMap((p) => p.months.map((m, n) => ({ ...m, person: p, first: n === 0, key: `${p.id}:${m.month}` })))
  const open = data.rows.filter((p) => p.open).map((p) => p.name)
  return (
    <>
      {open.length > 0 && <Callout tone="warn" actions={<Button size="sm" href="/mitarbeiter">Mitarbeiter</Button>}>Die Art der Ausbildung fehlt bei {open.join(', ')}.</Callout>}
      <Card flush title={`Erstattung der Ausbildungsvergütung ${year}`} actions={rows.length > 0 && <Output size="sm" files={[{ label: 'PDF', href: file(client.id, `building-training?year=${year}`) }, { label: 'Excel', href: file(client.id, `building-training?year=${year}&format=xlsx`) }]} />}>
        <Table rows={rows} rowKey={(r) => r.key} empty={<Empty icon={GraduationCap} title="Keine Auszubildenden">Hier stehen die Vergütungen, sobald ein Monat festgeschrieben ist.</Empty>} columns={[
          { key: 'name', label: 'Auszubildende', sortable: false, render: (r) => r.first && <><div>{r.person.name}</div><div className="text-sm text-muted">{`${r.person.office ? 'Technisch oder kaufmännisch' : 'Gewerblich'}, seit ${formatDate(r.person.from)}`}</div></> },
          { key: 'month', label: 'Monat', width: 150, sortable: false, render: (r) => formatMonth(r.month) },
          { key: 'year', label: 'Ausbildungsjahr', type: 'number', width: 130, wide: true, sortable: false },
          { key: 'pay', label: 'Vergütung', type: 'money', width: 120, wide: true, sortable: false, total: true },
          { key: 'refund', label: 'Erstattung', type: 'money', width: 120, sortable: false, total: true, render: (r) => (r.refund ? <Money cents={r.refund} /> : null) },
        ]} />
      </Card>
      <p className="text-sm text-muted">Gewerblich zahlt die Kasse im ersten Jahr 10 Monate zurück, im zweiten 6, im dritten einen. Technisch und kaufmännisch sind es 10 und 4. Dazu kommen 20 % für Sozialaufwand, höchstens zählt die tarifliche Vergütung (§ 19 BBTV). Die Kosten der überbetrieblichen Ausbildung rechnet sie mit der Ausbildungsstätte ab.</p>
    </>
  )
}
