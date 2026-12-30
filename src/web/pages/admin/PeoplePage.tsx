import { useState } from 'react'
import { UserPlus, Users } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Card, Empty, Page, SearchInput, Spacer, Switch, Table, Tabs, toast, Toolbar } from '../../kit/index.ts'
import { when } from '../portal/parts.tsx'
import { Groups } from './Groups.tsx'
import { type Invited, InviteDialog, waitingText } from './InviteDialog.tsx'
import { PersonSheet } from './PersonSheet.tsx'
import { Sites } from './Sites.tsx'

export type Person = Out<'system', 'users'>[number]
type Kind = Person['kind'] | 'blocked'
type Tab = Kind | 'groups' | 'sites'
const roleNames: Record<string, string> = { admin: 'Administration', partner: 'Kanzleileitung', staff: 'Mitarbeit', client: 'Mandant', employee: 'Beschäftigte' }

export default function PeoplePage() {
  const whole = useMe().siteId === null
  const users = api.system.users.use()
  const sites = api.system.sites.use()
  const security = api.system.security.use(whole ? {} : false)
  const [view, setTab] = useState<Tab>('staff')
  const tab: Kind = view === 'groups' || view === 'sites' ? 'staff' : view
  const [text, setText] = useState('')
  const [open, setOpen] = useState<Person | 'new' | null>(null)
  const [invited, setInvited] = useState<Invited | null>(null)
  const force = api.system.saveSecurity.useMutation({ success: 'Gilt ab der nächsten Anmeldung' })
  const all = users.data
  const of = (kind: Kind) => all?.filter((u) => (kind === 'blocked' ? !u.active : u.active && u.kind === kind)) ?? []
  const words = text.toLowerCase()
  const rows = all && of(tab).filter((u) => `${u.name} ${u.email} ${u.clients.map((c) => `${c.number} ${c.name}`).join(' ')}`.toLowerCase().includes(words))
  const without = of('staff').filter((u) => !u.twoFactor && !u.invited).length
  const setForce = (value: 'none' | 'staff' | 'all') => force.mutate({ force: value })
  return (
    <Page title="Personen und Rechte" actions={view === tab && <Button look="primary" icon={UserPlus} onClick={() => setOpen('new')}>Zugang anlegen</Button>}>
      <Tabs<Tab> value={view} onChange={setTab} items={[{ value: 'staff', label: 'Kanzlei', count: of('staff').length }, { value: 'client', label: 'Mandanten', count: of('client').length }, { value: 'employee', label: 'Beschäftigte', count: of('employee').length }, { value: 'blocked', label: 'Gesperrt', count: of('blocked').length }, { value: 'groups', label: 'Mandantengruppen' }, ...(whole ? [{ value: 'sites' as const, label: 'Standorte' }] : [])]} />
      {view === 'groups' && <Groups staff={of('staff')} />}
      {view === 'sites' && <Sites />}
      {view === tab && <>
      <Toolbar><SearchInput value={text} onChange={setText} placeholder="Name, E-Mail oder Mandant" /><Spacer /></Toolbar>
      <Card flush>
        <Table rows={rows} rowKey={(u) => u.id} onRow={setOpen} empty={<Empty icon={Users} title="Niemand in dieser Liste">{tab === 'employee' ? 'Zugänge für Beschäftigte entstehen beim Mandanten unter „Lohn und Personal“ oder hier.' : 'Legen Sie einen Zugang an und schicken Sie der Person den Link.'}</Empty>} columns={[
          { key: 'name', label: 'Name', render: (u) => <span className="block py-1.5"><span className="block font-medium">{u.name}</span><span className="block text-sm text-muted">{u.email}</span></span> },
          { key: 'role', label: tab === 'staff' ? 'Rolle' : 'Mandant', value: (u) => (u.kind === 'staff' ? roleNames[u.role]! : u.clients.map((c) => c.name).join(', ')), render: (u) => (u.kind === 'staff' ? roleNames[u.role] : <span className="line-clamp-2">{u.clients.map((c) => c.name).join(', ') || <Badge tone="warn">keiner zugeordnet</Badge>}</span>) },
          ...(tab === 'staff' ? [{ key: 'clients', label: 'Mandanten', wide: true, value: (u: Person) => (u.role !== 'staff' || u.allClients ? 'alle' : u.clients.length ? String(u.clients.length) : 'keine') }] : []),
          ...(tab === 'staff' && whole && sites.data?.length ? [{ key: 'site', label: 'Standort', wide: true, value: (u: Person) => sites.data!.find((s) => s.id === u.siteId)?.name ?? 'gesamte Kanzlei' }] : []),
          { key: 'twoFactor', label: 'Zweiter Faktor', width: 130, wide: true, render: (u) => (u.twoFactor ? 'an' : <span className="text-muted">aus</span>) },
          { key: 'lastLogin', label: 'Zuletzt da', width: 130, render: (u) => (u.invited ? <Badge tone={u.inviteOpen ? 'accent' : 'warn'}>{u.inviteOpen ? 'eingeladen' : 'Link abgelaufen'}</Badge> : (when(u.lastLogin) || 'nie')) },
        ]} />
      </Card>
      {whole && <Card title="Sicherheit bei der Anmeldung">
        <Switch checked={(security.data?.force ?? 'none') !== 'none'} disabled={!security.data} onChange={(on) => setForce(on ? 'staff' : 'none')} label="Zweiter Faktor ist Pflicht für die Kanzlei" hint={without ? `${without === 1 ? 'Eine Person hat' : `${without} Personen haben`} noch keinen. Sie richten ihn bei der nächsten Anmeldung ein.` : 'Alle in der Kanzlei haben einen eingerichtet.'} />
        <Switch checked={security.data?.force === 'all'} disabled={!security.data} onChange={(on) => setForce(on ? 'all' : 'staff')} label="Auch für Mandanten und Beschäftigte" />
      </Card>}
      </>}
      {open && <PersonSheet person={open === 'new' ? null : open} kind={tab === 'blocked' ? 'staff' : tab} onClose={() => setOpen(null)} onInvite={(i) => (setOpen(null), setInvited(i))} onSaved={(waitingFor) => (setOpen(null), toast(waitingFor ? waitingText(waitingFor) : 'Gespeichert'))} />}
      {invited && <InviteDialog invited={invited} onClose={() => setInvited(null)} />}
    </Page>
  )
}
