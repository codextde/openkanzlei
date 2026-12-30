import { useEffect, useState } from 'react'
import { ArrowUp, Plus, Trash2 } from 'lucide-react'
import type { DocumentKind } from '~/server/modules/files/service.ts'
import { api } from '../../api.ts'
import { Button, Callout, Checkbox, Dialog, Field, Fields, NumberInput, Segmented, Select, Spinner, Switch, TextInput } from '../../kit/index.ts'
import { kinds } from './parts.tsx'

interface Stage {
  name: string
  mode: 'work' | 'sign'
  people: number[]
  groups: number[]
  needed: number
  days: number | null
}
interface Value {
  name: string
  clientId: number | null
  kinds: DocumentKind[]
  typeIds: number[]
  auto: boolean
  stages: Stage[]
}
const fresh: Value = { name: '', clientId: null, kinds: ['contract'], typeIds: [], auto: false, stages: [{ name: 'Prüfen', mode: 'work', people: [], groups: [], needed: 1, days: 3 }, { name: 'Abzeichnen', mode: 'sign', people: [], groups: [], needed: 1, days: 2 }] }
const flip = <T,>(list: T[], item: T, on: boolean) => (on ? [...list, item] : list.filter((x) => x !== item))

/** Who gets a document one after the other, what they do with it, and by when. */
export function FlowDialog({ id, onClose }: { id: number | null; onClose: () => void }) {
  const { data: flows } = api.documents.documentFlows.use()
  const { data: people } = api.documents.colleagues.use()
  const { data: groups } = api.documents.documentGroups.use()
  const { data: types } = api.documents.documentTypes.use()
  const { data: clients } = api.clients.list.use()
  const [value, setValue] = useState<Value | null>(id === null ? fresh : null)
  const [error, setError] = useState<string>()
  useEffect(() => {
    const flow = flows?.find((f) => f.id === id)
    if (flow) setValue((old) => old ?? { name: flow.name, clientId: flow.clientId, kinds: flow.kinds, typeIds: flow.typeIds, auto: flow.auto, stages: flow.stages })
  }, [flows, id])
  const save = api.documents.saveDocumentFlow.useMutation({ success: 'Ablauf gespeichert', onSuccess: onClose, onError: (e) => (setError(e.message), true) })
  const set = (change: Partial<Value>) => (setError(undefined), setValue({ ...value!, ...change }))
  const stage = (index: number, change: Partial<Stage>) => set({ stages: value!.stages.map((s, i) => (i === index ? { ...s, ...change } : s)) })
  return (
    <Dialog open size="lg" onClose={onClose} title={id === null ? 'Ablauf anlegen' : 'Ablauf ändern'} hint="Wer das Dokument nacheinander bekommt. Umläufe, die schon laufen, ändern sich nicht."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={!value} onClick={() => value && save.mutate({ id, ...value })}>Speichern</Button></>}>
      {!value || !people ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          {error && <Callout tone="bad">{error}</Callout>}
          <Fields>
            <Field label="Name"><TextInput value={value.name} onChange={(name) => set({ name })} placeholder="Verträge prüfen und zeichnen" /></Field>
            <Field label="Mandant"><Select value={value.clientId} empty="Alle Mandanten" options={(clients ?? []).map((c) => ({ value: c.id, label: c.name }))} onChange={(c: number | '') => set({ clientId: c || null })} /></Field>
          </Fields>
          <fieldset>
            <legend className="text-sm font-medium text-muted mb-1">Für welche Dokumente</legend>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6">
              {(Object.keys(kinds) as DocumentKind[]).filter((k) => k !== 'invoice_in').map((k) => <Checkbox key={k} checked={value.kinds.includes(k)} onChange={(on) => set({ kinds: flip(value.kinds, k, on) })} label={kinds[k]} />)}
              {types?.map((t) => <Checkbox key={`t${t.id}`} checked={value.typeIds.includes(t.id)} onChange={(on) => set({ typeIds: flip(value.typeIds, t.id, on) })} label={t.name} />)}
            </div>
            <p className="text-sm text-faint mt-1">Ohne Auswahl passt der Ablauf zu allen Arten außer Eingangsrechnungen; für die gibt es die Rechnungsfreigabe.</p>
          </fieldset>
          <Switch checked={value.auto} onChange={(auto) => set({ auto })} label="Von selbst starten" hint="Sobald ein Dokument dieser Arten abgelegt ist." />
          {value.stages.map((s, i) => (
            <section key={i} className="border border-line rounded-lg p-4 flex flex-col gap-3">
              <div className="flex items-center gap-1">
                <h3 className="font-semibold flex-1">{i + 1}. Stufe</h3>
                {i > 0 && <Button size="sm" look="quiet" icon={ArrowUp} aria-label="Nach oben" onClick={() => set({ stages: value.stages.map((x, n) => (n === i - 1 ? s : n === i ? value.stages[i - 1]! : x)) })} />}
                {value.stages.length > 1 && <Button size="sm" look="quiet" icon={Trash2} aria-label="Stufe entfernen" onClick={() => set({ stages: value.stages.filter((_, n) => n !== i) })} />}
              </div>
              <Fields columns={4}>
                <Field label="Name"><TextInput value={s.name} onChange={(name) => stage(i, { name })} /></Field>
                <Field label="Aufgabe"><Segmented label="Aufgabe" value={s.mode} onChange={(mode) => stage(i, { mode })} items={[{ value: 'work', label: 'Erledigen' }, { value: 'sign', label: 'Abzeichnen' }]} /></Field>
                <Field label="Wer muss"><Select value={s.needed} options={[{ value: 1, label: 'Eine Person' }, { value: 2, label: 'Zwei Personen' }, { value: 3, label: 'Drei Personen' }, { value: 0, label: 'Alle' }]} onChange={(needed) => stage(i, { needed })} /></Field>
                <Field label="Frist in Tagen"><NumberInput digits={0} value={s.days} onChange={(days) => stage(i, { days })} placeholder="keine" /></Field>
              </Fields>
              <div className="grid sm:grid-cols-2 gap-x-6">
                {groups?.map((g) => <Checkbox key={`g${g.id}`} checked={s.groups.includes(g.id)} onChange={(on) => stage(i, { groups: flip(s.groups, g.id, on) })} label={<>{g.name} <span className="text-muted">Gruppe</span></>} />)}
                {people.map((p) => <Checkbox key={p.id} checked={s.people.includes(p.id)} onChange={(on) => stage(i, { people: flip(s.people, p.id, on) })} label={p.name} />)}
              </div>
            </section>
          ))}
          {value.stages.length < 8 && <Button className="self-start" icon={Plus} onClick={() => set({ stages: [...value.stages, { name: '', mode: 'work', people: [], groups: [], needed: 1, days: null }] })}>Weitere Stufe</Button>}
        </div>
      )}
    </Dialog>
  )
}
