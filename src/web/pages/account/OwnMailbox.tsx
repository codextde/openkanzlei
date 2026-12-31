import { useId, useState } from 'react'
import { addDays, formatDate, localDay, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, Field, Fields, Form, NumberInput, Switch, TextArea, TextInput } from '../../kit/index.ts'

type Mailbox = NonNullable<Out<'practice', 'ownMailbox'>>

/** The own mailbox, read for the history of the clients. */
export function OwnMailboxCard() {
  const me = useMe()
  return useCan('kanzlei:write') && me.kind === 'staff' ? <Connected /> : null
}
function Connected() {
  const { data, isPending } = api.practice.ownMailbox.use()
  const [open, setOpen] = useState(false)
  const read = api.practice.readOwnMailbox.useMutation({ success: (r) => (r.found === 0 ? 'Keine neuen E-Mails mit Mandanten' : r.found === 1 ? 'Eine neue E-Mail im Verlauf' : `${r.found} neue E-Mails im Verlauf`) })
  if (isPending) return null
  return (
    <Card title="E-Mails im Verlauf der Mandanten" actions={data && <Badge tone={data.active ? 'good' : 'plain'}>{data.active ? 'an' : 'aus'}</Badge>}>
      <p className="text-muted">{data ? `${data.user}, bisher ${data.found} E-Mails${data.lastRun ? `, zuletzt gelesen am ${formatDate(localDay(data.lastRun))}` : ''}.` : 'Verbinden Sie Ihr Postfach. E-Mails von und an Mandanten und ihre Ansprechpartner stehen dann im Verlauf, alles andere bleibt im Postfach.'}</p>
      {data?.lastError && <div className="mt-3"><Callout tone="warn">{data.lastError}</Callout></div>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={() => setOpen(true)}>{data ? 'Einstellungen' : 'Postfach verbinden'}</Button>
        {data?.active && <Button busy={read.isPending} onClick={() => read.mutate({})}>Jetzt lesen</Button>}
      </div>
      {open && <MailboxDialog saved={data ?? null} onClose={() => setOpen(false)} />}
    </Card>
  )
}

function MailboxDialog({ saved, onClose }: { saved: Mailbox | null; onClose: () => void }) {
  const me = useMe()
  const form = useId()
  const [value, setValue] = useState({ host: saved?.host ?? '', port: (saved?.port ?? 993) as number | null, user: saved?.user ?? me.email, password: '', sentFolder: saved?.sentFolder ?? '', since: (saved?.since ?? addDays(today(), -30)) as string | null, skip: saved?.skip.join('\n') ?? '', active: saved?.active ?? true })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof value>) => (setValue({ ...value, ...change }), setError(null))
  const save = api.practice.saveOwnMailbox.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.practice.removeOwnMailbox.useMutation({ success: 'Postfach getrennt', onSuccess: onClose })
  const wrong = (field: string) => (error?.field === field ? error.message : undefined)
  const submit = () => save.mutate({ host: value.host, port: value.port ?? 993, user: value.user, password: value.password || undefined, sentFolder: value.sentFolder, since: value.since ?? today(), skip: value.skip.split(/[\s,;]+/).filter(Boolean), active: value.active })
  return (
    <Dialog open onClose={onClose} title="Eigenes Postfach" footer={<>{saved && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: 'Postfach trennen?', text: 'Die Zugangsdaten werden gelöscht. E-Mails, die schon im Verlauf stehen, bleiben.', action: 'Trennen', danger: true })) && remove.mutate({})}>Trennen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form={form} busy={save.isPending}>Prüfen und speichern</Button></>}>
      <Form id={form} onSubmit={submit} className="grid gap-4">
        {error && !['host', 'password', 'since'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Switch checked={value.active} onChange={(active) => set({ active })} label="E-Mails in den Verlauf übernehmen" hint="Alle zehn Minuten. Im Postfach ändert sich nichts." />
        <Fields>
          <Field label="Server (IMAP)" error={wrong('host')}><TextInput value={value.host} onChange={(host) => set({ host })} placeholder="imap.anbieter.de" /></Field>
          <Field label="Port" hint="Immer verschlüsselt (TLS)"><NumberInput value={value.port} digits={0} onChange={(port) => set({ port })} /></Field>
          <Field label="Benutzername"><TextInput value={value.user} onChange={(user) => set({ user })} autoComplete="off" /></Field>
          <Field label="Passwort" error={wrong('password')} hint={saved ? 'Leer lassen, um das bisherige zu behalten' : undefined}><TextInput type="password" value={value.password} onChange={(password) => set({ password })} autoComplete="new-password" /></Field>
          <Field label="E-Mails ab" error={wrong('since')}><DateInput value={value.since} onChange={(since) => set({ since })} /></Field>
          <Field label="Ordner für Gesendetes" hint="Leer: wird gesucht"><TextInput value={value.sentFolder} onChange={(sentFolder) => set({ sentFolder })} /></Field>
        </Fields>
        <Field label="Diese Adressen nie übernehmen" hint="Eine je Zeile, zum Beispiel Freunde, die auch Mandanten sind"><TextArea rows={3} value={value.skip} onChange={(skip) => set({ skip })} /></Field>
        <p className="text-sm text-muted">Im Verlauf sieht eine E-Mail jeder in der Kanzlei, der die Notizen zu diesem Mandanten sehen darf. Als privat oder persönlich gekennzeichnete E-Mails bleiben draußen. Einzelne können Sie später im Verlauf ausblenden. Gmail verlangt ein App-Passwort, Microsoft 365 lässt keine Anmeldung mit Passwort zu.</p>
      </Form>
    </Dialog>
  )
}
