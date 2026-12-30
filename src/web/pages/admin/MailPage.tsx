import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Callout, Card, confirm, Field, Fields, Form, NumberInput, Page, Spinner, TextInput } from '../../kit/index.ts'

export default function MailPage() {
  const settings = api.system.firmSettings.use()
  if (!settings.data) return <Spinner />
  return <Editor key={JSON.stringify(settings.data.mail)} mail={settings.data.mail} firm={settings.data.firm} />
}

function Editor({ mail, firm }: { mail: Out<'system', 'firmSettings'>['mail']; firm: Out<'system', 'firmSettings'>['firm'] }) {
  const me = useMe()
  const [form, setForm] = useState({ host: '', port: 465 as number | null, user: '', from: firm.email ? `${firm.name} <${firm.email}>` : '', ...mail, password: '' })
  const [to, setTo] = useState(me.email)
  const [error, setError] = useState<{ field?: string; text: string }>()
  const [result, setResult] = useState<{ good: boolean; text: string }>()
  const save = api.system.saveMail.useMutation({ success: 'Gespeichert', onSuccess: () => setResult(undefined), onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const test = api.system.testMail.useMutation({ onSuccess: (r) => setResult({ good: true, text: `Der Mailserver hat die Nachricht an ${r.to} angenommen. Bitte sehen Sie nach, ob sie ankommt.` }), onError: (e) => (setResult({ good: false, text: e.message }), true) })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  return (
    <Page title="E-Mail" narrow hint="Über Ihr eigenes Postfach gehen Mahnungen, Rechnungen, Einladungen und Mitteilungen raus.">
      {!mail && <Callout title="Noch kein Postausgang">Solange hier nichts steht, verschickt OpenKanzlei keine E-Mails. Alles andere funktioniert, Einladungen geben Sie als Link weiter.</Callout>}
      <Card title="Postausgang (SMTP)">
        <Form className="grid gap-4" onSubmit={() => (setError(undefined), save.mutate({ mail: { host: form.host, port: form.port ?? 465, user: form.user, from: form.from, password: form.password || undefined } }))}>
          <Fields>
            <Field label="Server" hint="Steht in den Hilfeseiten Ihres Anbieters."><TextInput value={form.host} onChange={(host) => set({ host })} placeholder="smtp.anbieter.de" /></Field>
            <Field label="Port" hint="465 mit TLS, sonst 587 mit STARTTLS."><NumberInput digits={0} value={form.port} onChange={(port) => set({ port })} /></Field>
            <Field label="Benutzername"><TextInput autoComplete="off" value={form.user} onChange={(user) => set({ user })} /></Field>
            <Field label="Passwort" hint={mail ? 'Leer lassen, wenn es bleibt.' : 'Wird verschlüsselt gespeichert.'} error={error?.field === 'password' && error.text}><TextInput type="password" autoComplete="new-password" value={form.password} onChange={(password) => set({ password })} /></Field>
          </Fields>
          <Field label="Absender" hint="Die Adresse gehört zu diesem Postfach, sonst landet die Post im Spam."><TextInput value={form.from} onChange={(from) => set({ from })} placeholder="Kanzlei Muster <post@kanzlei.de>" /></Field>
          {error && error.field !== 'password' && <Callout tone="bad">{error.text}</Callout>}
          <div className="flex gap-2">
            <Button look="primary" type="submit" busy={save.isPending}>Speichern</Button>
            {mail && <Button onClick={async () => (await confirm({ title: 'Postausgang entfernen?', text: 'Danach gehen keine E-Mails mehr raus.', action: 'Entfernen', danger: true })) && save.mutate({ mail: null })}>Entfernen</Button>}
          </div>
        </Form>
      </Card>
      {mail && (
        <Card title="Testen">
          <Form className="flex flex-wrap items-end gap-2" onSubmit={() => (setResult(undefined), test.mutate({ to }))}>
            <Field className="flex-1 basis-64" label="Testnachricht an"><TextInput type="email" value={to} onChange={setTo} /></Field>
            <Button type="submit" busy={test.isPending}>Abschicken</Button>
          </Form>
          {result && <div className="mt-3"><Callout tone={result.good ? 'good' : 'bad'}>{result.text}</Callout></div>}
        </Card>
      )}
    </Page>
  )
}
