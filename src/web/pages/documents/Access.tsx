import { useState } from 'react'
import { FileLock2, Pencil, Plus, Trash2, Users } from 'lucide-react'
import { useLocation } from 'wouter'
import { api } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, Dialog, Empty, Field, Form, Table, TextInput } from '../../kit/index.ts'
import { atTime } from './parts.tsx'

/** Groups that limited documents and round trips name, and which documents are limited at all. */
export function Access() {
  const me = useMe()
  const mayWrite = useCan('kanzlei:write')
  const { data: groups } = api.documents.documentGroups.use()
  const { data: limited } = api.documents.limitedDocuments.use(me.chief ? undefined : false)
  const [editing, setEditing] = useState<{ id: number | null; name: string; people: number[] } | null>(null)
  const [taking, setTaking] = useState<number | null>(null)
  const remove = api.documents.removeDocumentGroup.useMutation({ success: 'Gruppe entfernt' })
  const add = mayWrite && <Button size="sm" icon={Plus} onClick={() => setEditing({ id: null, name: '', people: [me.id] })}>Gruppe anlegen</Button>
  return (
    <>
      <Card title="Gruppen" actions={Boolean(groups?.length) && add} flush>
        {groups?.length === 0 ? <Empty icon={Users} title="Noch keine Gruppe" action={add}>Mit Gruppen wie „Kanzleileitung“ oder „Lohn“ beschränken Sie Dokumente auf wenige Personen und besetzen Stufen in Umläufen.</Empty> : (
          <ul className="divide-y divide-line">
            {groups?.map((g) => (
              <li key={g.id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1"><span className="block font-medium">{g.name}</span><span className="block text-sm text-muted">{g.people.map((p) => p.name).join(', ')}</span></span>
                {mayWrite && <Button size="sm" look="quiet" icon={Pencil} aria-label={`${g.name} ändern`} onClick={() => setEditing({ id: g.id, name: g.name, people: g.people.map((p) => p.id) })} />}
                {mayWrite && <Button size="sm" look="quiet" icon={Trash2} aria-label={`${g.name} entfernen`} onClick={async () => (await confirm({ title: `„${g.name}“ entfernen?`, action: 'Entfernen', danger: true })) && remove.mutate({ id: g.id })} />}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {me.chief && (
        <Card title="Beschränkte Dokumente" flush>
          <Table rows={limited} rowKey={(d) => d.id} empty={<Empty icon={FileLock2} title="Kein Dokument ist beschränkt">Am Dokument legen Sie unter „Zugriff“ fest, wer es sehen darf. Hier steht dann, dass es sie gibt, aber nicht, was sie enthalten.</Empty>}
            columns={[
              { key: 'clientName', label: 'Mandant' }, { key: 'createdAt', label: 'Abgelegt', wide: true, width: 160, render: (d) => atTime(d.createdAt) },
              { key: 'people', label: 'Zugriff', wide: true, value: (d) => [...d.groups, ...d.people].join(', '), render: (d) => <span className="flex items-center gap-2"><span className="truncate max-w-[320px]">{[...d.groups, ...d.people].join(', ')}</span>{d.orphan && <Badge tone="bad">niemand mehr da</Badge>}</span> },
              { key: 'mine', label: '', width: 170, sortable: false, render: (d) => (d.mine ? <Button size="sm" look="quiet" href={`/m/${d.clientId}/dokumente?dokument=${d.id}`}>Ansehen</Button> : <Button size="sm" onClick={() => setTaking(d.id)}>Zugriff nehmen</Button>) },
            ]} />
        </Card>
      )}
      {editing && <GroupDialog group={editing} onClose={() => setEditing(null)} />}
      {taking !== null && <TakeDialog id={taking} onClose={() => setTaking(null)} />}
    </>
  )
}

function GroupDialog({ group, onClose }: { group: { id: number | null; name: string; people: number[] }; onClose: () => void }) {
  const { data: people } = api.documents.colleagues.use()
  const [value, setValue] = useState(group)
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const save = api.documents.saveDocumentGroup.useMutation({ success: 'Gruppe gespeichert', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title={group.id === null ? 'Gruppe anlegen' : 'Gruppe ändern'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="document-group" busy={save.isPending}>Speichern</Button></>}>
      <Form id="document-group" className="flex flex-col gap-4" onSubmit={() => save.mutate(value)}>
        {error && error.field !== 'name' && <Callout tone="bad">{error.text}</Callout>}
        <Field label="Name" error={error?.field === 'name' ? error.text : undefined}><TextInput value={value.name} onChange={(name) => (setError(null), setValue({ ...value, name }))} placeholder="Kanzleileitung" /></Field>
        <fieldset><legend className="text-sm font-medium text-muted mb-1">Mitglieder</legend>{people?.map((p) => <Checkbox key={p.id} checked={value.people.includes(p.id)} onChange={(on) => setValue({ ...value, people: on ? [...value.people, p.id] : value.people.filter((id) => id !== p.id) })} label={p.name} />)}</fieldset>
      </Form>
    </Dialog>
  )
}

function TakeDialog({ id, onClose }: { id: number; onClose: () => void }) {
  const [, go] = useLocation()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string>()
  const take = api.documents.takeAccess.useMutation({ onSuccess: ({ clientId }) => go(`/m/${clientId}/dokumente?dokument=${id}`), onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title="Zugriff nehmen" hint="Die bisherigen Personen erhalten eine Mitteilung mit Ihrem Grund." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="take-access" busy={take.isPending}>Zugriff nehmen</Button></>}>
      <Form id="take-access" onSubmit={() => take.mutate({ id, reason })}><Field label="Grund" error={error}><TextInput value={reason} onChange={(v) => (setReason(v), setError(undefined))} placeholder="Mitarbeiterin ausgeschieden" /></Field></Form>
    </Dialog>
  )
}
