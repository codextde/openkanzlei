import { GraduationCap } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, Empty, Money, Output, Spinner, Table } from '../../kit/index.ts'
import { file } from './parts.tsx'

/** Training pay the fund pays back, month by month. */
export function ConstructionTraining({ year }: { year: number }) {
  const client = useClient()
  const { data } = api.payroll.trainingRefunds.use({ clientId: client.id, year })
  if (!data) return <Spinner />
  if (!data.scheme) return <Card><Empty icon={GraduationCap} title="Keine Erstattung">Diese Kasse hat keine Erstattung der Ausbildungsvergütung veröffentlicht.</Empty></Card>
  const rows = data.rows.flatMap((p) => p.months.map((m, n) => ({ ...m, person: p, first: n === 0, key: `${p.id}:${m.at}` })))
  const [low, partial] = (['low', 'partial'] as const).map((key) => [...new Set(rows.filter((r) => r[key]).map((r) => r.person.name))].join(', '))
  const open = data.rows.filter((p) => p.open).map((p) => p.name)
  return (
    <>
      {open.length > 0 && <Callout tone="warn" actions={<Button size="sm" href="/mitarbeiter">Mitarbeiter</Button>}>Die Art der Ausbildung fehlt bei {open.join(', ')}.</Callout>}
      {low && <Callout tone="warn">Die Vergütung liegt unter 80 % der tariflichen bei {low}. Dafür erstattet die Kasse nichts.</Callout>}
      {partial && <Callout tone="plain">Bei {partial} fehlen hier Monate des Ausbildungsjahres. Die Erstattung kann höher sein.</Callout>}
      <Card flush title={`Erstattung der Ausbildungsvergütung ${year}`} actions={rows.length > 0 && <Output size="sm" files={[{ label: 'PDF', href: file(client.id, `building-training?year=${year}`) }, { label: 'Excel', href: file(client.id, `building-training?year=${year}&format=xlsx`) }]} />}>
        <Table rows={rows} rowKey={(r) => r.key} empty={<Empty icon={GraduationCap} title="Keine Auszubildenden">Hier stehen die Vergütungen, sobald ein Monat festgeschrieben ist.</Empty>} columns={[
          { key: 'name', label: 'Auszubildende', sortable: false, render: (r) => r.first && <><div>{r.person.name}</div><div className="text-sm text-muted">{`${r.person.office ? 'Technisch oder kaufmännisch' : 'Gewerblich'}, seit ${formatDate(r.person.from)}`}</div></> },
          { key: 'month', label: 'Monat', width: 150, sortable: false, render: (r) => formatMonth(r.at) },
          { key: 'year', label: 'Ausbildungsjahr', type: 'number', width: 130, wide: true, sortable: false },
          { key: 'pay', label: 'Vergütung', type: 'money', width: 120, wide: true, sortable: false, total: true },
          ...(rows.some((r) => r.tariff !== null) ? [{ key: 'tariff' as const, label: 'Tarif', type: 'money' as const, width: 110, wide: true, sortable: false }] : []),
          { key: 'refund', label: 'Erstattung', type: 'money', width: 120, sortable: false, total: true, render: (r) => (r.refund ? <Money cents={r.refund} /> : null) },
        ]} />
      </Card>
      <p className="text-sm text-muted">{data.scheme.text}</p>
    </>
  )
}
