import { useMemo, useState } from 'react'
import { Ban, KeyRound, LogOut, Plus, ShieldOff, Trash2, Unlock } from 'lucide-react'
import type { Permissions } from '~/server/module.ts'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Callout, Combobox, confirm, Details, Facts, Field, Fields, Segmented, Select, Sheet, Switch, TextInput } from '../../kit/index.ts'
import { when } from '../portal/parts.tsx'
import type { Invited } from './InviteDialog.tsx'
import type { Person } from './PeoplePage.tsx'
import { clientAreas, clientPresets, describe, PermsEditor, Presets, staffPresets } from './PermsEditor.tsx'

type Access = Pick<Person['clients'][number], 'clientId' | 'number' | 'name' | 'perms' | 'approve' | 'manage'>
interface Form {
  name: string
  email: string
  initials: string
  kind: Person['kind']
  role: 'admin' | 'partner' | 'staff'
  allClients: boolean
  perms: Permissions
  clients: Access[]
  siteId: number | null
}
const fresh = (kind: Person['kind']): Form => ({ name: '', email: '', initials: '', kind, role: 'staff', allClients: true, perms: staffPresets[0]!.perms, clients: [], siteId: null })

export function PersonSheet({ person, kind, onClose, onInvite, onSaved }: { person: Person | null; kind: Person['kind']; onClose: () => void; onInvite: (i: Invited) => void; /** With the address when a mailed link has to be used first. */ onSaved: (waitingFor?: string) => void }) {
  const me = useMe()
  const [form, setForm] = useState<Form>(() => (person ? { ...person, initials: person.initials ?? '', role: person.kind === 'staff' ? (person.role as Form['role']) : 'staff', perms: person.perms } : fresh(kind)))
  const [error, setError] = useState<{ field?: string; text: string }>()
  const set = (change: Partial<Form>) => setForm({ ...form, ...change })
  const staff = form.kind === 'staff'
  const save = api.system.saveUser.useMutation({
    onSuccess: (r) => (r.invite ? onInvite({ id: r.id, name: form.name, email: form.email, token: r.invite, fresh: true }) : onSaved(r.waiting ? form.email : undefined)),
    onError: (e) => (setError({ field: e.field, text: e.message }), true),
  })
  const submit = (active = person?.active ?? true) => {
    setError(undefined)
    save.mutate({
      id: person?.id, name: form.name, email: form.email, initials: form.initials || null, kind: form.kind, role: staff ? form.role : form.kind === 'client' ? 'client' : 'employee', allClients: staff && form.allClients, perms: staff ? form.perms : {}, active, siteId: me.siteId === null ? form.siteId : undefined,
      clients: form.clients.map(({ clientId, perms, approve, manage }) => ({ clientId, perms, approve, manage })),
    })
  }
  const own = person?.id === me.id
  const sites = api.system.sites.use()
  if (person?.shared) return <Shared person={person} onClose={onClose} />
  return (
    <Sheet open size="lg" title={person ? person.name : 'Zugang anlegen'} hint={person?.email} onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" busy={save.isPending} onClick={() => submit()}>{person ? 'Speichern' : 'Anlegen und einladen'}</Button></>}>
      <div className="grid gap-5">
        {!person && <Segmented value={form.kind} onChange={(k) => setForm({ ...fresh(k), name: form.name, email: form.email })} items={[{ value: 'staff', label: 'Kanzlei' }, { value: 'client', label: 'Mandant' }, { value: 'employee', label: 'Beschäftigte eines Mandanten' }]} />}
        <Fields>
          <Field label="Name"><TextInput autoFocus={!person} value={form.name} onChange={(name) => set({ name })} /></Field>
          <Field label="E-Mail" hint="Damit meldet sich die Person an." error={error?.field === 'email' && error.text}><TextInput type="email" value={form.email} onChange={(email) => set({ email })} /></Field>
          {staff && <Field label="Kürzel"><TextInput maxLength={4} value={form.initials} onChange={(initials) => set({ initials })} /></Field>}
          {staff && <Field label="Rolle"><Select value={form.role} disabled={own} onChange={(role) => set({ role })} options={[{ value: 'staff', label: 'Mitarbeit, Rechte wie unten' }, { value: 'partner', label: 'Kanzleileitung, darf alles bei allen Mandanten' }, { value: 'admin', label: 'Administration, zusätzlich diese Verwaltung' }]} /></Field>}
          {staff && me.siteId === null && (sites.data?.length ?? 0) > 0 && <Field label="Standort" hint={form.siteId ? 'Sieht nur Mandanten und Kollegen dieses Standorts.' : undefined}><Select value={form.siteId ?? 0} disabled={own} onChange={(id) => set({ siteId: id || null })} options={[{ value: 0, label: 'Gesamte Kanzlei' }, ...sites.data!.map((s) => ({ value: s.id, label: s.name }))]} /></Field>}
        </Fields>
        {staff && form.role === 'staff' && (
          <>
            <section className="grid gap-2.5">
              <h3 className="font-semibold">Rechte</h3>
              <Presets items={staffPresets} onPick={(p) => set({ perms: p.perms })} />
              <PermsEditor perms={form.perms} onChange={(perms) => set({ perms })} />
              <p className="text-sm text-muted">„Abschließen“ umfasst alles, was sich nicht zurücknehmen lässt: festschreiben, an Behörden senden, Lohn abrechnen.</p>
            </section>
            <section className="grid gap-2.5">
              <Switch checked={form.allClients} onChange={(allClients) => set({ allClients })} label="Alle Mandanten" hint={form.allClients ? 'Auch künftige. Für einzelne Mandanten können andere Rechte gelten.' : 'Nur die Mandanten in dieser Liste.'} />
              <ClientList staff rows={form.clients} onChange={(clients) => set({ clients })} />
            </section>
          </>
        )}
        {form.kind === 'client' && <section className="grid gap-2.5"><h3 className="font-semibold">Unternehmen und Rechte</h3><ClientList rows={form.clients} onChange={(clients) => set({ clients })} />{person && <Waiting person={person} />}</section>}
        {form.kind === 'employee' && <Callout>Diese Person sieht nur sich selbst: Lohnabrechnungen, Urlaub, eigene Daten. Verknüpft wird der Zugang beim Mandanten unter „Lohn und Personal“.</Callout>}
        {error && error.field !== 'email' && <Callout tone="bad">{error.text}</Callout>}
        {person && <PersonActions person={person} own={own} onInvite={onInvite} onActive={submit} />}
      </div>
    </Sheet>
  )
}

/** Somebody who is also with clients of another site: this one sees, but does not change the account. */
const Shared = ({ person, onClose }: { person: Person; onClose: () => void }) => (
  <Sheet open title={person.name} hint={person.email} onClose={onClose} footer={<Button onClick={onClose}>Schließen</Button>}>
    <div className="grid gap-4">
      <Callout>Diese Person hat auch bei einem anderen Standort Zugang. Name, Passwort und Sperre ändert deshalb die Administration der gesamten Kanzlei. Rechte bei Ihren Mandanten ändern Sie dort unter Stammdaten.</Callout>
      <Facts items={person.clients.map((c) => [`${c.number} ${c.name}`, describe(c.perms)])} />
    </div>
  </Sheet>
)

function ClientList({ rows, onChange, staff }: { rows: Access[]; onChange: (rows: Access[]) => void; staff?: boolean }) {
  const clients = api.clients.list.use()
  const [adding, setAdding] = useState(rows.length === 0 && !staff)
  const options = useMemo(() => (clients.data ?? []).filter((c) => !rows.some((r) => r.clientId === c.id)).map((c) => ({ value: String(c.number), label: c.name })), [clients.data, rows])
  const add = (nr: string) => {
    const c = clients.data?.find((x) => String(x.number) === nr)
    if (!c) return
    const preset = clientPresets[0]!
    onChange([...rows, { clientId: c.id, number: c.number, name: c.name, perms: staff ? {} : preset.perms, approve: !staff, manage: false }])
    setAdding(false)
  }
  const change = (id: number, part: Partial<Access>) => onChange(rows.map((r) => (r.clientId === id ? { ...r, ...part } : r)))
  return (
    <div className="grid gap-2">
      {rows.map((r) => (
        <div key={r.clientId} className="border border-line rounded-lg px-4 py-3 grid gap-2">
          <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-medium"><span className="text-muted font-normal">{r.number}</span> {r.name}</span><Button look="quiet" size="sm" icon={Trash2} aria-label="Entfernen" onClick={() => onChange(rows.filter((x) => x.clientId !== r.clientId))} /></div>
          <p className="text-sm text-muted">{staff && Object.keys(r.perms).length === 0 ? 'Rechte wie oben' : describe(r.perms)}{!staff && r.approve && '; darf freigeben'}{r.manage && '; verwaltet Zugänge'}</p>
          <Details label={staff ? 'Abweichende Rechte' : 'Rechte ändern'} open={!staff && !Object.keys(r.perms).length}>
            <div className="grid gap-2.5">
              <Presets items={staff ? staffPresets : clientPresets} onPick={(p) => change(r.clientId, { perms: p.perms, ...(staff ? {} : { approve: p.approve ?? false, manage: p.manage ?? false }) })} />
              <PermsEditor perms={r.perms} areas={staff ? undefined : clientAreas} onChange={(perms) => change(r.clientId, { perms })} />
              {!staff && (r.perms.stammdaten ?? 'none') === 'none' && <p className="text-sm text-warn">Ohne „Stammdaten lesen“ gibt es keine Nachrichten, Freigaben und Dokumente.</p>}
              {!staff && <Switch checked={r.approve} onChange={(approve) => change(r.clientId, { approve })} label="Darf freigeben" hint="Steuererklärungen, Abschlüsse und Zahlungen, soweit die Person den Bereich lesen darf." />}
              {!staff && <Switch checked={r.manage} onChange={(manage) => change(r.clientId, { manage })} label="Verwaltet die Zugänge des Unternehmens" hint="Kann Kollegen Rechte nehmen und geben, höchstens die eigenen." />}
            </div>
          </Details>
        </div>
      ))}
      {adding ? <Combobox value={null} onChange={add} options={options} placeholder="Mandant suchen" /> : <div><Button size="sm" icon={Plus} onClick={() => setAdding(true)}>{staff ? 'Mandant hinzufügen' : 'Unternehmen hinzufügen'}</Button></div>}
    </div>
  )
}

/** Companies the person was given, but that open only after the mailed link. */
function Waiting({ person }: { person: Person }) {
  const [gone, setGone] = useState<number[]>([])
  const withdraw = api.system.setAccess.useMutation({ success: 'Einladung zurückgezogen', onSuccess: (_, i) => setGone([...gone, i.clientId]) })
  return person.waiting.filter((c) => !gone.includes(c.clientId)).map((c) => (
    <div key={c.clientId} className="flex flex-wrap items-center gap-2 text-sm">
      <span className="min-w-0 flex-1">{c.name}: beginnt, sobald die Person den Link aus der E-Mail benutzt hat.</span>
      <Button size="sm" onClick={() => withdraw.mutate({ userId: person.id, clientId: c.clientId, access: null })}>Zurückziehen</Button>
    </div>
  ))
}

function PersonActions({ person, own, onInvite, onActive }: { person: Person; own: boolean; onInvite: (i: Invited) => void; onActive: (active: boolean) => void }) {
  const renew = api.system.renewInvite.useMutation({ onSuccess: (r) => onInvite({ ...person, token: r.invite, fresh: person.invited }) })
  const reset = api.system.resetTwoFactor.useMutation({ success: 'Der zweite Faktor ist entfernt' })
  const signOut = api.system.signOutUser.useMutation({ success: (r) => (r.ended === 1 ? 'Von einem Gerät abgemeldet' : `Von ${r.ended} Geräten abgemeldet`) })
  return (
    <section className="grid gap-3 border-t border-line pt-4">
      <Facts columns={2} items={[['Angelegt', when(person.createdAt)], ['Letzte Anmeldung', when(person.lastLogin, true) || 'noch nie'], ['Zweiter Faktor', person.twoFactor ? 'eingerichtet' : 'aus'], ['Angemeldete Geräte', String(person.sessions)], ...(person.kind === 'staff' ? [] : [['E-Mail bestätigt', person.mailConfirmed ? 'ja' : 'nein'] as [string, string]])]} />
      {!own && (
        <div className="flex flex-wrap gap-2">
          {person.active && <Button size="sm" icon={KeyRound} onClick={() => renew.mutate({ id: person.id })}>{person.invited ? 'Neuer Einladungslink' : 'Link für neues Passwort'}</Button>}
          {person.active && !person.invited && <Button size="sm" icon={ShieldOff} onClick={async () => (await confirm({ title: 'Passwort sofort sperren?', text: 'Für den Fall, dass jemand Fremdes hineingekommen ist: Passwort, Passkeys, alle Sitzungen und alle API-Schlüssel gelten ab sofort nicht mehr. Sie bekommen einen neuen Link.', action: 'Sperren', danger: true })) && renew.mutate({ id: person.id, block: true })}>Passwort sperren</Button>}
          {person.twoFactor && <Button size="sm" icon={Unlock} onClick={async () => (await confirm({ title: 'Zweiten Faktor entfernen?', text: 'Nur, wenn die Person ihr Telefon verloren hat und Sie sicher sind, dass sie es selbst ist. Authenticator-App und alle Passkeys gelten dann nicht mehr.', action: 'Entfernen', danger: true })) && reset.mutate({ id: person.id })}>Zweiten Faktor entfernen</Button>}
          {person.sessions > 0 && <Button size="sm" icon={LogOut} onClick={() => signOut.mutate({ id: person.id })}>Überall abmelden</Button>}
          {person.active ? <Button size="sm" look="danger" icon={Ban} onClick={async () => (await confirm({ title: `${person.name} sperren?`, text: 'Die Person kann sich nicht mehr anmelden. Was sie gebucht und geschrieben hat, bleibt.', action: 'Sperren', danger: true })) && onActive(false)}>Zugang sperren</Button> : <Button size="sm" icon={Unlock} onClick={() => onActive(true)}>Zugang wieder öffnen</Button>}
        </div>
      )}
    </section>
  )
}
