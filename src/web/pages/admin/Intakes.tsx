import { useState } from 'react'
import { FileText, Inbox, Link2, Send, UserPlus, X } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import type { IntakeField } from '~/server/modules/clients/intakeForm.ts'
import { fileKinds } from '~/server/modules/clients/intakeKinds.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Checkbox, Combobox, confirm, Dialog, Empty, Facts, Field, Form, Sheet, Spinner, Table, TextArea, TextInput } from '../../kit/index.ts'
import { LinkBox } from '../hr/LinkBox.tsx'
import { legalForms } from './legal.ts'

type Row = Out<'clients', 'intakes'>[number]
interface Link {
  id: number
  token: string
  mail: boolean
}
const state = (r: Row) => (r.expired ? <Badge>abgelaufen</Badge> : r.status === 'submitted' ? <Badge tone="accent">bitte prüfen</Badge> : r.status === 'open' ? <Badge tone={r.openedAt ? 'accent' : 'plain'}>{r.openedAt ? 'geöffnet' : 'verschickt'}</Badge> : <span className="text-muted">{r.status === 'done' ? 'übernommen' : 'zurückgezogen'}</span>)

/** Forms new clients fill in themselves. Shown as a tab of the list of clients. */
export function Intakes() {
  const rows = api.clients.intakes.use({})
  const [params, setParams] = useSearchParams()
  const [adding, setAdding] = useState(false)
  const [link, setLink] = useState<Link | null>(null)
  const open = rows.data?.find((r) => r.id === Number(params.get('bogen')))
  const show = (id: number | null) => setParams((old) => (id ? old.set('bogen', String(id)) : old.delete('bogen'), old), { replace: true })
  const add = <Button look="primary" icon={Send} onClick={() => setAdding(true)}>Aufnahmebogen verschicken</Button>
  return (
    <>
      <Card flush title={rows.data?.length ? 'Aufnahmebögen' : undefined} actions={rows.data?.length ? add : undefined}>
        <Table rows={rows.data} rowKey={(r) => r.id} onRow={(r) => show(r.id)} current={open?.id}
          empty={<Empty icon={Inbox} title="Noch kein Aufnahmebogen" action={add}>Neue Mandanten tragen ihre Daten selbst ein und laden Unterlagen hoch, ohne eigenen Zugang. Sie prüfen und übernehmen Feld für Feld.</Empty>}
          columns={[
            { key: 'name', label: 'Wer füllt aus' }, { key: 'clientName', label: 'Mandant', wide: true, render: (r) => r.clientName ?? <span className="text-muted">neu</span> },
            { key: 'createdAt', label: 'Verschickt', type: 'date', width: 120, wide: true, value: (r) => r.createdAt.slice(0, 10) }, { key: 'submittedAt', label: 'Ausgefüllt', type: 'date', width: 120, wide: true, value: (r) => r.submittedAt?.slice(0, 10) ?? null }, { key: 'status', label: 'Stand', width: 130, render: state },
          ]} />
      </Card>
      {adding && <Invite onClose={() => setAdding(false)} onDone={(l) => (setAdding(false), setLink(l))} />}
      {link && <LinkDialog link={link} onClose={() => setLink(null)} />}
      {open && <IntakeSheet row={open} onClose={() => show(null)} onLink={(l) => (show(null), setLink(l))} />}
    </>
  )
}

function Invite({ onClose, onDone }: { onClose: () => void; onDone: (link: Link) => void }) {
  const clients = api.clients.list.use()
  const [form, setForm] = useState({ name: '', email: '', note: '', clientId: '' })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const save = api.clients.inviteIntake.useMutation({ onSuccess: onDone, onError: (e) => (setError(e), true) })
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  return (
    <Dialog open size="sm" title="Aufnahmebogen verschicken" hint="Die Person bekommt einen Link, der 30 Tage gilt." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="intake" busy={save.isPending}>Link erzeugen</Button></>}>
      <Form id="intake" className="grid gap-4" onSubmit={() => save.mutate({ name: form.name, email: form.email.trim() || null, note: form.note.trim() || null, clientId: form.clientId ? Number(form.clientId) : null })}>
        {error && !error.field && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Name" error={error?.field === 'name' && error.message}><TextInput autoFocus value={form.name} onChange={(name) => set({ name })} /></Field>
        <Field label="E-Mail (freiwillig)" error={error?.field === 'email' && error.message}><TextInput type="email" value={form.email} onChange={(email) => set({ email })} /></Field>
        <Field label="Schon Mandant? (freiwillig)" hint="Dann stehen die bekannten Daten schon im Bogen."><Combobox value={form.clientId} onChange={(clientId) => set({ clientId: clientId ?? '' })} options={(clients.data ?? []).map((c) => ({ value: String(c.id), label: `${c.number} ${c.name}` }))} /></Field>
        <Field label="Nachricht (freiwillig)"><TextArea rows={3} value={form.note} onChange={(note) => set({ note })} /></Field>
      </Form>
    </Dialog>
  )
}

function LinkDialog({ link, onClose }: { link: Link; onClose: () => void }) {
  const send = api.clients.mailIntake.useMutation({ success: (r) => `An ${r.to} geschickt`, onSuccess: onClose })
  return (
    <Dialog open size="sm" title="Link zum Aufnahmebogen" onClose={onClose} footer={<Button onClick={onClose}>Fertig</Button>}>
      <LinkBox link={`${location.origin}/aufnahme#${link.token}`} hint="Gilt 30 Tage und für eine Abgabe. Er wird nicht noch einmal gezeigt." mailing={send.isPending} onMail={link.mail ? () => send.mutate({ id: link.id, token: link.token }) : undefined} />
    </Dialog>
  )
}

function IntakeSheet({ row, onClose, onLink }: { row: Row; onClose: () => void; onLink: (link: Link) => void }) {
  const renew = api.clients.renewIntake.useMutation({ onSuccess: onLink })
  const revoke = api.clients.revokeIntake.useMutation({ success: 'Zurückgezogen', onSuccess: onClose })
  const { data } = api.clients.intake.use(revoke.isPending || revoke.isSuccess ? false : { id: row.id })
  const [off, setOff] = useState<Set<string>>(new Set())
  const take = api.clients.takeIntake.useMutation({ success: 'Übernommen', onSuccess: onClose })
  const flip = (key: string) => setOff((old) => new Set(old.has(key) ? [...old].filter((k) => k !== key) : [...old, key]))
  const stop = async () => (await confirm({ title: row.status === 'submitted' ? 'Aufnahmebogen verwerfen?' : 'Link zurückziehen?', text: row.status === 'submitted' ? 'Alle Angaben und Unterlagen werden gelöscht.' : 'Der Link gilt dann nicht mehr.', action: row.status === 'submitted' ? 'Verwerfen' : 'Zurückziehen', danger: true })) && revoke.mutate({ id: row.id })
  const f = data?.form
  const fields = data?.fields.filter((x) => x.differs) ?? []
  const ready = row.status === 'submitted'
  const file = (path: string) => `/api/clients/intakes/${row.id}/${path}`
  return (
    <Sheet open title={row.name} onClose={onClose} footer={<>
      {(row.status === 'open' || ready) && <Button look="danger" icon={X} onClick={() => void stop()}>{ready ? 'Verwerfen' : 'Zurückziehen'}</Button>}
      {(row.status === 'open' || row.status === 'revoked') && <Button icon={Link2} busy={renew.isPending} onClick={() => renew.mutate({ id: row.id })}>Neuer Link</Button>}
      {ready && !row.clientId && <Button look="primary" icon={UserPlus} href={`/mandanten/neu?bogen=${row.id}`}>Mandant anlegen</Button>}
      {ready && row.clientId && <Button look="primary" busy={take.isPending} onClick={() => take.mutate({ id: row.id, clientId: row.clientId!, fields: fields.filter((x) => !off.has(x.key)).map((x) => x.key), files: data!.files.filter((x) => !off.has(`file:${x.id}`)).map((x) => x.id), people: !off.has('people') })}>Auswahl übernehmen</Button>}
    </>}>
      {!data ? <Spinner /> : !f ? <p className="text-muted">{row.status === 'open' ? `Noch nicht ausgefüllt. Der Link gilt bis ${formatDate(row.expiresAt.slice(0, 10))}.` : 'Die Angaben sind gelöscht. Was übernommen wurde, steht beim Mandanten.'}</p> : (
        <div className="grid gap-5">
          <div className="flex flex-wrap gap-2"><Button size="sm" icon={FileText} href={file('form.pdf')}>Bogen als PDF</Button><Button size="sm" icon={FileText} href={file('registration.pdf')}>Vorlage steuerliche Erfassung</Button></div>
          {row.clientId ? (
            <section>
              <h3 className="mb-1 font-semibold">Stammdaten</h3>
              {fields.length === 0 ? <p className="text-muted">Alles stimmt mit Ihren Daten überein.</p> : fields.map((x) => (
                <div key={x.key} className="border-t border-line py-2 first-of-type:border-0">
                  <Checkbox disabled={!ready} checked={!off.has(x.key)} onChange={() => flip(x.key)} label={<span><span className="text-muted">{x.label}: </span>{shown(x.key, x.given)}{x.now && <span className="block text-sm text-muted">bisher {shown(x.key, x.now)}</span>}</span>} />
                </div>
              ))}
            </section>
          ) : <Facts items={data.fields.filter((x) => x.given).map((x) => [x.label, shown(x.key, x.given)])} />}
          <section>
            <h3 className="mb-1 font-semibold">Personen</h3>
            <Facts items={f.people.map((p) => [p.name, [p.share !== null && `${p.share.toLocaleString('de-DE')} %`, p.birthDate && `geboren ${formatDate(p.birthDate)}`, p.idNumber && 'Ausweis angegeben', p.pep && 'politisch exponiert'].filter(Boolean).join(', ') || 'nur der Name'])} />
            {row.clientId && ready && <div className="mt-2"><Checkbox checked={!off.has('people')} onChange={() => flip('people')} label="Als Kontakte übernehmen" /></div>}
          </section>
          {data.files.length > 0 && <section><h3 className="mb-1 font-semibold">Unterlagen</h3>{data.files.map((x) => (
            <div key={x.id} className="flex items-center gap-2 py-1">
              {row.clientId && ready ? <span className="min-w-0 flex-1"><Checkbox checked={!off.has(`file:${x.id}`)} onChange={() => flip(`file:${x.id}`)} label={fileKinds[x.kind]} /></span> : <span className="min-w-0 flex-1 truncate">{fileKinds[x.kind]}</span>}
              <Button size="sm" look="quiet" href={file(`files/${x.id}`)}>Ansehen</Button>
            </div>
          ))}</section>}
          {ready && <p className="text-sm text-muted">Die Geldwäscheprüfung bleibt bei Ihnen. Im Formular dazu sind Person und Ausweis nach der Übernahme schon eingetragen.</p>}
        </div>
      )}
    </Sheet>
  )
}
const shown = (key: IntakeField, value: string | null) => (key === 'legalForm' ? legalForms[value as keyof typeof legalForms] : value)
