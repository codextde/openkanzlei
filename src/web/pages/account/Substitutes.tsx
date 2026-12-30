import { useState } from 'react'
import { Plus, Trash2, UserRoundCheck } from 'lucide-react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, DateInput, Dialog, Empty, Field, Fields, Form, Select, Spinner, TextInput } from '../../kit/index.ts'

/** Absences with the person who does the work meanwhile. */
export function Substitutes() {
  const me = useMe()
  const { data } = api.system.substitutes.use()
  const [adding, setAdding] = useState(false)
  const remove = api.system.removeSubstitute.useMutation({ success: 'Vertretung entfernt' })
  if (!data) return <Spinner />
  const list = data.rows.length === 0 ? <Empty icon={UserRoundCheck} title="Keine Vertretung eingetragen" action={<Button look="primary" onClick={() => setAdding(true)}>Vertretung eintragen</Button>}>Im Urlaub sieht eine andere Person Ihre Aufgaben, Fristen und Freigaben und erledigt sie für Sie. Im Verlauf steht, wer für wen gehandelt hat.</Empty> : (
    <ul className="divide-y divide-line">
      {data.rows.map((s) => (
        <li key={s.id} className="flex items-center gap-3 px-4 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="block">{s.userId === me.id ? 'Sie werden' : `${s.name} wird`} von {s.substituteId === me.id ? 'Ihnen' : s.substituteName} vertreten</span>
            <span className="block text-sm text-muted">{[`${formatDate(s.from)} bis ${formatDate(s.until)}`, s.note].filter(Boolean).join(', ')}</span>
          </span>
          {s.from <= today() && <Badge tone="accent">gilt gerade</Badge>}
          {s.mine && <Button size="sm" look="quiet" icon={Trash2} aria-label="Vertretung entfernen" onClick={() => remove.mutate({ id: s.id })} />}
        </li>
      ))}
    </ul>
  )
  const add = data.rows.length > 0 && <Button size="sm" icon={Plus} onClick={() => setAdding(true)}>Eintragen</Button>
  return (
    <>
      <Card title={data.rows.length > 0 && 'Vertretungen'} actions={add} flush>{list}</Card>
      {adding && <SubstituteDialog choices={data.choices} people={data.people} onClose={() => setAdding(false)} />}
    </>
  )
}

function SubstituteDialog({ choices, people, onClose }: { choices: { id: number; name: string }[]; people: { id: number; name: string }[]; onClose: () => void }) {
  const me = useMe()
  const [value, setValue] = useState({ userId: me.id, substituteId: null as number | null, from: today() as string | null, until: addDays(today(), 14) as string | null, note: '' })
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const save = api.system.saveSubstitute.useMutation({ success: 'Vertretung eingetragen', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const set = (change: Partial<typeof value>) => (setError(null), setValue({ ...value, ...change }))
  const at = (field: string) => (error?.field === field ? error.text : undefined)
  const able = (value.userId === me.id ? choices : people).filter((p) => p.id !== value.userId)
  return (
    <Dialog open size="sm" onClose={onClose} title="Vertretung eintragen" hint="Die Vertretung arbeitet mit ihren eigenen Rechten. Mandanten, die sie nicht öffnen darf, bleiben zu." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="substitute" disabled={!value.substituteId || !value.from || !value.until} busy={save.isPending}>Eintragen</Button></>}>
      <Form id="substitute" className="flex flex-col gap-4" onSubmit={() => save.mutate({ userId: value.userId, substituteId: value.substituteId!, from: value.from!, until: value.until!, note: value.note.trim() || null })}>
        {error && !error.field && <Callout tone="bad">{error.text}</Callout>}
        {people.length > 0 && <Field label="Wer ist nicht da?"><Select value={value.userId} options={people.map((p) => ({ value: p.id, label: p.name }))} onChange={(userId) => set({ userId, substituteId: null })} /></Field>}
        <Field label="Wer vertritt?" error={at('substituteId')}><Select value={value.substituteId} options={able.map((p) => ({ value: p.id, label: p.name }))} onChange={(id: number | '') => set({ substituteId: id || null })} /></Field>
        <Fields><Field label="Vom"><DateInput value={value.from} onChange={(from) => set({ from })} /></Field><Field label="Bis" error={at('until')}><DateInput value={value.until} onChange={(until) => set({ until })} /></Field></Fields>
        <Field label="Grund"><TextInput value={value.note} onChange={(note) => set({ note })} placeholder="Urlaub" /></Field>
      </Form>
    </Dialog>
  )
}
