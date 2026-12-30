import { useState } from 'react'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, DateInput, Field, Fields, Form, Select, Switch, TextInput } from '../../kit/index.ts'
import { FieldInput } from './fields.tsx'
import { type Detail, kinds } from './parts.tsx'

const valuesOf = (doc: Detail) => ({ kind: doc.kind, title: doc.title ?? '', folder: doc.folder ?? '', date: doc.date, tags: doc.tags.join(', '), internal: Boolean(doc.internal), typeId: doc.typeId, values: doc.values })

/** Where a filed document belongs: title, own type with its fields, folder, tags. */
export function Sorting({ doc }: { doc: Detail }) {
  const client = useClient()
  const [value, setValue] = useState(() => valuesOf(doc))
  const [before, setBefore] = useState(value)
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const { data: types } = api.documents.documentTypes.use()
  const fail = (e: { field?: string; message: string }) => (setError({ field: e.field, text: e.message }), true)
  const save = api.documents.save.useMutation({ onError: fail })
  const index = api.documents.indexDocument.useMutation({ onError: fail })
  const type = types?.find((t) => t.id === value.typeId) ?? (value.typeId === doc.typeId ? doc.type : null)
  const locked = doc.lock !== null && !doc.lock.mine
  const fixed = locked || Boolean(doc.final) || ['booked', 'approval', 'approved'].includes(doc.status)
  const set = (change: Partial<typeof value>) => (setError(null), setValue({ ...value, ...change }))
  const pick = <T,>(name: keyof typeof value, now: T, was: T) => (JSON.stringify(now) === JSON.stringify(was) ? {} : { [name]: now })
  const submit = async () => {
    setError(null)
    const typed = value.typeId !== before.typeId || JSON.stringify(value.values) !== JSON.stringify(before.values)
    const changes = {
      ...pick('title', value.title.trim() || null, before.title.trim() || null), ...pick('folder', value.folder.trim() || null, before.folder.trim() || null), ...pick('internal', value.internal, before.internal), ...pick('date', value.date, before.date),
      ...(!type && pick('kind', value.kind, before.kind)), ...(value.tags !== before.tags && { tags: value.tags.split(',').map((t) => t.trim()).filter(Boolean) }),
    }
    try {
      if (Object.keys(changes).length > 0) await save.mutateAsync({ clientId: client.id, id: doc.id, ...changes })
      if (typed) await index.mutateAsync({ clientId: client.id, id: doc.id, typeId: value.typeId, values: value.values })
      setBefore(value)
    } catch {
      // Shown at the field.
    }
  }
  const wrong = (field: string) => (error?.field === field ? error.text : undefined)
  const inFields = type?.fields.some((f) => f.key === error?.field)
  return (
    <Form onSubmit={() => void submit()} className="flex flex-col gap-3 border-t border-line pt-4">
      {error && !inFields && !['kind', 'date', 'typeId'].includes(error.field ?? '') && <Callout tone="bad">{error.text}</Callout>}
      <Field label="Titel"><TextInput value={value.title} disabled={locked} onChange={(title) => set({ title })} placeholder={doc.name} /></Field>
      {Boolean(types?.length || type) && <Field label="Eigene Art" error={wrong('typeId')}><Select value={value.typeId} empty="Keine" disabled={fixed} options={[...(types ?? []), ...(type && !types?.some((t) => t.id === type.id) ? [type] : [])].map((t) => ({ value: t.id, label: t.name }))} onChange={(id: number | '') => set({ typeId: id || null, values: {} })} /></Field>}
      {type && type.fields.length > 0 && (
        <Fields>
          {type.fields.map((f) => <Field key={f.key} label={f.required ? f.label : `${f.label} (freiwillig)`} error={wrong(f.key)}><FieldInput field={f} disabled={locked} value={value.values[f.key]} onChange={(v) => set({ values: { ...value.values, [f.key]: v } })} /></Field>)}
        </Fields>
      )}
      <Fields>
        {!type && <Field label="Art" error={wrong('kind')}><Select value={value.kind} options={kinds} disabled={fixed} onChange={(kind) => set({ kind })} /></Field>}
        <Field label="Datum" error={wrong('date')}><DateInput value={value.date} disabled={fixed} onChange={(date) => set({ date })} /></Field>
      </Fields>
      <Field label="Ordner"><TextInput value={value.folder} disabled={locked} onChange={(folder) => set({ folder })} /></Field>
      <Field label="Schlagworte" hint="Mit Komma getrennt"><TextInput value={value.tags} disabled={locked} onChange={(tags) => set({ tags })} /></Field>
      <Switch checked={value.internal} disabled={locked} onChange={(internal) => set({ internal })} label="Nur für die Kanzlei" />
      <Button type="submit" className="self-end" disabled={JSON.stringify(value) === JSON.stringify(before)} busy={save.isPending || index.isPending}>Speichern</Button>
    </Form>
  )
}
