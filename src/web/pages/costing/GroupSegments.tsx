import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { SegmentPlan } from '~/core/costing/segments.ts'
import { sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Button, Callout, Card, Checkbox, Dialog, Empty, Field, Fields, Form, NumberInput, Select, Spinner, TextArea, TextInput } from '../../kit/index.ts'
import { NoteTable } from './GroupNotes.tsx'

type Company = Out<'costing', 'segmentPlan'>['companies'][number]

/** Segment report (§ 297 Abs. 1 Satz 2 HGB, DRS 28): voluntary, so it starts with the wish to have one. */
export function GroupSegments({ id, segments }: { id: number; segments: Out<'costing', 'groupReport'>['segments'] }) {
  const mayWrite = useCan('abschluss:write')
  const { data } = api.costing.segmentPlan.use({ id })
  const [editing, setEditing] = useState(false)
  if (!data) return <Spinner />
  const edit = (label: string) => mayWrite && <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>{label}</Button>
  return (
    <>
      {!segments && <Card><Empty title="Kein Segmentbericht" action={edit('Segmente einrichten')}>Er ist freiwillig (§ 297 Abs. 1 Satz 2 HGB). Teilen Sie den Konzern in Geschäftsbereiche oder Regionen, dann zeigt der Bericht Umsatz, Ergebnis und Vermögen je Segment. Die Aufgliederung der Umsatzerlöse im Konzernanhang entfällt dafür (§ 314 Abs. 2 HGB).</Empty></Card>}
      {segments?.tables.map((table, i) => <Card key={table.heading} title={table.heading} actions={i === 0 && edit('Segmente ändern')}><NoteTable table={table} /></Card>)}
      {segments && <Card title="Erläuterungen"><div className="grid gap-2 max-w-[95ch]">{segments.texts.map((t) => <p key={t}>{t}</p>)}</div></Card>}
      {editing && <PlanForm id={id} plan={data.plan} companies={data.companies} onClose={() => setEditing(false)} />}
    </>
  )
}

function PlanForm({ id, plan: saved, companies, onClose }: { id: number; plan: SegmentPlan; companies: Company[]; onClose: () => void }) {
  const blank = (n: number) => ({ id: `s${n}`, name: '', text: '', always: false })
  const [plan, setPlan] = useState<SegmentPlan>(() => (saved.segments.length ? saved : { ...saved, on: true, segments: [blank(1), blank(2)] }))
  const set = (change: Partial<SegmentPlan>) => setPlan({ ...plan, ...change })
  const save = api.costing.saveSegments.useMutation({ success: 'Segmente gespeichert', onSuccess: onClose })
  const named = plan.segments.filter((s) => s.name.trim().length > 1)
  const options = named.map((s) => ({ value: s.id, label: s.name }))
  const without = <T,>(all: Record<string, T>, key: string | number) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== String(key)))
  const add = () => set({ segments: [...plan.segments, blank(Math.max(0, ...plan.segments.map((s) => Number(s.id.slice(1)))) + 1)] })
  /** A segment that is gone takes its assignments along. */
  const submit = () => {
    const ids = new Set(named.map((s) => s.id))
    const kept = <T,>(all: Record<string, T>, segment: (v: T, key: string) => string) => Object.fromEntries(Object.entries(all).filter(([k, v]) => ids.has(segment(v, k))))
    save.mutate({ id, plan: { ...plan, segments: named, companies: kept(plan.companies, (s) => s), centers: Object.fromEntries(Object.entries(plan.centers).map(([k, d]) => [k, { ...d, of: kept(d.of, (s) => s), assets: kept(d.assets, (_, s) => s) }])) } })
  }
  const over = Object.values(plan.centers).some((d) => sum(Object.values(d.assets)) > 100)
  return (
    <Dialog open size="lg" title="Segmente" hint="So, wie Sie den Konzern steuern: nach Tätigkeiten oder nach Regionen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="segments" busy={save.isPending} disabled={over || (plan.on && named.length < 2)}>Speichern</Button></>}>
      <Form id="segments" onSubmit={submit} className="grid gap-5">
        <Checkbox checked={plan.on} onChange={(on) => set({ on })} label="Der Konzernabschluss enthält einen Segmentbericht" />
        <div className="grid gap-3">
          {plan.segments.map((s, i) => {
            const change = (more: Partial<typeof s>) => set({ segments: plan.segments.map((x, k) => (k === i ? { ...x, ...more } : x)) })
            return (
              <div key={s.id} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto] items-end border-b border-line pb-3">
                <Field label={`Segment ${i + 1}`}><TextInput value={s.name} onChange={(name) => change({ name })} /></Field>
                <Field label="Was es tut"><TextInput value={s.text} onChange={(text) => change({ text })} placeholder="Produkte, Leistungen oder Gebiet" /></Field>
                <Button look="quiet" icon={Trash2} aria-label={`Segment ${i + 1} löschen`} onClick={() => set({ segments: plan.segments.filter((_, k) => k !== i) })} />
                <div className="sm:col-span-3"><Checkbox checked={s.always} onChange={(always) => change({ always })} label="Auch dann einzeln zeigen, wenn es unter einem Zehntel bleibt" /></div>
              </div>
            )
          })}
          <div><Button size="sm" icon={Plus} onClick={add}>Segment</Button></div>
        </div>
        <div>
          <div className="font-medium mb-2">Zuordnung</div>
          <Fields columns={2}>
            {companies.map((c) => {
              const divided = plan.centers[c.id]
              return (
                <Field key={c.id} label={c.name}>
                  <Select
                    value={divided ? `d${divided.dimension}` : (plan.companies[c.id] ?? null)}
                    onChange={(value) => (/^d[12]$/.test(value) ? set({ companies: without(plan.companies, c.id), centers: { ...plan.centers, [c.id]: { dimension: Number(value[1]) as 1 | 2, of: {}, assets: {} } } }) : set({ companies: { ...plan.companies, [c.id]: value }, centers: without(plan.centers, c.id) }))}
                    options={[...options, ...c.centers.map((d) => ({ value: `d${d.dimension}`, label: d.dimension === 1 ? 'Teilen nach Kostenstellen' : 'Teilen nach Kostenträgern' }))]}
                  />
                </Field>
              )
            })}
          </Fields>
        </div>
        {companies.filter((c) => plan.centers[c.id]).map((c) => {
          const divided = plan.centers[c.id]!
          const change = (more: Partial<typeof divided>) => set({ centers: { ...plan.centers, [c.id]: { ...divided, ...more } } })
          return (
            <div key={c.id}>
              <div className="font-medium">{c.name} geteilt</div>
              <p className="text-muted mb-2">Erträge und Aufwendungen folgen der Kostenstelle der Buchung. Was keine hat, steht in der Überleitung.</p>
              <Fields columns={3}>
                {c.centers.find((d) => d.dimension === divided.dimension)?.list.map((k) => <Field key={k.nr} label={`${k.nr} ${k.name}`}><Select value={divided.of[k.nr] ?? ''} onChange={(value) => change({ of: value ? { ...divided.of, [k.nr]: value } : without(divided.of, k.nr) })} options={[{ value: '', label: 'Kein Segment' }, ...options]} /></Field>)}
              </Fields>
              <p className="text-muted mt-3 mb-2">Anteil am Vermögen und an den Schulden in Prozent. Leer lassen, dann gilt der Umsatz.</p>
              <Fields columns={3}>
                {options.filter((o) => Object.values(divided.of).includes(o.value)).map((o) => <Field key={o.value} label={o.label}><NumberInput value={divided.assets[o.value] ?? null} onChange={(percent) => change({ assets: percent ? { ...divided.assets, [o.value]: percent } : without(divided.assets, o.value) })} /></Field>)}
              </Fields>
            </div>
          )
        })}
        {over && <Callout tone="warn">Die Anteile am Vermögen ergeben zusammen mehr als 100 %.</Callout>}
        <Field label="Wie Preise zwischen den Segmenten entstehen" hint="Zum Beispiel: wie unter fremden Dritten."><TextArea rows={2} maxLength={1000} value={plan.pricing} onChange={(pricing) => set({ pricing })} /></Field>
      </Form>
    </Dialog>
  )
}
