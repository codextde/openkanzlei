import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Dialog, Empty, Field, Fields, Page, Sheet, Spinner, Table, TextInput, toast } from '../../kit/index.ts'
import { clientAreas } from '../admin/PermsEditor.tsx'
import { LinkBox } from '../hr/LinkBox.tsx'
import { when } from './parts.tsx'
import { GroupsCard, type Rights, RightsChoice } from './PeopleGroups.tsx'

type People = Out<'portal', 'people'>
type Person = People['rows'][number]

/** For the person who manages access at the client: colleagues and their rights, never more than one's own. */
export default function People() {
  const client = useClient()
  const data = api.portal.people.use({ clientId: client.id })
  const [edit, setEdit] = useState<Person | null>(null)
  const [adding, setAdding] = useState(false)
  const [link, setLink] = useState<string | null>(null)
  const withdraw = api.portal.removePerson.useMutation({ success: 'Einladung zurückgezogen' })
  if (!data.data) return <Spinner />
  if (!data.data.manage) return <Page title="Zugänge"><Card><Empty title="Das macht bei Ihnen jemand anderes">Neue Zugänge und Rechte verwaltet eine andere Person in Ihrem Unternehmen oder Ihre Kanzlei.</Empty></Card></Page>
  return (
    <Page title="Zugänge" hint="Wer aus Ihrem Unternehmen sich anmelden kann und was die Person sieht" actions={data.data.seats > 0 && <Button look="primary" icon={UserPlus} onClick={() => setAdding(true)}>Person einladen</Button>}>
      <Card flush>
        <Table rows={data.data.rows} rowKey={(p) => p.id} onRow={(p) => p.editable && setEdit(p)} columns={[
          { key: 'name', label: 'Name', render: (p) => <span className="block py-1.5"><span className="block font-medium">{p.name}</span><span className="block text-sm text-muted">{p.email}</span></span> },
          { key: 'groupId', label: 'Gruppe', width: 130, wide: true, render: (p) => data.data.groups.find((g) => g.id === p.groupId)?.name },
          { key: 'areas', label: 'Sieht', wide: true, render: (p) => <span className="text-muted">{clientAreas.filter(([a]) => (p.perms[a] ?? 'none') !== 'none').map(([, l]) => l).join(', ') || 'nichts'}</span> },
          { key: 'approve', label: 'Freigeben', width: 110, render: (p) => (p.approve ? 'ja' : 'nein') },
          { key: 'lastLogin', label: 'Zuletzt da', width: 120, wide: true, render: (p) => (p.invited ? <Badge tone="warn">eingeladen</Badge> : when(p.lastLogin)) },
        ]} />
      </Card>
      <GroupsCard people={data.data} />
      {edit && <Edit person={edit} people={data.data} onClose={() => setEdit(null)} />}
      {data.data.waiting.length > 0 && <Card title="Wartet auf Bestätigung">
        <p className="mb-2 text-muted">Der Zugang beginnt, sobald die Person den Link in ihrer E-Mail benutzt hat.</p>
        {data.data.waiting.map((p) => <div key={p.id} className="flex items-center justify-between gap-3 py-1"><span className="min-w-0 truncate">{p.email}</span><Button size="sm" look="quiet" onClick={() => withdraw.mutate({ clientId: client.id, userId: p.id })}>Zurückziehen</Button></div>)}
      </Card>}
      <p className="text-sm text-muted">{data.data.seats === 0 ? 'Neue Personen lädt Ihre Kanzlei ein.' : `${data.data.used} von ${data.data.seats} Zugängen sind vergeben. Mehr richtet Ihre Kanzlei ein.`}</p>
      {adding && <Invite people={data.data} onClose={() => setAdding(false)} onLink={(l) => (setAdding(false), setLink(l))} />}
      {link && <Dialog open size="sm" title="Link für die neue Person" onClose={() => setLink(null)} footer={<Button onClick={() => setLink(null)}>Fertig</Button>}><LinkBox link={`${location.origin}/?einladung=${link}`} hint="Gilt 14 Tage und nur einmal. Bitte auf sicherem Weg weitergeben: Wer den Link hat, kommt in den Zugang." /></Dialog>}
    </Page>
  )
}

function Edit({ person, people, onClose }: { person: Person; people: People; onClose: () => void }) {
  const client = useClient()
  const [rights, setRights] = useState<Rights>({ groupId: person.groupId, perms: person.perms, approve: person.approve })
  const save = api.portal.savePerson.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.portal.removePerson.useMutation({ success: 'Zugang beendet', onSuccess: onClose })
  return (
    <Sheet open title={person.name} hint={person.email} onClose={onClose} footer={<><Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: `${person.name} den Zugang nehmen?`, text: 'Die Person sieht Ihr Unternehmen ab sofort nicht mehr.', action: 'Zugang beenden', danger: true })) && remove.mutate({ clientId: client.id, userId: person.id })}>Zugang beenden</Button><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ clientId: client.id, userId: person.id, ...rights })}>Speichern</Button></>}>
      <div className="grid gap-4">
        <RightsChoice value={rights} onChange={setRights} people={people} />
        <Callout>Mehr Rechte, als Sie selbst haben, vergibt nur Ihre Kanzlei.</Callout>
      </div>
    </Sheet>
  )
}

function Invite({ people, onClose, onLink }: { people: People; onClose: () => void; onLink: (link: string) => void }) {
  const client = useClient()
  const [form, setForm] = useState({ name: '', email: '', rights: { groupId: null, perms: { stammdaten: 'read' }, approve: false } as Rights })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.portal.invitePerson.useMutation({ onSuccess: (r) => (r.link ? onLink(r.link) : (toast(`An ${r.email} ist eine Einladung unterwegs`), onClose())), onError: (e) => (setError(e), true) })
  return (
    <Sheet open title="Person einladen" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} disabled={!form.name.trim() || !form.email.trim()} onClick={() => save.mutate({ clientId: client.id, name: form.name, email: form.email, ...form.rights })}>Einladen</Button></>}>
      <div className="grid gap-4">
        {error && error.field !== 'name' && error.field !== 'email' && <Callout tone="bad">{error.message}</Callout>}
        <Fields>
          <Field label="Name" error={error?.field === 'name' && error.message}><TextInput autoFocus value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="E-Mail" error={error?.field === 'email' && error.message}><TextInput type="email" value={form.email} onChange={(email) => set({ email })} /></Field>
        </Fields>
        <RightsChoice value={form.rights} onChange={(rights) => set({ rights })} people={people} />
        <p className="text-sm text-muted">Mehr Rechte, als Sie selbst haben, vergibt nur Ihre Kanzlei. Sie erfährt von jeder Einladung.</p>
      </div>
    </Sheet>
  )
}
