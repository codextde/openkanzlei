import { useState } from 'react'
import { Copy, Package, Plus } from 'lucide-react'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Menu, Page, Spinner, Stat, Stats, Table, Tabs } from '../../kit/index.ts'
import { Calculations } from './Calculations.tsx'
import { CenterForm } from './CenterForm.tsx'
import { PlanFromYear } from './Centers.tsx'
import { CenterSheet } from './CenterSheet.tsx'
import { OpenLines } from './OpenLines.tsx'
import { Dense, percent, RangeExport, sumRow, useRange, Whole } from './shared.tsx'

type Project = Out<'costing', 'projects'>[number]

export default function Units() {
  const range = useRange()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [tab, setTab] = useState<'margins' | 'projects' | 'open' | 'price'>('margins')
  const [shown, setShown] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [planning, setPlanning] = useState(false)
  const open = api.costing.openLines.use({ ...range, dimension: 2 })
  const units = api.costing.centers.use({ clientId: range.clientId, dimension: 2 })
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Kostenträger anlegen</Button>
  return (
    <Page
      title="Kostenträger"
      hint={tab === 'projects' ? 'Alle Jahre' : tab === 'price' ? 'Zuschlagskalkulation' : period.label}
      actions={tab === 'price' ? undefined : (
        <>
          <RangeExport report="deckungsbeitrag" />
          {mayWrite && <Menu trigger={(p) => <Button {...p}>Mehr</Button>} items={[{ label: 'Plan aus dem Vorjahr', icon: Copy, onSelect: () => setPlanning(true) }]} />}
          {tab !== 'open' && add}
        </>
      )}
    >
      <Tabs value={tab} onChange={setTab} items={[{ value: 'margins', label: 'Deckungsbeitrag' }, { value: 'projects', label: 'Projekte', count: units.data?.length }, { value: 'open', label: 'Ohne Kostenträger', count: open.data?.length }, { value: 'price', label: 'Kalkulation' }]} />
      {tab === 'open' && <OpenLines dimension={2} />}
      {tab === 'price' && <Calculations />}
      {tab === 'margins' && (units.data?.length === 0 ? <Card><Empty icon={Package} title="Noch keine Kostenträger" action={add}>Kostenträger sind Aufträge, Projekte oder Produkte. Hier sehen Sie, was jeder davon übrig lässt.</Empty></Card> : <Margins onOpen={setShown} />)}
      {tab === 'projects' && <Projects onOpen={setShown} empty={add} />}
      {shown && <CenterSheet dimension={2} nr={shown} onClose={() => setShown(null)} />}
      {adding && <CenterForm dimension={2} onClose={() => setAdding(false)} />}
      {planning && <PlanFromYear dimension={2} onClose={() => setPlanning(false)} />}
    </Page>
  )
}

function Margins({ onOpen }: { onOpen: (nr: string) => void }) {
  const range = useRange()
  const { data } = api.costing.margins.use(range)
  if (!data) return <Spinner />
  const row = (id: string) => data.rows.find((r) => r.id === id)
  const output = row('output')
  const share = (id: string) => (output?.total ? percent(((row(id)?.total ?? 0) * 100) / output.total) : undefined)
  return (
    <>
      <Stats>
        <Stat label="Erlöse" value={formatEuro(output?.total ?? 0)} />
        <Stat label="Deckungsbeitrag I" value={formatEuro(row('db1')?.total ?? 0)} delta={share('db1') && `${share('db1')} der Erlöse, nach Material`} />
        <Stat label="Deckungsbeitrag II" value={formatEuro(row('db2')?.total ?? 0)} delta={share('db2') && `${share('db2')} der Erlöse, nach Löhnen`} />
        <Stat label="Betriebsergebnis" value={formatEuro(row('db3')?.total ?? 0)} delta={share('db3') && `${share('db3')} der Erlöse, nach allen Kosten`} />
      </Stats>
      <Card flush className="overflow-hidden">
        <Dense>
          <Table
            rows={data.rows} rowKey={(r) => r.id} rowClass={(r) => (r.kind === 'sum' ? sumRow : undefined)}
            columns={[
              { key: 'label', label: 'In Euro', sortable: false, render: (r) => (r.kind === 'cost' ? <span className="text-muted">– {r.label}</span> : r.label) },
              ...data.columns.map((c) => ({ key: c.nr, type: 'number' as const, sortable: false, label: <button type="button" className="text-right font-medium hover:text-accent whitespace-normal max-w-32 leading-tight py-1.5" onClick={() => onOpen(c.nr)}>{c.nr}<span className="block font-normal text-faint">{c.name}</span></button>, render: (r: (typeof data.rows)[number]) => <Whole cents={r.values[c.nr] ?? 0} signed={r.kind === 'sum'} /> })),
              { key: 'open', label: 'Nicht zugeordnet', type: 'number', sortable: false, render: (r) => <Whole cents={r.open} muted /> },
              { key: 'total', label: 'Gesamt', type: 'number', sortable: false, render: (r) => <b><Whole cents={r.total} signed={r.kind === 'sum'} /></b> },
            ]}
          />
        </Dense>
      </Card>
      <p className="text-sm text-muted">Deckungsbeitrag I: Erlöse ohne Material. II: auch ohne Löhne, die auf dem Kostenträger stehen. III: auch ohne alle weiteren direkten Kosten. In der Spalte „Gesamt“ steht am Ende das Betriebsergebnis.</p>
    </>
  )
}

function Projects({ onOpen, empty }: { onOpen: (nr: string) => void; empty: React.ReactNode }) {
  const { clientId } = useRange()
  const { data } = api.costing.projects.use({ clientId })
  const settings = api.costing.settings.use({ clientId })
  const noRates = settings.data && Object.values(settings.data.rates).every((r) => r === 0)
  return (
    <>
      {noRates && <Callout tone="warn" actions={<Button href="/bab">Zum BAB</Button>}>Ohne Zuschlagssätze fehlen die Gemeinkosten in den Ergebnissen. Die Sätze kommen aus dem BAB.</Callout>}
      <Card flush className="overflow-hidden">
        <Table<Project>
          rows={data} rowKey={(p) => p.nr} onRow={(p) => onOpen(p.nr)}
          empty={<Empty icon={Package} title="Noch keine Projekte" action={empty}>Legen Sie einen Kostenträger je Auftrag an. Erlöse und Kosten kommen aus den Buchungen.</Empty>}
          columns={[
            { key: 'name', label: 'Projekt', render: (p) => <span className="inline-flex items-center gap-2"><span className="font-medium whitespace-nowrap">{p.nr}</span> <span className="block max-w-52 truncate" title={p.name}>{p.name}</span> {p.status === 'abgeschlossen' && <Badge>Fertig</Badge>}</span> },
            { key: 'partner', label: 'Kunde', wide: true, render: (p) => <span className="block max-w-36 truncate text-muted" title={p.partner ?? undefined}>{p.partner}</span> },
            { key: 'revenue', label: 'Erlöse', type: 'number', render: (p) => <Whole cents={p.revenue} />, wide: true },
            { key: 'direct', label: 'Einzelkosten', type: 'number', value: (p) => p.material + p.wages + p.other, render: (p) => <Whole cents={p.material + p.wages + p.other} />, wide: true },
            { key: 'overhead', label: 'Gemeinkosten', type: 'number', render: (p) => <Whole cents={p.overhead} muted />, wide: true },
            { key: 'result', label: 'Ergebnis', type: 'number', render: (p) => <b><Whole cents={p.result} signed /></b>, total: <Whole cents={sum((data ?? []).map((p) => p.result))} signed /> },
            { key: 'margin', label: 'Marge', type: 'number', render: (p) => percent(p.margin) },
            { key: 'used', label: 'Vom Plan', type: 'number', wide: true, render: (p) => <span className={(p.used ?? 0) > 100 ? 'text-bad' : ''}>{percent(p.used, 0)}</span> },
          ]}
        />
      </Card>
    </>
  )
}
