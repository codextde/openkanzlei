import { useState } from 'react'
import { Building2, Pencil, Plus } from 'lucide-react'
import { sum } from '~/core/money.ts'
import { api } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Badge, Button, Card, Empty, Money, Spinner, Stat, Stats, Table } from '../../../kit/index.ts'
import { billed, nextStage, type SiteRow, type UnitRow } from './shared.tsx'
import { ProgressForm } from './ProgressForm.tsx'
import { SiteForm } from './SiteForm.tsx'
import { UnitForm } from './UnitForm.tsx'
import { UnitSheet } from './UnitSheet.tsx'

const badge = (u: UnitRow) => {
  if (u.excess > 0) return <Badge tone="bad">Zu viel erhalten</Badge>
  if (u.final && u.final.state !== 'planned') return <Badge tone="good">Abgerechnet</Badge>
  if (u.handoverOn) return <Badge tone="warn">Übergeben</Badge>
  if (!u.contractOn) return <Badge>Frei</Badge>
  if (u.open.length) return <Badge tone="warn">Voraussetzung fehlt</Badge>
  return nextStage(u) ? <Badge tone="accent">Rate fällig</Badge> : <Badge>Verkauft</Badge>
}

export default function Sites() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const [open, setOpen] = useState<number | null>(null)
  const [form, setForm] = useState<{ kind: 'site' | 'progress' | 'unit'; site: SiteRow | null } | null>(null)
  const { data } = api.industry.devSites.use({ clientId: client.id })
  const all = data?.flatMap((s) => s.units) ?? []
  const unit = all.find((u) => u.id === open)
  const sold = all.filter((u) => u.contractOn)
  const add = mayWrite && <Button look={data?.length ? undefined : 'primary'} icon={Plus} onClick={() => setForm({ kind: 'site', site: null })}>Bauvorhaben anlegen</Button>
  if (!data) return <Spinner />
  return (
    <>
      {all.length > 0 && (
        <Stats>
          <Stat label="Verkauft" value={<Money cents={sum(sold.map((u) => u.total))} euro />} delta={`${sold.length} von ${all.length} Einheiten`} />
          <Stat label="Von Käufern erhalten" value={<Money cents={sum(all.map((u) => u.received))} euro />} />
          <Stat label="Jetzt zu berechnen" value={<Money cents={sum(all.flatMap((u) => (nextStage(u) ? u.stages.filter((s) => s.bill.state === 'planned' && s.reachedOn).map((s) => s.amount - s.kept) : [])))} euro />} delta="Raten mit fertigem Bauabschnitt" />
        </Stats>
      )}
      {data.length === 0 && (
        <Card><Empty icon={Building2} title="Noch kein Bauvorhaben" action={add}>Ein Bauvorhaben ist ein Kostenträger mit Wohnungen oder Häusern. Raten, Bestand und Vorsteuer rechnen sich aus Baufortschritt und Buchungen.</Empty></Card>
      )}
      {data.map((s) => (
        <Card
          key={s.id} flush title={`${s.nr} ${s.name}`}
          actions={mayWrite && (
            <>
              <Button look="quiet" icon={Pencil} aria-label={`${s.name} ändern`} onClick={() => setForm({ kind: 'site', site: s })} />
              <Button onClick={() => setForm({ kind: 'progress', site: s })}>Baufortschritt</Button>
              <Button icon={Plus} onClick={() => setForm({ kind: 'unit', site: s })}>Einheit</Button>
            </>
          )}
        >
          <Table<UnitRow>
            rows={s.units} rowKey={(u) => u.id} onRow={(u) => setOpen(u.id)} current={open}
            empty={<p className="px-4 py-6 text-muted text-center">Noch keine Wohnungen oder Häuser angelegt.</p>}
            columns={[
              { key: 'nr', label: 'Einheit', render: (u) => <span className="block py-1.5"><span className="font-medium">{u.nr} {u.name}</span><span className="block text-sm text-muted">{u.buyer ?? 'Noch nicht verkauft'}</span></span> },
              { key: 'state', label: 'Stand', sortable: false, render: badge },
              { key: 'total', label: 'Preis', type: 'money', total: true },
              { key: 'stages', label: 'Raten berechnet', wide: true, value: billed, render: (u) => u.contractOn && `${billed(u)} von ${u.stages.length}` },
              { key: 'received', label: 'Erhalten', type: 'money', wide: true, total: true, render: (u) => <Money cents={u.received} blankZero /> },
            ]}
          />
        </Card>
      ))}
      {data.length > 0 && add && <div>{add}</div>}
      {unit && <UnitSheet unit={unit} site={data.find((s) => s.id === unit.siteId)!} onClose={() => setOpen(null)} />}
      {form?.kind === 'site' && <SiteForm site={form.site} onClose={() => setForm(null)} />}
      {form?.kind === 'progress' && <ProgressForm site={form.site!} onClose={() => setForm(null)} />}
      {form?.kind === 'unit' && <UnitForm site={form.site!} onClose={(id) => (setForm(null), id && setOpen(id))} />}
    </>
  )
}
