import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { formatReference } from '~/core/public/reference.ts'
import { api } from '../../api.ts'
import { Button, DateInput, Field, Fields, NumberInput, Select, Switch, TextArea, TextInput } from '../../kit/index.ts'
import { landNames, type LevyObject, objectKinds } from './Objects.tsx'
import { FormDialog, PersonInput, type PersonValue, type TownScope } from './shared.tsx'

type Kind = LevyObject['kind']
const nameHints: Record<Kind, string> = { land: 'Lage des Grundstücks', trade: 'Name des Betriebs', dog: 'Name des Hundes', fee: 'Lage des Anschlusses' }

export function ObjectDialog({ scope: { clientId, day }, object, onClose }: { scope: TownScope; object?: LevyObject; onClose: () => void }) {
  const [person, setPerson] = useState<PersonValue>({ partnerId: object?.partnerId ?? null, person: null })
  const [form, setForm] = useState({ kind: object?.kind ?? ('land' as Kind), name: object?.name ?? '', reference: object?.reference ?? '', start: (object?.start ?? `${day.slice(0, 4)}-01-01`) as string | null, end: object?.end ?? null, note: object?.note ?? '', type: object?.data.type ?? ('wohn' as const), file: object?.data.file ?? '', yearly: object?.data.yearly ?? false, detail: object?.data.detail ?? '', items: object?.data.items ?? [{ tariff: '', quantity: 1 }] })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const { data: rates } = api.public.rates.use({ clientId })
  const { data: others = [] } = api.public.objects.use(object || !person.partnerId ? false : { clientId })
  const save = api.public.saveObject.useMutation({ success: 'Objekt gespeichert', onSuccess: onClose })
  const tariffs = (rates?.tariffs ?? []).filter((t) => (t.levy === 'hundesteuer') === (form.kind === 'dog'))
  const charges = form.kind === 'dog' || form.kind === 'fee'
  // Charges of a property go on the reference of its land tax, so that the household gets one notice.
  const known = [...new Map(others.filter((o) => o.partnerId === person.partnerId && (o.kind === 'land' || o.kind === 'fee')).map((o) => [o.reference, o])).values()]
  const submit = () => save.mutate({
    clientId, id: object?.id, kind: form.kind, ...person, reference: form.reference || null, name: form.name, start: form.start!, end: form.end, note: form.note || null,
    data: { ...(form.kind === 'land' ? { type: form.type, yearly: form.yearly } : {}), ...(form.file ? { file: form.file } : {}), ...(form.detail ? { detail: form.detail } : {}), ...(charges ? { items: form.items.filter((i) => i.tariff) } : {}) },
  })
  return (
    <FormDialog title={object ? 'Objekt bearbeiten' : 'Objekt anlegen'} action="Speichern" busy={save.isPending} disabled={!form.start || !form.name || !(person.partnerId || person.person?.name)} onClose={onClose} onSubmit={submit}>
      {!object && <Field label="Abgabe"><Select value={form.kind} onChange={(kind) => set({ kind: kind ?? 'land', items: [{ tariff: '', quantity: 1 }] })} options={objectKinds} /></Field>}
      <PersonInput value={person} onChange={setPerson} />
      {!object && (form.kind === 'fee' || form.kind === 'land') && known.length > 0 && <Field label="Kassenzeichen" hint="Alles unter einem Kassenzeichen steht in einem Bescheid."><Select value={form.reference || null} onChange={(reference) => set({ reference: reference ?? '' })} empty="Neues Kassenzeichen" options={known.map((o) => ({ value: o.reference, label: `${formatReference(o.reference)}, ${o.name}` }))} /></Field>}
      <Field label={nameHints[form.kind]}><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
      {form.kind === 'land' && <Field label="Art"><Select value={form.type} onChange={(type) => set({ type: type ?? 'wohn' })} options={landNames} /></Field>}
      {(form.kind === 'land' || form.kind === 'trade') && <Field label="Aktenzeichen des Finanzamts"><TextInput value={form.file} onChange={(file) => set({ file })} /></Field>}
      {charges && (
        <Field label={form.kind === 'dog' ? 'Steuersatz' : 'Gebühren'} hint={tariffs.length ? 'Bei Gebühren nach Verbrauch zählt die eingetragene Menge des Jahres.' : 'Legen Sie zuerst unter Hebesätze und Gebühren einen Satz an.'}>
          <div className="flex flex-col gap-2">
            {form.items.map((item, k) => (
              <div key={k} className="flex gap-2 items-center">
                <Select value={item.tariff || null} empty="Bitte wählen" onChange={(tariff) => set({ items: form.items.map((x, n) => (n === k ? { ...x, tariff: tariff ?? '' } : x)) })} options={tariffs.map((t) => ({ value: t.key, label: t.name }))} />
                {tariffs.find((t) => t.key === item.tariff)?.mode !== 'use' && <div className="w-24 shrink-0"><NumberInput value={item.quantity} onChange={(quantity) => set({ items: form.items.map((x, n) => (n === k ? { ...x, quantity: quantity ?? 0 } : x)) })} aria-label="Anzahl" /></div>}
                {form.items.length > 1 && <Button type="button" look="quiet" icon={X} aria-label="Zeile entfernen" onClick={() => set({ items: form.items.filter((_, n) => n !== k) })} />}
              </div>
            ))}
            {form.kind === 'fee' && <div><Button type="button" size="sm" icon={Plus} onClick={() => set({ items: [...form.items, { tariff: '', quantity: 1 }] })}>Weitere Gebühr</Button></div>}
          </div>
        </Field>
      )}
      {charges && <Field label={form.kind === 'dog' ? 'Rasse, Marke' : 'Zähler'}><TextInput value={form.detail} onChange={(detail) => set({ detail })} /></Field>}
      <Fields>
        <Field label="Seit"><DateInput value={form.start} onChange={(start) => set({ start })} /></Field>
        <Field label="Bis" hint="Leer, solange es das Objekt gibt"><DateInput value={form.end} onChange={(end) => set({ end })} /></Field>
      </Fields>
      {form.kind === 'land' && <Switch checked={form.yearly} onChange={(yearly) => set({ yearly })} label="Eine Zahlung im Jahr am 1. Juli" hint="Auf Antrag, § 28 Abs. 3 GrStG" />}
      <Field label="Notiz"><TextArea rows={2} value={form.note} onChange={(note) => set({ note })} /></Field>
    </FormDialog>
  )
}
