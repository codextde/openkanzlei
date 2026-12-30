import { useState } from 'react'
import { DoorOpen, FileText, Pencil, Plus } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { dueTotal, termsAt } from '~/core/industry/estate/lease.ts'
import { api } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Badge, Button, Card, confirm, Dialog, Empty, Facts, Field, Fields, Form, Money, NumberInput, Sheet, Spinner, Table, TextInput } from '../../../kit/index.ts'
import { type EstateObject, ObjectForm } from './ObjectForm.tsx'
import { areaText, file, Lines } from './shared.tsx'
import { UnitSheet } from './UnitSheet.tsx'

export type Unit = EstateObject['units'][number]
export type Lease = EstateObject['leases'][number]
const leaseNow = (o: EstateObject, unitId: number): Lease | undefined => o.leases.find((l) => l.unitId === unitId && l.start <= today() && (l.end === null || l.end >= today()))

export function ObjectSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [editing, setEditing] = useState<'object' | 'unit' | null>(null)
  const [unit, setUnit] = useState<number | null>(null)
  const { data: o } = api.industry.estateObject.use({ clientId: client.id, id })
  const { data: h } = api.industry.estateHouse.use({ clientId: client.id, objectId: id, fiscalYearId: year.id })
  const remove = api.industry.estateRemoveObject.useMutation({ success: 'Objekt gelöscht', onSuccess: onClose })
  if (!o) return <Sheet open size="lg" title="Objekt" onClose={onClose}><Spinner /></Sheet>
  const weg = o.kind === 'weg'
  return (
    <Sheet
      open size="lg" title={o.name} hint={[o.street, [o.zip, o.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')} onClose={onClose}
      footer={mayWrite && <><Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: `${o.name} löschen?`, text: 'Einheiten, Verträge, Zähler und Abrechnungen gehen verloren.', action: 'Löschen' })) && remove.mutate({ clientId: client.id, id })}>Löschen</Button><Button icon={Pencil} onClick={() => setEditing('object')}>Ändern</Button></>}
    >
      <div className="grid gap-4">
        <Card flush title="Einheiten" actions={mayWrite && <Button icon={Plus} onClick={() => setEditing('unit')}>Einheit anlegen</Button>}>
          <Table<Unit>
            rows={o.units} rowKey={(u) => u.id} onRow={(u) => setUnit(u.id)}
            empty={<Empty icon={DoorOpen} title="Noch keine Einheit">Legen Sie jede Wohnung mit Fläche an, bei Eigentum auch mit ihrem Miteigentumsanteil.</Empty>}
            columns={[
              { key: 'nr', label: 'Einheit', render: (u) => <Lines main={u.nr} sub={u.name} /> },
              { key: 'who', label: weg ? 'Eigentümer' : 'Mieter', value: (u) => leaseNow(o, u.id)?.partner ?? '', render: (u) => leaseNow(o, u.id)?.partner ?? <Badge tone="warn">Leer</Badge> },
              { key: 'area', label: 'Fläche', type: 'number', wide: true, render: (u) => areaText(u.area) },
              ...(weg ? [{ key: 'mea', label: 'Anteil', type: 'number' as const, wide: true }] : []),
              { key: 'monthly', label: 'Im Monat', type: 'money', value: (u) => { const t = termsAt(leaseNow(o, u.id)?.terms ?? [], today().slice(0, 7)); return t ? dueTotal(t) : 0 }, total: true },
            ]}
          />
        </Card>
        {Boolean(o.books) && h && (
          <Card title={`Hauskonto ${year.name}`} actions={<Button icon={FileText} href={file(client.id, `house/${o.id}/${year.id}`)}>PDF</Button>}>
            {h.income.length + h.costs.length === 0 ? <p className="text-muted">Noch keine Buchungen mit der Kostenstelle {o.cost1}.</p> : (
              <div className="grid gap-x-10 gap-y-5 md:grid-cols-2">
                <div><h3 className="font-semibold mb-2">Einnahmen</h3><Facts items={[...h.income.map((r): [string, React.ReactNode] => [r.name, <Money cents={r.amount} />]), ['Summe', <strong><Money cents={h.totalIncome} /></strong>]]} /></div>
                <div><h3 className="font-semibold mb-2">Ausgaben</h3><Facts items={[...h.costs.map((r): [string, React.ReactNode] => [r.name, <Money cents={r.amount} />]), ['Summe', <strong><Money cents={h.totalCosts} /></strong>]]} /></div>
              </div>
            )}
            <div className="mt-5 pt-3 border-t border-line"><Facts items={[['Überschuss', <strong><Money cents={h.totalIncome - h.totalCosts} signed /></strong>], [`Bankkonto ${o.bank ?? ''} am ${formatDate(h.until)}`, h.bank !== null && <Money cents={h.bank} signed />]]} /></div>
          </Card>
        )}
        {h && h.arrears.length > 0 && <Card title="Rückstände"><Facts items={h.arrears.map((a) => [`${a.partner}, seit ${formatDate(a.since)}`, <Money cents={a.open} className="text-bad" />])} /></Card>}
        {o.note && <Card title="Notiz"><p className="whitespace-pre-line">{o.note}</p></Card>}
      </div>
      {editing === 'object' && <ObjectForm object={o} onClose={() => setEditing(null)} />}
      {editing === 'unit' && <UnitForm objectId={o.id} weg={weg} onClose={() => setEditing(null)} />}
      {unit !== null && o.units.some((u) => u.id === unit) && <UnitSheet object={o} unit={o.units.find((u) => u.id === unit)!} onClose={() => setUnit(null)} />}
    </Sheet>
  )
}

export function UnitForm({ objectId, unit: u, weg, onClose }: { objectId: number; unit?: Unit; weg: boolean; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [form, setForm] = useState({ nr: u?.nr ?? '', name: u?.name ?? '', area: u?.area ?? (null as number | null), mea: u?.mea ?? (null as number | null) })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.industry.estateSaveUnit.useMutation({ success: 'Einheit gespeichert', onSuccess: onClose })
  return (
    <Dialog open title={u ? `Einheit ${u.nr}` : 'Einheit anlegen'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="unit" busy={save.isPending}>Speichern</Button></>}>
      <Form id="unit" onSubmit={() => save.mutate({ clientId, id: u?.id, objectId, nr: form.nr, name: form.name || null, area: form.area ?? 0, mea: form.mea ?? 0 })}>
        <Fields>
          <Field label="Kürzel"><TextInput value={form.nr} onChange={(nr) => set({ nr })} placeholder="Zum Beispiel EG links" autoFocus /></Field>
          <Field label="Beschreibung"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Wohnfläche in m²" hint="Bei einem Stellplatz 0"><NumberInput value={form.area} onChange={(area) => set({ area })} /></Field>
          {weg && <Field label="Miteigentumsanteil" hint="Aus der Teilungserklärung, zum Beispiel 380 von 1.000"><NumberInput value={form.mea} onChange={(mea) => set({ mea })} /></Field>}
        </Fields>
      </Form>
    </Dialog>
  )
}
