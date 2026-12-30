import { useState } from 'react'
import { Network, Settings2 } from 'lucide-react'
import { careTypes, type CareType } from '~/core/industry/health/care.ts'
import type { Split } from '~/core/industry/health/costing.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Button, Callout, Card, Checkbox, Dialog, Empty, Field, Fields, Form, Money, NumberInput, Spinner, Table } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import type { HealthSettings } from './Overview.tsx'

type Data = Out<'industry', 'healthCosting'>
type Branch = Data['branches'][number]
type Item = Data['objects'][number]
type Center = Data['centers'][number]
const uses = ['Pflege', 'Unterkunft', 'Zusatz', 'Investition'] as const

/** Kosten- und Leistungsrechnung, § 7 PBV. */
export function CareCosting({ settings }: { settings: HealthSettings }) {
  const range = useRange()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.healthCosting.use(range)
  const [dialog, setDialog] = useState<'centers' | 'split' | null>(null)
  if (!data) return <Spinner />
  const create = mayWrite && <Button look="primary" onClick={() => setDialog('centers')}>Kostenstellen anlegen</Button>
  const none = data.centers.length === 0
  return (
    <>
      {none && <Card><Empty icon={Network} title="Noch keine Kostenstellen für die Pflege" action={create}>Jede zugelassene Einrichtung braucht eine Kosten- und Leistungsrechnung (§ 7 PBV). Die Kostenstellen folgen dem Muster der Anlage 5. Danach buchen Sie Kosten mit der Kostenstelle.</Empty></Card>}
      {!none && data.open !== 0 && (
        <Callout tone="warn" title={`${formatEuro(data.open)} Kosten ohne Kostenstelle der Pflege`}>
          {data.loose.slice(0, 4).map((l) => `${l.nr ? `${l.nr} ${l.name ?? ''}`.trim() : 'Ohne Kostenstelle'}: ${formatEuro(l.amount)}`).join(', ')}. Eigene Kostenstellen zählen mit, sobald sie einer Stelle der Anlage 5 untergeordnet sind.
        </Callout>
      )}
      {!none && data.problem === 'days' && <Callout tone="warn" title="Belegungstage fehlen">Ohne sie lassen sich die gemeinsamen Kosten nicht auf die Pflegegrade verteilen. Bitte unter „Belegung“ eintragen.</Callout>}
      {data.branches.length > 0 && !none && (
        <Card flush title="Betriebszweige">
          <Table<Branch>
            rows={data.branches} rowKey={(b) => b.key}
            columns={[
              { key: 'label', label: 'Betriebszweig', sortable: false }, { key: 'income', label: 'Erträge', type: 'money', total: true }, { key: 'own', label: 'Eigene Kosten', type: 'money', wide: true, total: true },
              { key: 'shared', label: 'Gemeinsame Kosten', type: 'money', wide: true, total: true, render: (b) => <Money cents={b.shared} blankZero /> }, { key: 'result', label: 'Ergebnis', type: 'money', total: true, render: (b) => <Money cents={b.result} signed /> },
            ]}
          />
        </Card>
      )}
      {data.objects.length > 0 && !none && (
        <Card flush title="Kostenträger im Heim">
          <Table<Item>
            rows={data.objects} rowKey={(o) => o.key}
            columns={[
              { key: 'label', label: 'Kostenträger', sortable: false }, { key: 'days', label: 'Tage', type: 'number', wide: true, sortable: false, render: (o) => o.days?.toLocaleString('de-DE') },
              { key: 'income', label: 'Erträge', type: 'money', total: true }, { key: 'cost', label: 'Kosten', type: 'money', wide: true, total: true }, { key: 'result', label: 'Ergebnis', type: 'money', total: true, render: (o) => <Money cents={o.result} signed /> },
              { key: 'costPerDay', label: 'Kosten je Tag', type: 'money', wide: true },
            ]}
          />
          <p className="px-4 py-3 text-muted">Unterkunft und Verpflegung verteilt sich nach Tagen, die Pflege nach Tagen und Gewicht. In der ambulanten Pflege sind die Leistungskomplexe der Kassen Kostenträger. Sie kommen aus Ihrem Abrechnungsprogramm.</p>
        </Card>
      )}
      {!none && (
        <Card flush title="Kostenstellen" actions={mayWrite && <><Button onClick={() => setDialog('centers')}>Weitere anlegen</Button><Button icon={Settings2} onClick={() => setDialog('split')}>Aufteilung</Button></>}>
          <Table<Center>
            rows={data.centers.filter((c) => c.amount !== 0)} rowKey={(c) => c.nr} empty={<p className="px-4 py-6 text-muted text-center">Auf diese Kostenstellen ist noch nichts gebucht.</p>}
            columns={[
              { key: 'nr', label: 'Nr.', width: 70 }, { key: 'name', label: 'Kostenstelle' },
              { key: 'split', label: 'Arbeitet für', sortable: false, wide: true, render: (c) => (c.split ? c.split.flatMap((p, i) => (p ? [`${uses[i]}${p === 100 ? '' : ` ${p} %`}`] : [])).join(', ') : 'direkt') },
              { key: 'amount', label: 'Kosten', type: 'money', total: true },
            ]}
          />
        </Card>
      )}
      {dialog === 'centers' && <CenterDialog settings={settings} onClose={() => setDialog(null)} />}
      {dialog === 'split' && <SplitDialog data={data} onClose={() => setDialog(null)} />}
    </>
  )
}

function CenterDialog({ settings, onClose }: { settings: HealthSettings; onClose: () => void }) {
  const { clientId } = useRange()
  const [types, setTypes] = useState<CareType[]>([settings.care])
  const create = api.industry.healthCreateCenters.useMutation({ success: (r) => (r.added ? `${r.added} Kostenstellen angelegt` : 'Alle Kostenstellen gibt es schon'), onSuccess: onClose })
  return (
    <Dialog open title="Kostenstellen anlegen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="care-centers" disabled={types.length === 0} busy={create.isPending}>Anlegen</Button></>}>
      <Form id="care-centers" onSubmit={() => create.mutate({ clientId, types })}>
        <p className="text-muted mb-3">Angelegt werden die allgemeinen Stellen, die Versorgung und je Pflegegrad eine Stelle für diese Leistungen:</p>
        <div className="grid gap-1">{(Object.entries(careTypes) as [CareType, string][]).map(([type, label]) => <Checkbox key={type} checked={types.includes(type)} label={label} onChange={(on) => setTypes(on ? [...types, type] : types.filter((t) => t !== type))} />)}</div>
      </Form>
    </Dialog>
  )
}

function SplitDialog({ data, onClose }: { data: Data; onClose: () => void }) {
  const { clientId } = useRange()
  const shared = data.centers.filter((c) => c.split)
  const [splits, setSplits] = useState<Record<string, Split>>(() => Object.fromEntries(shared.map((c) => [c.nr, c.split!])))
  const [weights, setWeights] = useState(data.weights)
  const save = api.industry.healthSaveCosting.useMutation({ success: 'Aufteilung gespeichert', onSuccess: onClose })
  const wrong = shared.find((c) => sum(splits[c.nr]!) !== 100)
  return (
    <Dialog
      open size="lg" title="Aufteilung der gemeinsamen Kosten" onClose={onClose}
      footer={<><span className="mr-auto text-muted">{wrong ? `${wrong.name}: ${sum(splits[wrong.nr]!)} % statt 100 %` : ''}</span><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="care-split" disabled={Boolean(wrong)} busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="care-split" onSubmit={() => save.mutate({ clientId, splits, weights })}>
        <p className="text-muted mb-3">Wofür arbeitet eine Kostenstelle, in Prozent? Die Werte sind ein Vorschlag. Maßgeblich ist der Rahmenvertrag Ihres Landes (§ 75 SGB XI).</p>
        <div className="overflow-x-auto">
          <div className="grid grid-cols-[minmax(10rem,1fr)_repeat(4,5.5rem)] gap-2 items-center min-w-[34rem]">
            <span />{uses.map((u) => <span key={u} className="text-sm text-muted">{u}</span>)}
            {shared.flatMap((c) => [
              <span key={c.nr}>{c.nr} {c.name}</span>,
              ...uses.map((u, i) => <NumberInput key={`${c.nr}${u}`} aria-label={`${c.name}, ${u}`} digits={0} value={splits[c.nr]![i]!} onChange={(n) => setSplits({ ...splits, [c.nr]: splits[c.nr]!.with(i, n ?? 0) as Split })} />),
            ])}
          </div>
        </div>
        <h3 className="font-semibold mt-5 mb-1">Gewicht je Pflegegrad</h3>
        <p className="text-muted mb-3">Wie viel Pflegearbeit macht ein Tag im Vergleich zu Pflegegrad 1? Mit 1 überall zählen nur die Tage.</p>
        <Fields columns={3}>{weights.map((w, i) => <Field key={i} label={`Pflegegrad ${i + 1}`}><NumberInput value={w} onChange={(n) => setWeights(weights.with(i, n ?? 0))} /></Field>)}</Fields>
      </Form>
    </Dialog>
  )
}
