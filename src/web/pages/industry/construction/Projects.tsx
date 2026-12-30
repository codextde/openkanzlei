import { useState } from 'react'
import { FileText, HardHat, Plus } from 'lucide-react'
import { sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Badge, Button, Card, Empty, Money, Progress, Stat, Stats, Table } from '../../../kit/index.ts'
import { ProjectForm } from './ProjectForm.tsx'
import { ProjectSheet } from './ProjectSheet.tsx'
import { file, percentText } from './shared.tsx'

export type ProjectRow = Out<'industry', 'buildProjects'>['rows'][number]
export const stateBadge = (p: Pick<ProjectRow, 'acceptedOn' | 'final'>) =>
  p.final && ['open', 'partial', 'paid'].includes(p.final.state) ? <Badge tone="good">Abgerechnet</Badge> : p.acceptedOn ? <Badge tone="warn">Abgenommen</Badge> : <Badge>Läuft</Badge>

export default function Projects() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [open, setOpen] = useState<number | null>(null)
  const [adding, setAdding] = useState(false)
  const { data } = api.industry.buildProjects.use({ clientId: client.id })
  const running = data?.rows.filter((p) => !p.acceptedOn) ?? []
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Projekt anlegen</Button>
  return (
    <>
      {data && data.rows.length > 0 && (
        <Stats>
          <Stat label="Laufende Aufträge" value={<Money cents={sum(running.map((p) => p.orderValue))} euro />} delta={`${running.length} Projekte`} />
          <Stat label="Kosten bisher" value={<Money cents={sum(running.map((p) => p.costTotal))} euro />} delta="laufende, mit Gemeinkosten" />
          <Stat label="Geleistet, nicht berechnet" value={<Money cents={sum(data.rows.map((p) => Math.max(0, p.unbilled ?? 0)))} euro />} />
          <Stat label="Erwartetes Ergebnis" value={<Money cents={sum(running.map((p) => p.result ?? 0))} euro />} tone={running.some((p) => (p.result ?? 0) < 0) ? 'bad' : 'plain'} delta={running.some((p) => (p.result ?? 0) < 0) ? `${running.filter((p) => (p.result ?? 0) < 0).length} mit Verlust` : 'laufende Projekte'} />
        </Stats>
      )}
      <Card flush title="Projekte" actions={<>{data && data.rows.length > 0 && <Button icon={FileText} href={file(client.id, 'report/projects')}>PDF</Button>}{add}</>}>
        <Table<ProjectRow>
          rows={data?.rows} rowKey={(p) => p.id} onRow={(p) => setOpen(p.id)} current={open}
          empty={<Empty icon={HardHat} title="Noch kein Projekt" action={add}>Ein Projekt ist ein Kostenträger mit Auftragssumme, Nachträgen und Zahlungsplan. Kosten kommen aus den Buchungen mit diesem Kostenträger.</Empty>}
          columns={[
            { key: 'nr', label: 'Projekt', render: (p) => <span className="block py-1.5"><span className="font-medium">{p.name}</span><span className="block text-sm text-muted">{p.nr}{p.partner && `, ${p.partner}`}</span></span> },
            { key: 'state', label: 'Stand', wide: true, value: (p) => p.acceptedOn ?? '', render: stateBadge },
            { key: 'orderValue', label: 'Auftrag', type: 'money', total: true },
            { key: 'costTotal', label: 'Kosten bisher', type: 'money', wide: true, total: true },
            { key: 'completion', label: 'Fertig', wide: true, width: 130, render: (p) => p.completion !== null && <span className="flex items-center gap-2"><span className="w-14 shrink-0 text-right tabular-nums">{percentText(p.completion)}</span><span className="flex-1"><Progress value={p.completion / 100} /></span></span> },
            { key: 'billedNet', label: 'Berechnet', type: 'money', wide: true, total: true },
            { key: 'result', label: 'Ergebnis erwartet', type: 'money', render: (p) => <Money cents={p.result} signed /> },
          ]}
        />
      </Card>
      {open !== null && <ProjectSheet id={open} onClose={() => setOpen(null)} />}
      {adding && data && <ProjectForm units={data.units} onClose={(id) => (setAdding(false), id && setOpen(id))} />}
    </>
  )
}
