import { Construction, Plus } from 'lucide-react'
import { useState } from 'react'
import { available, updatedPlan } from '~/core/public/budget.ts'
import { api } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Card, Empty, Field, Fields, MoneyInput, NumberInput, Spacer, Table, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { Whole } from '../costing/shared.tsx'
import { FormDialog, type Info, ProductInput, type TownScope } from './shared.tsx'

type Measure = Info['measures'][number]
/** Investments with their plan and what has been spent this year. */
export function Measures(scope: TownScope) {
  const { clientId, year, info } = scope
  const { data } = api.public.control.use({ clientId, year })
  const [form, setForm] = useState<Measure | 'new' | null>(null)
  const mayWrite = useCan('rewe:write')
  const unit = (m: Measure) => data?.units.find((u) => u.measure === m.nr)
  return (
    <>
      <Toolbar><Spacer />{mayWrite && <Button look="primary" icon={Plus} onClick={() => setForm('new')}>Maßnahme anlegen</Button>}</Toolbar>
      <Card flush>
        <Table<Measure>
          rows={info.measures} rowKey={(m) => m.id} onRow={mayWrite ? setForm : undefined}
          columns={[
            { key: 'nr', label: 'Nummer', width: 90 }, { key: 'name', label: 'Maßnahme', render: (m) => <span className="block py-1">{m.name}<span className="block text-sm text-muted">Produkt {m.product}{m.start ? `, ${m.start}${m.end && m.end !== m.start ? ` bis ${m.end}` : ''}` : ''}</span></span> },
            { key: 'total', label: 'Gesamtkosten', type: 'number', wide: true, render: (m) => <Whole cents={m.total} /> },
            { key: 'plan', label: `Ansatz ${year}`, type: 'number', wide: true, sortable: false, render: (m) => <Whole cents={unit(m) ? updatedPlan(unit(m)!) : 0} /> },
            { key: 'booked', label: 'Beauftragt und gebucht', type: 'number', wide: true, sortable: false, render: (m) => <Whole cents={unit(m) ? unit(m)!.booked + unit(m)!.pending + unit(m)!.reserved : 0} /> },
            { key: 'left', label: 'Verfügbar', type: 'number', sortable: false, render: (m) => <Whole cents={unit(m) ? available(unit(m)!) : 0} signed /> },
          ]}
          empty={<Empty icon={Construction} title="Noch keine Investitionen">Legen Sie Baumaßnahmen und größere Anschaffungen hier an. Jede hat ihr eigenes Budget über alle Konten hinweg.</Empty>}
        />
      </Card>
      {form && <MeasureDialog scope={scope} measure={form === 'new' ? null : form} onClose={() => setForm(null)} />}
    </>
  )
}
function MeasureDialog({ scope: { clientId, year, info }, measure, onClose }: { scope: TownScope; measure: Measure | null; onClose: () => void }) {
  const [form, setForm] = useState({ nr: measure?.nr ?? '', name: measure?.name ?? '', product: measure?.product ?? '', start: measure ? measure.start : year, end: measure?.end ?? null, total: measure?.total ?? 0, note: measure?.note ?? '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.saveMeasure.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <FormDialog title={measure ? `Maßnahme ${measure.nr}` : 'Maßnahme anlegen'} action="Speichern" busy={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ clientId, id: measure?.id, ...form, note: form.note || null })}>
      <Fields>
        <Field label="Nummer"><TextInput value={form.nr} disabled={Boolean(measure)} onChange={(nr) => set({ nr })} placeholder="S1" /></Field>
        <Field label="Produkt"><ProductInput info={info} value={form.product} onChange={(product) => set({ product })} /></Field>
      </Fields>
      <Field label="Name"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
      <Fields columns={3}>
        <Field label="Beginn (Jahr)"><NumberInput digits={0} value={form.start} onChange={(start) => set({ start })} /></Field>
        <Field label="Ende (Jahr)"><NumberInput digits={0} value={form.end} onChange={(end) => set({ end })} /></Field>
        <Field label="Gesamtkosten"><MoneyInput value={form.total} onChange={(total) => set({ total: total ?? 0 })} /></Field>
      </Fields>
      <Field label="Notiz"><TextArea rows={3} value={form.note} onChange={(note) => set({ note })} /></Field>
    </FormDialog>
  )
}
