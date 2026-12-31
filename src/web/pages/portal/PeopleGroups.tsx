import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { Permissions } from '~/server/module.ts'
import { api, type ApiError, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Card, Checkbox, confirm, Empty, Field, Select, Sheet, Switch, Table, TextInput } from '../../kit/index.ts'
import { clientAreas, describe, PermsEditor } from '../admin/PermsEditor.tsx'

type People = Out<'portal', 'people'>
export type PeopleGroup = People['groups'][number]

/** Groups of colleagues with the same rights, for the administrator of the client and for the firm. */
export function GroupsCard({ people }: { people: People }) {
  const [open, setOpen] = useState<PeopleGroup | 'new' | null>(null)
  const nameOf = (id: number) => people.rows.find((p) => p.id === id)?.name
  return (
    <Card title="Gruppen" flush={people.groups.length > 0} actions={<Button size="sm" icon={Plus} onClick={() => setOpen('new')}>Gruppe</Button>}>
      {people.groups.length === 0 ? <Empty title="Noch keine Gruppe">Wer in einer Gruppe ist, hat ihre Rechte. Ändern Sie die Gruppe, gilt es für alle darin.</Empty> : (
        <Table rows={people.groups} rowKey={(g) => g.id} onRow={(g) => g.editable && setOpen(g)} columns={[
          { key: 'name', label: 'Gruppe', render: (g) => <span className="block py-1.5"><span className="block font-medium">{g.name}</span>{!g.editable && <span className="block text-sm text-muted">Mehr Rechte als Sie. Ändern kann sie Ihre Kanzlei.</span>}</span> },
          { key: 'perms', label: 'Rechte', wide: true, sortable: false, render: (g) => <span className="block py-1.5 text-sm text-muted">{describe(g.perms)}{g.approve && '; darf freigeben'}</span> },
          { key: 'members', label: 'Personen', sortable: false, render: (g) => <span className="text-muted">{g.members.map(nameOf).join(', ') || 'niemand'}</span> },
        ]} />
      )}
      {open && <GroupSheet group={open === 'new' ? null : open} people={people} onClose={() => setOpen(null)} />}
    </Card>
  )
}

function GroupSheet({ group: g, people, onClose }: { group: PeopleGroup | null; people: People; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState({ name: g?.name ?? '', perms: g?.perms ?? ({ stammdaten: 'read' } as Permissions), approve: g?.approve ?? false, userIds: g?.members ?? [] })
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.portal.saveGroup.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.portal.removeGroup.useMutation({ success: 'Gruppe gelöscht', onSuccess: onClose })
  const choices = people.rows.filter((p) => p.editable || form.userIds.includes(p.id))
  const leaving = (g?.members ?? []).filter((id) => !form.userIds.includes(id)).map((id) => people.rows.find((p) => p.id === id)?.name)
  const groupOf = (id: number) => people.groups.find((x) => x.id !== g?.id && x.members.includes(id))?.name
  return (
    <Sheet open title={g ? g.name : 'Neue Gruppe'} onClose={onClose} footer={<>{g && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: `Gruppe „${g.name}“ löschen?`, text: g.members.length ? 'Wer darin ist, sieht danach nur noch die Stammdaten, bis Sie neue Rechte vergeben.' : undefined, action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: g.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={!form.name.trim()} onClick={() => save.mutate({ clientId: client.id, id: g?.id, ...form })}>Speichern</Button></>}>
      <div className="grid gap-4">
        {error && error.field !== 'name' && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Name" error={error?.field === 'name' && error.message}><TextInput autoFocus={!g} value={form.name} onChange={(name) => set({ name })} placeholder="zum Beispiel Büro" /></Field>
        <PermsEditor perms={form.perms} onChange={(perms) => set({ perms })} areas={clientAreas} limit={people.own} />
        {(people.approve || form.approve) && <Switch checked={form.approve} onChange={(approve) => set({ approve })} label="Darf Steuererklärungen und Abschlüsse freigeben" />}
        <section className="grid gap-1">
          <h3 className="font-semibold">Personen</h3>
          {choices.length === 0 && <p className="text-muted">Noch niemand, den Sie ändern dürfen. Laden Sie zuerst eine Person ein.</p>}
          {choices.map((p) => <Checkbox key={p.id} checked={form.userIds.includes(p.id)} onChange={(on) => set({ userIds: on ? [...form.userIds, p.id] : form.userIds.filter((id) => id !== p.id) })} label={<span>{p.name}{groupOf(p.id) && <span className="text-muted">, bisher in {groupOf(p.id)}</span>}</span>} />)}
        </section>
        {leaving.length > 0 && <Callout tone="warn">{leaving.join(', ')}: ohne Gruppe nur noch die Stammdaten, bis Sie neue Rechte vergeben.</Callout>}
        <p className="text-sm text-muted">Die Rechte der Gruppe ersetzen die bisherigen Rechte der Person. Jede Person gehört zu höchstens einer Gruppe.</p>
      </div>
    </Sheet>
  )
}

export interface Rights {
  groupId: number | null
  perms: Permissions
  approve: boolean
}
/** Rights of one person: those of a group, or chosen one by one. */
export function RightsChoice({ value, onChange, people }: { value: Rights; onChange: (value: Rights) => void; people: People }) {
  const groups = people.groups.filter((g) => g.editable || g.id === value.groupId)
  const group = groups.find((g) => g.id === value.groupId)
  return (
    <>
      {groups.length > 0 && <Field label="Rechte"><Select value={String(value.groupId ?? '')} empty="einzeln festlegen" onChange={(id) => onChange({ ...value, groupId: Number(id) || null })} options={groups.map((g) => ({ value: String(g.id), label: `wie Gruppe ${g.name}` }))} /></Field>}
      {group ? <p className="text-muted">{describe(group.perms)}{group.approve && '; darf freigeben'}</p> : (
        <>
          <PermsEditor perms={value.perms} onChange={(perms) => onChange({ ...value, perms })} areas={clientAreas} limit={people.own} />
          {(people.approve || value.approve) && <Switch checked={value.approve} onChange={(approve) => onChange({ ...value, approve })} label="Darf Steuererklärungen und Abschlüsse freigeben" />}
        </>
      )}
    </>
  )
}
