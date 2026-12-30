import { useState } from 'react'
import { FileType2, Pencil, Plus, Trash2 } from 'lucide-react'
import type { DocumentType, TypeField } from '~/server/modules/documents/types.ts'
import { api } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, Dialog, Empty, Field, Fields, NumberInput, Select, TextInput } from '../../kit/index.ts'
import { kinds } from './parts.tsx'

const fieldKinds: Record<TypeField['type'], string> = { text: 'Text', date: 'Datum', number: 'Zahl', money: 'Betrag', choice: 'Auswahl' }
type Value = Omit<DocumentType, 'id'> & { id: number | null }
const fresh: Value = { id: null, name: '', kind: 'contract', folder: null, keepYears: null, fields: [] }

/** Kinds of documents the firm needs beyond the built-in ones, each with fields to find them by. */
export function OwnTypes() {
  const { data } = api.documents.documentTypes.use()
  const mayWrite = useCan('kanzlei:write')
  const [editing, setEditing] = useState<Value | null>(null)
  const remove = api.documents.removeDocumentType.useMutation({ success: 'Art entfernt' })
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing(fresh)}>Art anlegen</Button>
  return (
    <>
      {data?.length === 0 ? <Card flush><Empty icon={FileType2} title="Noch keine eigene Art" action={add}>Zum Beispiel „Mietvertrag“ mit den Feldern Objekt, Laufzeit bis und Monatsmiete. Danach lässt sich jede Liste nach diesen Feldern filtern.</Empty></Card> : (
        <>
          {add && <div>{add}</div>}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {data?.map((t) => (
              <Card key={t.id} title={t.name} actions={mayWrite && (
                <>
                  <Button size="sm" look="quiet" icon={Pencil} aria-label={`${t.name} ändern`} onClick={() => setEditing(t)} />
                  <Button size="sm" look="quiet" icon={Trash2} aria-label={`${t.name} entfernen`} onClick={async () => (await confirm({ title: `„${t.name}“ entfernen?`, text: 'Dokumente dieser Art behalten ihre Felder.', action: 'Entfernen', danger: true })) && remove.mutate({ id: t.id })} />
                </>
              )}>
                <p className="text-muted">{[kinds[t.kind], t.folder && `Ordner ${t.folder}`, t.keepYears && `${t.keepYears} Jahre aufbewahren`].filter(Boolean).join(', ')}</p>
                <ul className="mt-3 flex flex-col gap-1">{t.fields.map((f) => <li key={f.key} className="flex items-center gap-2">{f.label}<span className="text-sm text-muted">{f.type === 'choice' ? f.options.join(', ') : fieldKinds[f.type]}</span>{f.required && <Badge>Pflicht</Badge>}</li>)}</ul>
              </Card>
            ))}
          </div>
        </>
      )}
      {editing && <TypeDialog type={editing} onClose={() => setEditing(null)} />}
    </>
  )
}

const newKey = () => `f${crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36)}`

function TypeDialog({ type, onClose }: { type: Value; onClose: () => void }) {
  const [value, setValue] = useState(type)
  /** Options as they are typed. */
  const [options, setOptions] = useState<Record<string, string>>(() => Object.fromEntries(type.fields.map((f) => [f.key, f.options.join(', ')])))
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const save = api.documents.saveDocumentType.useMutation({ success: 'Art gespeichert', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const set = (change: Partial<Value>) => (setError(null), setValue({ ...value, ...change }))
  const field = (key: string, change: Partial<TypeField>) => set({ fields: value.fields.map((f) => (f.key === key ? { ...f, ...change } : f)) })
  const at = (name: string) => (error?.field === name ? error.text : undefined)
  const send = () => save.mutate({ id: value.id, name: value.name, kind: value.kind, folder: value.folder || null, keepYears: value.keepYears, fields: value.fields.map((f) => ({ ...f, options: f.type === 'choice' ? (options[f.key] ?? '').split(',').map((o) => o.trim()).filter(Boolean) : [] })) })
  return (
    <Dialog open size="lg" onClose={onClose} title={type.id === null ? 'Art anlegen' : 'Art ändern'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={send}>Speichern</Button></>}>
      <div className="flex flex-col gap-4">
        {error && !['name', 'keepYears'].includes(error.field ?? '') && <Callout tone="bad">{error.text}</Callout>}
        <Fields>
          <Field label="Name" error={at('name')}><TextInput value={value.name} onChange={(name) => set({ name })} placeholder="Mietvertrag" /></Field>
          <Field label="Gehört zu" hint="Bestimmt die Aufbewahrungsfrist und wer die Dokumente sehen darf."><Select value={value.kind} options={kinds} onChange={(kind) => set({ kind })} /></Field>
          <Field label="Ordner" hint="Dorthin kommen neue Dokumente dieser Art."><TextInput value={value.folder} onChange={(folder) => set({ folder })} maxLength={80} /></Field>
          <Field label="Aufbewahren, Jahre" error={at('keepYears')} hint="Leer: gesetzliche Frist"><NumberInput digits={0} value={value.keepYears} onChange={(keepYears) => set({ keepYears })} /></Field>
        </Fields>
        <section className="flex flex-col gap-2">
          <h3 className="font-semibold">Felder</h3>
          {value.fields.map((f) => (
            <div key={f.key} className="grid grid-cols-[minmax(0,1fr)_110px_auto] sm:grid-cols-[minmax(0,1.2fr)_120px_minmax(0,1fr)_auto_auto] gap-2 items-center max-sm:border-b max-sm:border-line max-sm:pb-2">
              <TextInput aria-label="Name des Felds" value={f.label} onChange={(label) => field(f.key, { label })} placeholder="Laufzeit bis" />
              <Select aria-label="Art des Felds" value={f.type} options={fieldKinds} onChange={(kind) => field(f.key, { type: kind })} />
              <Button size="sm" look="quiet" className="sm:order-last" icon={Trash2} aria-label="Feld entfernen" onClick={() => set({ fields: value.fields.filter((x) => x.key !== f.key) })} />
              {f.type === 'choice' ? <TextInput className="max-sm:col-span-2" aria-label="Werte zur Auswahl" value={options[f.key]} onChange={(text) => setOptions({ ...options, [f.key]: text })} placeholder="befristet, unbefristet" /> : <span className="max-sm:hidden" />}
              <Checkbox checked={f.required} onChange={(required) => field(f.key, { required })} label="Pflicht" />
            </div>
          ))}
          <Button className="self-start" size="sm" icon={Plus} onClick={() => set({ fields: [...value.fields, { key: newKey(), label: '', type: 'text', required: false, options: [] }] })}>Feld</Button>
        </section>
      </div>
    </Dialog>
  )
}
