import { useState } from 'react'
import { Gauge, Plus } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Badge, Button, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, NumberInput, Select, Spinner, Table, TextInput } from '../../../kit/index.ts'
import { branch } from '../place.ts'
import type { EstateObject } from './ObjectForm.tsx'
import { Lines, ObjectPicker, useObject } from './shared.tsx'

type Meter = EstateObject['meters'][number]
const kinds = { heat: 'Heizung', hotWater: 'Warmwasser', water: 'Kaltwasser' }
const units = { heat: 'kWh', hotWater: 'm³', water: 'm³' }
const n = (value: number) => value.toLocaleString('de-DE', { maximumFractionDigits: 3 })

export default function Meters() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const { ready, list, object: chosen, choose } = useObject()
  const [dialog, setDialog] = useState<'meter' | 'reading' | null>(null)
  const { data: o } = api.industry.estateObject.use(chosen ? { clientId: client.id, id: chosen.id } : false)
  const remove = api.industry.estateRemoveMeter.useMutation({ success: 'Zähler gelöscht' })
  if (!ready) return <Spinner />
  if (!chosen) return <Card><Empty icon={Gauge} title="Noch kein Objekt" action={<Button href={branch(client.id, 'estate', 'objekte')}>Zu den Objekten</Button>}>Zähler gehören zu den Einheiten eines Objekts.</Empty></Card>
  const unitOf = (m: Meter) => o?.units.find((u) => u.id === m.unitId)?.nr ?? ''
  return (
    <>
      <ObjectPicker list={list} value={chosen.id} onChange={choose} />
      <Card flush title="Zähler" actions={mayWrite && <><Button icon={Plus} onClick={() => setDialog('meter')}>Zähler</Button>{o && o.meters.length > 0 && <Button look="primary" onClick={() => setDialog('reading')}>Ablesen</Button>}</>}>
        <Table<Meter>
          rows={o?.meters} rowKey={(m) => m.id}
          empty={<Empty icon={Gauge} title="Noch keine Zähler">Mit Zählern für Wärme und Wasser verteilt die Abrechnung nach Verbrauch. Bei Heizkosten ist das Pflicht (§ 6 HeizkostenV).</Empty>}
          columns={[
            { key: 'unit', label: 'Einheit', value: unitOf, render: (m) => <Lines main={unitOf(m)} sub={`${kinds[m.kind]}, ${m.nr}`} /> },
            { key: 'readings', label: 'Ablesungen', sortable: false, render: (m) => <span className="flex flex-wrap gap-1.5 py-1.5">{m.readings.length ? m.readings.slice(-4).map((r) => <Badge key={r.id}>{formatDate(r.date)}: {n(r.value)}</Badge>) : <Badge tone="warn">Noch keine</Badge>}</span> },
            { key: 'used', label: 'Verbrauch zuletzt', type: 'number', wide: true, value: (m) => (m.readings.length > 1 ? m.readings.at(-1)!.value - m.readings[0]!.value : 0), render: (m) => m.readings.length > 1 && `${n(m.readings.at(-1)!.value - m.readings.findLast((r, i) => i === 0 || r.date.slice(5) >= '12-01' && i < m.readings.length - 1)!.value)} ${units[m.kind]}` },
            ...(mayWrite ? [{ key: 'x', label: '', sortable: false, wide: true, render: (m: Meter) => <span className="flex justify-end"><Button size="sm" look="quiet" onClick={async () => (await confirm({ title: `Zähler ${m.nr} löschen?`, text: 'Alle Ablesungen gehen verloren.', action: 'Löschen' })) && remove.mutate({ clientId: client.id, id: m.id })}>Löschen</Button></span> }] : []),
          ]}
        />
      </Card>
      <p className="text-muted">Zieht jemand aus, lesen Sie am letzten Tag ab. Ohne Zwischenablesung teilt das Programm den Verbrauch nach Gradtagen oder Tagen auf (§ 9b HeizkostenV).</p>
      {dialog === 'meter' && o && <MeterForm object={o} onClose={() => setDialog(null)} />}
      {dialog === 'reading' && o && <ReadingForm object={o} onClose={() => setDialog(null)} />}
    </>
  )
}

function MeterForm({ object: o, onClose }: { object: EstateObject; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [form, setForm] = useState({ unitId: o.units[0]?.id ?? 0, kind: 'heat' as Meter['kind'], nr: '' })
  const save = api.industry.estateSaveMeter.useMutation({ success: 'Zähler angelegt', onSuccess: onClose })
  return (
    <Dialog open title="Zähler anlegen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="meter" busy={save.isPending}>Speichern</Button></>}>
      <Form id="meter" onSubmit={() => save.mutate({ clientId, ...form })}>
        <Fields>
          <Field label="Einheit"><Select value={form.unitId} onChange={(id) => setForm({ ...form, unitId: Number(id) })} options={o.units.map((u) => ({ value: u.id, label: u.nr }))} /></Field>
          <Field label="Misst"><Select value={form.kind} onChange={(kind) => setForm({ ...form, kind })} options={kinds} /></Field>
          <Field label="Zählernummer"><TextInput value={form.nr} onChange={(nr) => setForm({ ...form, nr })} autoFocus /></Field>
        </Fields>
        <p className="text-muted mt-3">Der Stand läuft fortlaufend weiter. Geräte, die jedes Jahr bei null beginnen, tragen Sie mit dem aufaddierten Wert ein.</p>
      </Form>
    </Dialog>
  )
}

function ReadingForm({ object: o, onClose }: { object: EstateObject; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [values, setValues] = useState<Record<number, number | null>>({})
  const save = api.industry.estateSaveReadings.useMutation({ success: 'Ablesung gespeichert', onSuccess: onClose })
  const typed = Object.entries(values).filter(([, v]) => v !== null)
  return (
    <Dialog open title="Ablesung eintragen" hint={o.name} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="reading" busy={save.isPending} disabled={!typed.length}>Speichern</Button></>}>
      <Form id="reading" onSubmit={() => save.mutate({ clientId, date: date ?? today(), values: typed.map(([id, value]) => ({ meterId: Number(id), value })) })}>
        <Field label="Abgelesen am" className="max-w-60 mb-4"><DateInput value={date} onChange={setDate} /></Field>
        <Fields>
          {o.meters.map((m) => {
            const last = m.readings.at(-1)
            const low = last && values[m.id] != null && values[m.id]! < last.value && (date ?? '') > last.date
            return <Field key={m.id} label={`${o.units.find((u) => u.id === m.unitId)!.nr}, ${kinds[m.kind]}`} hint={last ? `Zuletzt ${n(last.value)} ${units[m.kind]} am ${formatDate(last.date)}` : m.nr} error={low ? 'Weniger als beim letzten Mal' : undefined}><NumberInput digits={3} value={values[m.id]} onChange={(v) => setValues({ ...values, [m.id]: v })} /></Field>
          })}
        </Fields>
      </Form>
    </Dialog>
  )
}
