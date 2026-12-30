import { useState } from 'react'
import { Layers, Plus, Trash2 } from 'lucide-react'
import type { Permissions } from '~/server/module.ts'
import { api, type Out } from '../../api.ts'
import { Button, Callout, Card, Combobox, confirm, Details, Empty, Field, Sheet, Table, TextInput } from '../../kit/index.ts'
import type { Person } from './PeoplePage.tsx'
import { describe, PermsEditor, Presets, staffPresets } from './PermsEditor.tsx'
import { PickList } from './PickList.tsx'

type Group = Out<'clients', 'groups'>[number]
const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`)

/** Groups of clients with rights of their own: a team gets its clients once instead of one by one. */
export function Groups({ staff }: { staff: Person[] }) {
  const groups = api.clients.groups.use()
  const [open, setOpen] = useState<Group | 'new' | null>(null)
  const add = <Button look="primary" icon={Plus} onClick={() => setOpen('new')}>Gruppe anlegen</Button>
  return (
    <>
      <Card flush title={groups.data?.length ? 'Mandantengruppen' : undefined} actions={groups.data?.length ? add : undefined}>
        <Table rows={groups.data} rowKey={(g) => g.id} onRow={setOpen} current={open && open !== 'new' ? open.id : null}
          empty={<Empty icon={Layers} title="Noch keine Gruppe" action={add}>Fassen Sie Mandanten zusammen, die dasselbe Team betreut, und geben Sie den Personen einmal Rechte für alle. Kommt ein Mandant dazu, gelten sie auch dort.</Empty>}
          columns={[
            { key: 'name', label: 'Gruppe' },
            { key: 'clients', label: 'Mandanten', width: 130, value: (g) => g.clients.length },
            { key: 'people', label: 'Personen', wide: true, value: (g) => g.people.map((p) => p.name).join(', ') || 'noch niemand' },
          ]} />
      </Card>
      {open && <GroupSheet group={open === 'new' ? null : open} staff={staff.filter((p) => p.role === 'staff')} onClose={() => setOpen(null)} />}
    </>
  )
}

function GroupSheet({ group, staff, onClose }: { group: Group | null; staff: Person[]; onClose: () => void }) {
  const clients = api.clients.list.use()
  const [name, setName] = useState(group?.name ?? '')
  const [picked, setPicked] = useState(new Set(group?.clients.map((c) => c.id)))
  const [people, setPeople] = useState<{ userId: number; name: string; perms: Permissions }[]>(group?.people.map((p) => ({ userId: p.id, name: p.name, perms: p.perms })) ?? [])
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const save = api.clients.saveGroup.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.clients.removeGroup.useMutation({ success: 'Gruppe aufgelöst', onSuccess: onClose })
  const free = staff.filter((p) => !people.some((x) => x.userId === p.id))
  const add = (email: string) => {
    const p = free.find((x) => x.email === email)
    if (p) setPeople([...people, { userId: p.id, name: p.name, perms: p.perms }])
  }
  const change = (userId: number, perms: Permissions) => setPeople(people.map((p) => (p.userId === userId ? { ...p, perms } : p)))
  return (
    <Sheet open size="lg" title={group ? group.name : 'Gruppe anlegen'} onClose={onClose} footer={<>
      {group && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: `${group.name} auflösen?`, text: 'Die Rechte aus der Gruppe enden sofort. Mandanten und Personen bleiben.', action: 'Auflösen', danger: true })) && remove.mutate({ id: group.id })}>Auflösen</Button>}
      <Button onClick={onClose}>Abbrechen</Button>
      <Button look="primary" busy={save.isPending} disabled={!name.trim() || picked.size === 0} onClick={() => save.mutate({ id: group?.id, name, clientIds: [...picked], people: people.map(({ userId, perms }) => ({ userId, perms })) })}>Speichern</Button>
    </>}>
      <div className="grid grid-cols-1 gap-5">
        {error && error.field !== 'name' && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Name" error={error?.field === 'name' && error.message}><TextInput autoFocus={!group} value={name} onChange={(v) => (setName(v), setError(null))} placeholder="Zum Beispiel Team Lohn" /></Field>
        <section className="grid grid-cols-1 gap-2"><h3 className="font-semibold">Mandanten</h3><PickList items={(clients.data ?? []).map((c) => ({ id: c.id, label: `${c.number} ${c.name}` }))} picked={picked} onChange={setPicked} placeholder="Nummer oder Name" /></section>
        <section className="grid grid-cols-1 gap-2">
          <h3 className="font-semibold">Personen und Rechte</h3>
          {people.map((p) => (
            <div key={p.userId} className="grid gap-2 rounded-lg border border-line px-4 py-3">
              <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-medium">{p.name}</span><Button look="quiet" size="sm" icon={Trash2} aria-label={`${p.name} entfernen`} onClick={() => setPeople(people.filter((x) => x.userId !== p.userId))} /></div>
              <p className="text-sm text-muted">{describe(p.perms)}</p>
              <Details label="Rechte ändern"><div className="grid gap-2.5"><Presets items={staffPresets} onPick={(x) => change(p.userId, x.perms)} /><PermsEditor perms={p.perms} onChange={(perms) => change(p.userId, perms)} /></div></Details>
            </div>
          ))}
          {free.length > 0 && <Combobox value={null} onChange={add} options={free.map((p) => ({ value: p.email, label: p.name }))} placeholder="Person hinzufügen" />}
          <p className="text-sm text-muted">{count(people.length, 'Person', 'Personen')}. Hier gewählte Bereiche gehen bei diesen Mandanten den allgemeinen Rechten vor; was bei einem einzelnen Mandanten eingestellt ist, geht der Gruppe vor. Die Kanzleileitung darf ohnehin alles.</p>
        </section>
      </div>
    </Sheet>
  )
}
