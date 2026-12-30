import { Map as MapIcon, Plus } from 'lucide-react'
import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { type VisitResult, visitResults } from '~/core/public/enforcement.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { Badge, Button, Card, DateInput, Field, Fields, MoneyInput, NumberInput, Select, Switch, Table, TextArea, TextInput } from '../../kit/index.ts'
import { FormDialog, LiquidInput, type TownScope } from './shared.tsx'

type Errand = Out<'public', 'errands'>[number]
/** Orders for the officer, the open ones in the order of the streets. */
export function Errands({ scope, may, reference }: { scope: TownScope; may: boolean; reference?: string }) {
  const { clientId } = scope
  const { data } = api.public.errands.use({ clientId, reference })
  const [done, setDone] = useState<Errand | null>(null)
  if (!data?.length) return null
  const open = data.filter((e) => !e.result)
  return (
    <Card title="Außendienst" flush actions={!reference && open.length > 0 && <Button size="sm" icon={MapIcon} href={`/api/public/${clientId}/route/${open.map((e) => e.id).join(',')}`}>Wegeliste</Button>}>
      <Table<Errand>
        rows={data} rowKey={(e) => e.id} height={320} onRow={(e) => { const id = e.reportId ?? e.documentId; if (id) window.open(documentUrl(clientId, id), '_blank') }}
        columns={[
          { key: 'nr', label: 'Nr.', width: 60 }, { key: 'name', label: 'Person', render: (e) => <span className="block py-1">{e.name}<span className="block text-sm text-muted">{[e.street, [e.zip, e.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'Anschrift fehlt'}</span></span> },
          { key: 'officer', label: 'Beauftragt', wide: true }, { key: 'amount', label: 'Einzuziehen', type: 'money' }, { key: 'paid', label: 'Vor Ort gezahlt', type: 'money', wide: true },
          { key: 'state', label: 'Ergebnis', sortable: false, render: (e) => (e.result ? <Badge tone={e.result === 'paid' || e.result === 'before' || e.result === 'seized' ? 'good' : 'plain'}>{visitResults[e.result]}</Badge> : may ? <Button size="sm" onClick={(event) => { event.stopPropagation(); setDone(e) }}>Ergebnis eintragen</Button> : <Badge tone="warn">Unterwegs</Badge>) },
        ]}
      />
      {done && <DoneDialog scope={scope} errand={done} onClose={() => setDone(null)} />}
    </Card>
  )
}

export function SendDialog({ scope: { clientId, day }, references, onClose }: { scope: TownScope; references: string[]; onClose: () => void }) {
  const [officer, setOfficer] = useState('')
  const send = api.public.sendErrands.useMutation({ success: (r) => `${r.ids.length} ${r.ids.length === 1 ? 'Auftrag' : 'Aufträge'} geschrieben`, onSuccess: (r) => { window.open(`/api/public/${clientId}/route/${r.ids.join(',')}`, '_blank'); onClose() } })
  return (
    <FormDialog size="sm" title="Außendienst beauftragen" hint={`${references.length} ${references.length === 1 ? 'Fall' : 'Fälle'}`} action="Beauftragen" busy={send.isPending} disabled={officer.trim().length < 3} onClose={onClose} onSubmit={() => send.mutate({ clientId, references, officer, date: day })}>
      <Field label="Wer geht hin" hint="Jeder Fall bekommt einen schriftlichen Auftrag zum Vorzeigen, dazu gibt es eine Wegeliste."><TextInput value={officer} onChange={setOfficer} /></Field>
    </FormDialog>
  )
}

interface Thing { name: string; value: number | null; metal: number | null; taken: boolean }
/** What the officer seized, with the values a sale needs later. */
function ThingsInput({ value, onChange }: { value: Thing[]; onChange: (value: Thing[]) => void }) {
  const set = (k: number, change: Partial<Thing>) => onChange(value.map((t, n) => (n === k ? { ...t, ...change } : t)))
  return (
    <div className="flex flex-col gap-3">
      {value.map((t, k) => (
        <div key={k} className="flex flex-col gap-2 rounded-lg border border-line p-3">
          <Field label={`Sache ${k + 1}`}><TextInput value={t.name} onChange={(name) => set(k, { name })} /></Field>
          <Fields><Field label="Gewöhnlicher Wert"><MoneyInput value={t.value} onChange={(v) => set(k, { value: v })} /></Field><Field label="Gold- oder Silberwert" hint="Nur bei Schmuck und Metall"><MoneyInput value={t.metal} onChange={(metal) => set(k, { metal })} /></Field></Fields>
          <div className="flex items-center justify-between gap-2"><Switch checked={t.taken} onChange={(taken) => set(k, { taken })} label="Mitgenommen, sonst mit Pfandsiegel vor Ort" />{value.length > 1 && <Button size="sm" look="quiet" onClick={() => onChange(value.filter((_, n) => n !== k))}>Entfernen</Button>}</div>
        </div>
      ))}
      <div><Button size="sm" icon={Plus} onClick={() => onChange([...value, nothing])}>Sache hinzufügen</Button></div>
    </div>
  )
}
const nothing: Thing = { name: '', value: null, metal: null, taken: false }

function DoneDialog({ scope: { clientId, day, info }, errand: e, onClose }: { scope: TownScope; errand: Errand; onClose: () => void }) {
  const [form, setForm] = useState({ result: 'paid' as VisitResult, date: day as string | null, time: '10:00', present: e.name, goods: '', permission: '', km: null as number | null, paid: null as number | null, account: info.cash, fee: undefined as number | null | undefined, travel: undefined as number | null | undefined, things: [nothing] })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const { data: numbers } = api.public.caseNumbers.use({ clientId, reference: e.reference, date: form.date ?? day })
  const finish = api.public.finishErrand.useMutation({ success: 'Ergebnis eingetragen', onSuccess: onClose })
  const seized = form.result === 'seized'
  const visited = form.result !== 'before' && form.result !== 'withdrawn'
  const fee = form.fee === undefined ? (numbers?.visits[form.result] ?? null) : form.fee
  const travel = form.travel === undefined ? (visited && numbers && form.km !== null ? numbers.travel.find((t) => t.upTo === null || form.km! <= t.upTo)!.fee : null) : form.travel
  return (
    <FormDialog
      title={`Ergebnis zu Auftrag ${e.nr}`} hint={`${e.name}, ${formatEuro(numbers?.open ?? e.amount)} offen${fee || travel ? `, mit den Kosten ${formatEuro((numbers?.open ?? e.amount) + (fee ?? 0) + (travel ?? 0))}` : ''}`} action="Eintragen" busy={finish.isPending} disabled={!form.date || !numbers || (seized && form.things.some((t) => t.name.trim().length < 2 || !t.value))} onClose={onClose}
      onSubmit={() => finish.mutate({ clientId, id: e.id, result: form.result, date: form.date!, time: form.time, present: form.result === 'absent' ? '' : form.present, goods: form.goods, permission: form.permission, km: form.km ?? 0, paid: visited ? (form.paid ?? 0) : 0, account: form.account, fee: fee ?? 0, travel: travel ?? 0, things: seized ? form.things.map((t) => ({ ...t, value: t.value!, metal: t.metal ?? 0 })) : [] })}
    >
      <Fields><Field label="Ergebnis"><Select value={form.result} onChange={(result) => set({ result, fee: undefined })} options={visitResults} /></Field><Field label="Am"><DateInput min={e.date} value={form.date} onChange={(date) => set({ date })} /></Field></Fields>
      {visited && <>
        <Fields><Field label="Uhrzeit"><TextInput type="time" value={form.time} onChange={(time) => set({ time })} /></Field><Field label="Einfache Entfernung in Kilometern"><NumberInput digits={1} min={0} value={form.km} onChange={(km) => set({ km, travel: undefined })} /></Field></Fields>
        {form.result !== 'absent' && <Field label="Anwesend"><TextInput value={form.present} onChange={(present) => set({ present })} /></Field>}
        {seized && <ThingsInput value={form.things} onChange={(things) => set({ things })} />}
        <Field label="Verlauf"><TextArea rows={3} value={form.goods} onChange={(goods) => set({ goods })} /></Field>
        <Field label="Erlaubnis" hint="Nur nachts von 21 bis 6 Uhr und an Sonn- und Feiertagen: von wem und wann"><TextInput value={form.permission} onChange={(permission) => set({ permission })} /></Field>
        {form.result !== 'absent' && <Fields><Field label="Vor Ort gezahlt"><MoneyInput value={form.paid} onChange={(paid) => set({ paid })} /></Field>{form.paid ? <Field label="Kommt auf"><LiquidInput info={info} value={form.account} onChange={(account) => set({ account })} /></Field> : null}</Fields>}
      </>}
      <Fields><Field label="Gebühr" hint={numbers?.costLaw || undefined}><MoneyInput value={fee} onChange={(v) => set({ fee: v })} /></Field>{visited && <Field label="Wegegeld"><MoneyInput value={travel} onChange={(v) => set({ travel: v })} /></Field>}</Fields>
    </FormDialog>
  )
}
