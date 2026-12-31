import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import type { Permissions } from '~/server/module.ts'
import { api, type Out } from '../../api.ts'
import { useAdmin, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Combobox, Dialog, Field, NumberInput, Segmented, Sheet, Switch, Table } from '../../kit/index.ts'
import { when } from '../portal/parts.tsx'
import { GroupsCard } from '../portal/PeopleGroups.tsx'
import { type Invited, InviteDialog, waitingText } from './InviteDialog.tsx'
import { allAreas, beyond, clientAreas, clientPresets, describe, PermsEditor, Presets, staffPresets } from './PermsEditor.tsx'

type Row = Out<'clients', 'access'>[number]

/** Who can open this client. Changing it is up to the administration. */
export function ClientAccess() {
  const client = useClient()
  const admin = useAdmin()
  const rows = api.clients.access.use({ clientId: client.id })
  const [edit, setEdit] = useState<Row | null>(null)
  const [adding, setAdding] = useState(false)
  const [invited, setInvited] = useState<Invited | null>(null)
  const needed = client.approvers
  const setNeeded = api.portal.setApprovers.useMutation({ success: 'Gilt für neue Freigaben' })
  const setSeats = api.portal.setSeats.useMutation({ success: 'Gespeichert' })
  const own = (r: Row) => r.role === 'admin' || r.role === 'partner'
  return (
    <>
      <Card title="Wer Zugriff hat" flush actions={admin && <Button size="sm" icon={UserPlus} onClick={() => setAdding(true)}>Zugriff geben</Button>}>
        <Table rows={rows.data} rowKey={(r) => r.id} onRow={admin ? (r) => !own(r) && setEdit(r) : undefined} columns={[
          { key: 'name', label: 'Name', render: (r) => <span className="block py-1.5"><span className="block font-medium">{r.name}</span><span className="block text-sm text-muted">{r.email}</span></span> },
          { key: 'kind', label: 'Seite', width: 110, render: (r) => (r.kind === 'staff' ? 'Kanzlei' : <Badge tone="accent">Mandant</Badge>) },
          { key: 'levels', label: 'Rechte', wide: true, sortable: false, render: (r) => <span className="block py-1.5 text-sm text-muted">{own(r) ? 'alles, als Kanzleileitung' : `${describe(r.levels)}${r.kind === 'client' && r.approve ? '; darf freigeben' : ''}`}</span> },
          { key: 'own', label: '', width: 130, wide: true, render: (r) => (r.groupName ? <Badge>{r.groupName}</Badge> : r.kind === 'staff' && r.own && Object.keys(r.own).length > 0 && <Badge>abweichend</Badge>) },
          { key: 'lastLogin', label: 'Zuletzt da', width: 110, wide: true, render: (r) => when(r.lastLogin) || 'nie' },
        ]} />
      </Card>
      <Card title="Der Mandant verwaltet selbst">
        <div className="flex flex-wrap items-center justify-between gap-3"><span>Wie viele Zugänge darf er höchstens haben?<span className="block text-sm text-muted">Einladen kann nur, wer die Zugänge des Unternehmens verwaltet, und nur mit eigenen Rechten. 0: Nur Sie laden ein.</span></span><span className="w-24"><NumberInput digits={0} aria-label="Zugänge" value={client.seats} onChange={(seats) => seats !== null && seats !== client.seats && setSeats.mutate({ clientId: client.id, seats })} /></span></div>
      </Card>
      {admin && <ClientGroups />}
      <Card title="Freigaben durch den Mandanten">
        <div className="flex flex-wrap items-center justify-between gap-3"><span>Wie viele Personen müssen zustimmen?</span><Segmented label="Personen" value={String(needed)} onChange={(v) => setNeeded.mutate({ clientId: client.id, needed: Number(v) })} items={['1', '2', '3'].map((n) => ({ value: n, label: n }))} /></div>
      </Card>
      {!admin && <p className="text-muted">Rechte ändert die Administration.</p>}
      {edit && <EditAccess person={edit} staff={edit.kind === 'staff'} start={edit} onInvite={setInvited} onClose={() => setEdit(null)} />}
      {adding && <AddAccess taken={rows.data ?? []} onInvite={setInvited} onClose={() => setAdding(false)} />}
      {invited && <InviteDialog invited={invited} onClose={() => setInvited(null)} />}
    </>
  )
}

function ClientGroups() {
  const client = useClient()
  const { data } = api.portal.people.use({ clientId: client.id })
  return data && data.rows.length > 0 ? <GroupsCard people={data} /> : null
}

function EditAccess({ person, staff, start, onInvite, onClose }: { person: Pick<Row, 'id' | 'name' | 'email'>; staff: boolean; start: Pick<Row, 'own' | 'approve' | 'manage' | 'groupName'> | null; onInvite: (i: Invited) => void; onClose: () => void }) {
  const client = useClient()
  const [perms, setPerms] = useState(start?.own ?? (staff ? {} : clientPresets[0]!.perms))
  const [approve, setApprove] = useState(start?.approve ?? true)
  const [manage, setManage] = useState(start?.manage ?? false)
  const { id: userId, name, email } = person
  const save = api.system.setAccess.useMutation({ success: (r) => (r.waiting ? waitingText(email) : 'Gespeichert'), onSuccess: (r) => (onClose(), r.invite && onInvite({ id: userId, name, email, token: r.invite, fresh: true })) })
  const areas = staff ? allAreas : clientAreas
  return (
    <Sheet open title={name} hint={`Rechte bei ${client.name}`} onClose={onClose} footer={<>
      {start?.own && <Button look="danger" className="mr-auto" onClick={() => save.mutate({ userId, clientId: client.id, access: null })}>{staff ? 'Abweichung entfernen' : 'Zugriff entziehen'}</Button>}
      <Button onClick={onClose}>Abbrechen</Button>
      <Button look="primary" busy={save.isPending} onClick={() => save.mutate({ userId, clientId: client.id, access: { perms, approve, manage } })}>Speichern</Button>
    </>}>
      <div className="grid gap-3">
        {start?.groupName && <Callout>Diese Person ist in der Gruppe „{start.groupName}“. Andere Rechte nehmen sie heraus.</Callout>}
        <Presets items={staff ? staffPresets : clientPresets} onPick={(p) => (setPerms(p.perms), !staff && (setApprove(p.approve ?? false), setManage(p.manage ?? false)))} />
        <PermsEditor perms={perms} onChange={setPerms} areas={areas} />
        {staff && <Callout>Hier gewählte Bereiche gelten nur bei diesem Mandanten und gehen den allgemeinen Rechten der Person vor.</Callout>}
        {!staff && <Switch checked={approve} onChange={setApprove} label="Darf freigeben" />}
        {!staff && <Switch checked={manage} onChange={setManage} label="Verwaltet die Zugänge des Unternehmens" />}
        {!staff && (manage || start?.manage) && <StrongerGroups perms={perms} approve={approve} />}
      </div>
    </Sheet>
  )
}

/** Taking a right from the administrator of a client takes it from nobody in the groups. */
function StrongerGroups({ perms, approve }: { perms: Permissions; approve: boolean }) {
  const { data } = api.portal.people.use({ clientId: useClient().id })
  return data?.groups.map((g) => {
    const more = beyond(g.perms, perms)
    const rights = [...(Object.keys(more).length ? [describe(more)] : []), ...(g.approve && !approve ? ['darf freigeben'] : [])]
    return rights.length > 0 && <Callout key={g.id} tone="warn">Die Gruppe „{g.name}“ hat weiter mehr Rechte als diese Person: {rights.join('; ')}.</Callout>
  })
}

function AddAccess({ taken, onInvite, onClose }: { taken: Row[]; onInvite: (i: Invited) => void; onClose: () => void }) {
  const users = api.system.users.use()
  const [chosen, setChosen] = useState<number | null>(null)
  const free = (users.data ?? []).filter((u) => u.active && u.kind !== 'employee' && !taken.some((t) => t.id === u.id))
  const user = free.find((u) => u.id === chosen)
  if (user) return <EditAccess person={user} staff={user.kind === 'staff'} start={null} onInvite={onInvite} onClose={onClose} />
  return (
    <Dialog open size="sm" title="Zugriff geben" onClose={onClose}>
      <div className="grid gap-3 min-h-72 content-start">
        <Field label="Person mit Zugang"><Combobox value={null} onChange={(email) => setChosen(free.find((u) => u.email === email)?.id ?? null)} options={free.map((u) => ({ value: u.email, label: u.name }))} placeholder="Name oder E-Mail" /></Field>
        <p className="text-muted">Jemand Neues laden Sie unter „Personen und Rechte“ ein.</p>
        <div><Button href="~/verwaltung/personen">Personen und Rechte</Button></div>
      </div>
    </Dialog>
  )
}
