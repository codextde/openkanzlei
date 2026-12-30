import { useEffect, useId, useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, confirm, Dialog, Field, Fields, Form, NumberInput, Spinner, Switch, TextInput } from '../../kit/index.ts'

const start = { host: '', port: 993 as number | null, user: '', password: '', folder: 'INBOX', active: true }

/** One mailbox per client, e.g. belege@firma.de. New mail with attachments is brought in every ten minutes. */
export function MailboxDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const form = useId()
  const { data, isPending } = api.documents.mailbox.use({ clientId: client.id })
  const [value, setValue] = useState(start)
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  useEffect(() => {
    if (data) setValue({ host: data.host, port: data.port, user: data.user, password: '', folder: data.folder, active: Boolean(data.active) })
  }, [data])
  const save = api.documents.saveMailbox.useMutation({ success: 'Postfach verbunden', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const fetch = api.documents.fetchMailbox.useMutation({ success: (r) => (r.files === 0 ? 'Keine neuen Belege' : r.files === 1 ? 'Ein neuer Beleg' : `${r.files} neue Belege`) })
  const remove = api.documents.removeMailbox.useMutation({ success: 'Postfach getrennt', onSuccess: onClose })
  const set = (change: Partial<typeof start>) => (setValue({ ...value, ...change }), setError(null))
  const wrong = (field: string) => (error?.field === field ? error.text : undefined)
  return (
    <Dialog open onClose={onClose} title="E-Mail-Postfach" hint="Rechnungen, die an diese Adresse gehen, landen alle zehn Minuten im Eingang."
      footer={
        <>
          {data && <Button look="danger" onClick={async () => (await confirm({ title: 'Postfach trennen?', text: 'Schon abgeholte Belege bleiben.', action: 'Trennen', danger: true })) && remove.mutate({ clientId: client.id })}>Trennen</Button>}
          {data && <Button busy={fetch.isPending} onClick={() => fetch.mutate({ clientId: client.id })}>Jetzt abrufen</Button>}
          <Button look="primary" type="submit" form={form} busy={save.isPending}>Prüfen und speichern</Button>
        </>
      }>
      {isPending ? <Spinner /> : (
        <Form id={form} onSubmit={() => save.mutate({ clientId: client.id, ...value, port: value.port ?? 993, password: value.password || undefined })} className="flex flex-col gap-4">
          {error && !['host', 'password', 'folder'].includes(error.field ?? '') && <Callout tone="bad">{error.text}</Callout>}
          <Fields>
            <Field label="Server (IMAP)" error={wrong('host')}><TextInput value={value.host} onChange={(host) => set({ host })} placeholder="imap.anbieter.de" /></Field>
            <Field label="Port" hint="Immer verschlüsselt (TLS)"><NumberInput value={value.port} digits={0} onChange={(port) => set({ port })} /></Field>
            <Field label="Benutzername"><TextInput value={value.user} onChange={(user) => set({ user })} autoComplete="off" /></Field>
            <Field label="Passwort" error={wrong('password')} hint={data ? 'Leer lassen, um das bisherige zu behalten' : undefined}><TextInput type="password" value={value.password} onChange={(password) => set({ password })} autoComplete="new-password" /></Field>
            <Field label="Ordner" error={wrong('folder')}><TextInput value={value.folder} onChange={(folder) => set({ folder })} /></Field>
          </Fields>
          <Switch checked={value.active} onChange={(active) => set({ active })} label="Regelmäßig abrufen" />
          <p className="text-sm text-muted">Gmail verlangt ein App-Passwort. Microsoft 365 nimmt keine Passwörter mehr an; richten Sie dort eine Weiterleitung an ein anderes Postfach ein. Gespeicherte E-Mails (.eml) lassen sich auch einfach hochladen.</p>
          {data?.lastRun && <p className="text-sm text-muted">Zuletzt abgerufen am {formatDate(data.lastRun.slice(0, 10))}, bisher {data.imported} Belege.</p>}
        </Form>
      )}
    </Dialog>
  )
}
