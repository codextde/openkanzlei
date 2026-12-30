import { useState } from 'react'
import { Copy, Layers, Plus } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useCan, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, Dialog, Empty, Field, Form, Menu, NumberInput, Page, Stat, Stats, Table, Tabs } from '../../kit/index.ts'
import { formatEuro } from '~/core/money.ts'
import { CenterForm } from './CenterForm.tsx'
import { CenterSheet } from './CenterSheet.tsx'
import { Imputed } from './Imputed.tsx'
import { OpenLines } from './OpenLines.tsx'
import { Deviation, RangeExport, useRange, Whole } from './shared.tsx'

type Row = Out<'costing', 'centerFigures'>['rows'][number]
export const areaNames: Record<string, string> = { general: 'Allgemein', material: 'Material', production: 'Fertigung', admin: 'Verwaltung', sales: 'Vertrieb', none: '' }

/** Children directly under their parent, with their depth. */
export function treeOrder<T extends { nr: string; parent: string | null }>(rows: T[]): (T & { depth: number })[] {
  const known = new Set(rows.map((r) => r.nr))
  const walk = (parent: string | null, depth: number): (T & { depth: number })[] => rows.filter((r) => (r.parent && known.has(r.parent) ? r.parent : null) === parent).flatMap((r) => [{ ...r, depth }, ...walk(r.nr, depth + 1)])
  return walk(null, 0)
}

export default function Centers() {
  const range = useRange()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [tab, setTab] = useState<'list' | 'open' | 'imputed'>('list')
  const [shown, setShown] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [planning, setPlanning] = useState(false)
  const figures = api.costing.centerFigures.use({ ...range, dimension: 1 })
  const open = api.costing.openLines.use({ ...range, dimension: 1 })
  const rows = figures.data && treeOrder(figures.data.rows.filter((r) => r.active || r.costs || r.before))
  const booked = rows?.reduce((n, r) => n + r.costs, 0) ?? 0
  const plan = rows?.reduce((n, r) => n + r.plan, 0) ?? 0
  const missing = open.data?.reduce((n, l) => n + l.amount, 0) ?? 0
  return (
    <Page
      title="Kostenstellen"
      hint={period.label}
      actions={
        <>
          <RangeExport report="uebersicht" params={{ dimension: 1 }} />
          {mayWrite && <Menu trigger={(p) => <Button {...p}>Mehr</Button>} items={[{ label: 'Plan aus dem Vorjahr', icon: Copy, onSelect: () => setPlanning(true) }]} />}
          {mayWrite && tab === 'list' && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Kostenstelle anlegen</Button>}
        </>
      }
    >
      <Tabs value={tab} onChange={setTab} items={[{ value: 'list', label: 'Kostenstellen' }, { value: 'open', label: 'Ohne Kostenstelle', count: open.data?.length }, { value: 'imputed', label: 'Kalkulatorische Kosten' }]} />
      {tab === 'open' && <OpenLines dimension={1} />}
      {tab === 'imputed' && <Imputed />}
      {tab === 'list' && (
        <>
          <Stats>
            <Stat label="Kosten auf Kostenstellen" value={formatEuro(booked)} />
            <Stat label="Plan" value={plan ? formatEuro(plan) : '–'} delta={plan ? `${booked > plan ? '+' : ''}${formatEuro(booked - plan)} zum Plan` : 'Noch nicht geplant'} tone={plan ? (booked > plan * 1.05 ? 'bad' : 'good') : 'plain'} />
            <Stat label="Ohne Kostenstelle" value={formatEuro(missing)} delta={open.data?.length ? `${open.data.length} Buchungen` : 'Alles zugeordnet'} tone={open.data?.length ? 'warn' : 'good'} />
          </Stats>
          <Card flush className="overflow-hidden">
            <Table<Row & { depth: number }>
              rows={rows}
              rowKey={(r) => r.nr}
              onRow={(r) => setShown(r.nr)}
              columns={[
                { key: 'nr', label: 'Kostenstelle', sortable: false, render: (r) => <span className="flex items-baseline gap-2.5" style={{ paddingLeft: r.depth * 18 }}><span className="font-medium">{r.nr}</span><span>{r.name}</span>{r.id === null && <Badge tone="warn">Nicht angelegt</Badge>}{!r.active && <Badge>Nicht aktiv</Badge>}</span> },
                { key: 'area', label: 'Bereich', wide: true, value: (r) => areaNames[r.area] },
                { key: 'responsible', label: 'Verantwortlich', wide: true },
                { key: 'costs', label: 'Ist', type: 'money', total: true },
                { key: 'plan', label: 'Plan', type: 'money', wide: true, total: true, render: (r) => <Whole cents={r.plan} /> },
                { key: 'deviation', label: 'Abweichung', type: 'money', wide: true, value: (r) => r.costs - r.plan, render: (r) => (r.plan ? <Deviation actual={r.costs} plan={r.plan} cost /> : null) },
                { key: 'before', label: 'Vorjahr', type: 'money', wide: true, total: true, render: (r) => <Whole cents={r.before} muted /> },
                { key: 'allocated', label: 'Umlage', type: 'money', wide: true, render: (r) => <Whole cents={r.allocated} /> },
              ]}
              empty={<Empty icon={Layers} title="Noch keine Kostenstellen" action={mayWrite && <Button look="primary" onClick={() => setAdding(true)}>Kostenstelle anlegen</Button>}>Kostenstellen zeigen, wo im Betrieb die Kosten entstehen: Werkstatt, Montage, Verwaltung.</Empty>}
            />
          </Card>
          {figures.data && figures.data.rows.some((r) => r.area === 'none' && r.costs) && <Callout tone="warn">Für die Zuschlagssätze braucht jede Kostenstelle einen Bereich. Er steht in den Stammdaten der Kostenstelle.</Callout>}
        </>
      )}
      {shown && <CenterSheet dimension={1} nr={shown} onClose={() => setShown(null)} />}
      {adding && <CenterForm dimension={1} onClose={() => setAdding(false)} />}
      {planning && <PlanFromYear dimension={1} onClose={() => setPlanning(false)} />}
    </Page>
  )
}

export function PlanFromYear({ dimension, onClose }: { dimension: 1 | 2; onClose: () => void }) {
  const { clientId, fiscalYearId } = useRange()
  const [change, setChange] = useState<number | null>(3)
  const save = api.costing.planFromLastYear.useMutation({ success: 'Plan übernommen', onSuccess: onClose })
  return (
    <Dialog open size="sm" title="Plan aus dem Vorjahr" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="plan-year" busy={save.isPending}>Plan übernehmen</Button></>}>
      <Form id="plan-year" onSubmit={() => save.mutate({ clientId, fiscalYearId, dimension, percent: change ?? 0 })}>
        <Field label="Veränderung zum Vorjahr in Prozent" hint="Die Werte des Vorjahres werden je Monat und Kostenart übernommen. Ein vorhandener Plan des Jahres wird ersetzt."><NumberInput value={change} onChange={setChange} /></Field>
      </Form>
    </Dialog>
  )
}
