import { useState } from 'react'
import { DatabaseBackup, Download, Eye, ShieldCheck } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Details, Dialog, Empty, Field, Fields, Form, NumberInput, Page, Sheet, Spinner, Switch, Table, TextInput, toast } from '../../kit/index.ts'
import { fileSize, when } from '../portal/parts.tsx'
import { copy } from './InviteDialog.tsx'

type Data = Out<'system', 'backups'>
type Backup = Data['list'][number]

export default function BackupPage() {
  const data = api.system.backups.use({}, { refetchInterval: 30_000 })
  const run = api.system.backupNow.useMutation({ success: 'Die Sicherung ist fertig' })
  const [open, setOpen] = useState<number | null>(null)
  if (!data.data) return <Spinner />
  const { settings, list, instructions, environmentKey } = data.data
  const last = list.find((b) => b.complete)
  const tested = list.find((b) => b.test?.ok)
  const old = !last || Date.now() - Date.parse(last.at) > 36 * 3_600_000
  return (
    <Page title="Sicherung" actions={settings && <Button look="primary" icon={DatabaseBackup} busy={run.isPending} onClick={() => run.mutate({})}>Jetzt sichern</Button>}>
      {!settings ? <Callout tone="warn" title="Es gibt noch keine Sicherung">Legen Sie Ordner und Passwort fest. Jede Nacht entsteht dann eine verschlüsselte Datei mit Datenbank und allen Belegen.</Callout>
        : old ? <Callout tone="warn" title={last ? `Letzte Sicherung ${when(last.at, true)}` : 'Noch keine Sicherung gelaufen'}>{settings.enabled ? 'Die nächste läuft heute Nacht, oder Sie starten sie jetzt.' : 'Die tägliche Sicherung ist ausgeschaltet.'}</Callout>
        : <Callout tone="good" title={`Zuletzt gesichert ${when(last.at, true)}`}>{tested ? `Zurückspielen zuletzt geprüft ${when(tested.testedAt, true)}, alles vollständig.` : 'Das Zurückspielen wurde noch nicht geprüft.'}</Callout>}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_400px] items-start">
        <Card title="Sicherungen" flush>
          <Table rows={list} rowKey={(b) => b.id} onRow={(b) => setOpen(b.id)} empty={<Empty icon={DatabaseBackup} title="Noch keine Sicherung" />} columns={[
            { key: 'at', label: 'Zeit', render: (b) => when(b.at, true) },
            { key: 'size', label: 'Größe', type: 'number', width: 100, render: (b) => (b.size ? fileSize(b.size) : '') },
            { key: 'documents', label: 'Belege', type: 'number', width: 90, wide: true },
            { key: 'state', label: 'Stand', width: 190, render: (b) => (b.error ? <Badge tone="bad">fehlgeschlagen</Badge> : !b.complete ? <Badge tone="warn">unvollständig</Badge> : b.test ? (b.test.ok ? <Badge tone="good">Rücksicherung geprüft</Badge> : <Badge tone="bad">nicht lesbar</Badge>) : <Badge>gesichert</Badge>) },
            { key: 'file', label: '', width: 48, render: (b) => b.complete && <Button look="quiet" size="sm" icon={Download} aria-label="Herunterladen" href={`/api/system/backups/${b.id}`} /> },
          ]} />
        </Card>
        <div className="grid gap-4">
          <Settings key={JSON.stringify(settings)} settings={settings} />
          <Card title="Wenn es ernst wird">
            <p className="text-muted">Die Anleitung liegt in jeder Sicherung. Bewahren Sie das Passwort außerhalb dieses Rechners auf, ohne es ist die Datei wertlos.</p>
            {environmentKey && <div className="mt-3"><Callout tone="warn">Der Schlüssel für gespeicherte Zugangsdaten kommt bei Ihnen aus OPENKANZLEI_KEY und ist nicht in der Sicherung. Bitte getrennt aufbewahren.</Callout></div>}
            <div className="mt-3"><Details label="Anleitung zum Zurückspielen"><pre className="text-sm whitespace-pre-wrap rounded-lg bg-sunken border border-line px-3.5 py-3">{instructions}</pre></Details></div>
          </Card>
        </div>
      </div>
      {open !== null && <BackupSheet backup={list.find((b) => b.id === open)!} onClose={() => setOpen(null)} />}
    </Page>
  )
}

function BackupSheet({ backup: b, onClose }: { backup: Backup; onClose: () => void }) {
  const test = api.system.testBackup.useMutation({ onSuccess: (r) => toast(r.ok ? 'Alles vollständig und lesbar' : 'Diese Sicherung hat Fehler', r.ok ? 'plain' : 'bad') })
  return (
    <Sheet open title={`Sicherung ${when(b.at, true)}`} hint={b.file} onClose={onClose}>
      <div className="grid gap-4">
        {b.error && <Callout tone="bad" title="Fehlgeschlagen">{b.error}</Callout>}
        {b.complete && (
          <>
            <div className="flex flex-wrap gap-2"><Button look="primary" icon={ShieldCheck} busy={test.isPending} onClick={() => test.mutate({ id: b.id })}>Zurückspielen testen</Button><Button icon={Download} href={`/api/system/backups/${b.id}`}>Herunterladen</Button></div>
            <p className="text-muted">Beim Test wird die Datei in einen leeren Ordner entpackt und geprüft: Prüfsummen, jede Tabelle, jeder Beleg, die Kette der festgeschriebenen Buchungen. Danach wird der Ordner gelöscht, an Ihren Daten ändert sich nichts.</p>
          </>
        )}
        {b.test && (b.test.ok ? <Callout tone="good" title={`Geprüft am ${when(b.testedAt, true)}`}>{b.test.tables} Tabellen, {b.test.rows.toLocaleString('de-DE')} Zeilen und {b.test.documents.toLocaleString('de-DE')} Belege, alles stimmt.</Callout> : <Callout tone="bad" title={`Geprüft am ${when(b.testedAt, true)}`}><ul className="list-disc pl-4">{b.test.problems.slice(0, 20).map((p) => <li key={p}>{p}</li>)}</ul></Callout>)}
      </div>
    </Sheet>
  )
}

function Settings({ settings }: { settings: Data['settings'] }) {
  const [form, setForm] = useState({ enabled: true, dir: '', hour: 2 as number | null, daily: 14 as number | null, monthly: 12 as number | null, ...settings, password: '' })
  const [error, setError] = useState<{ field?: string; text: string }>()
  const [sameDisk, setSameDisk] = useState(false)
  const [showing, setShowing] = useState(false)
  const save = api.system.saveBackup.useMutation({ success: 'Gespeichert', onSuccess: (r) => setSameDisk(r.sameDisk), onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  return (
    <Card title="Einstellungen">
      <Form className="grid gap-3.5" onSubmit={() => (setError(undefined), save.mutate({ enabled: form.enabled, dir: form.dir, hour: form.hour ?? 2, daily: form.daily ?? 14, monthly: form.monthly ?? 12, password: form.password || undefined }))}>
        <Switch checked={form.enabled} onChange={(enabled) => set({ enabled })} label="Jede Nacht sichern" hint="Einmal in der Woche wird das Zurückspielen automatisch getestet." />
        <Field label="Ordner auf dem Server" hint="Am besten eine andere Festplatte oder ein Netzlaufwerk." error={error?.field === 'dir' && error.text}><TextInput value={form.dir} onChange={(dir) => set({ dir })} placeholder="/sicherung/openkanzlei" /></Field>
        <Field label="Passwort der Sicherung" hint={settings ? 'Leer lassen, wenn es bleibt.' : 'Mindestens 12 Zeichen.'} error={error?.field === 'password' && error.text}><TextInput type="password" autoComplete="new-password" value={form.password} onChange={(password) => set({ password })} /></Field>
        <Fields columns={3}>
          <Field label="Ab Uhr"><NumberInput digits={0} value={form.hour} onChange={(hour) => set({ hour })} /></Field>
          <Field label="Tage behalten"><NumberInput digits={0} value={form.daily} onChange={(daily) => set({ daily })} /></Field>
          <Field label="Monate behalten"><NumberInput digits={0} value={form.monthly} onChange={(monthly) => set({ monthly })} /></Field>
        </Fields>
        {error && !['dir', 'password'].includes(error.field ?? '') && <Callout tone="bad">{error.text}</Callout>}
        {sameDisk && <Callout tone="warn">Dieser Ordner liegt auf derselben Festplatte wie die Daten. Geht sie kaputt, ist beides weg.</Callout>}
        <div className="flex flex-wrap gap-2"><Button type="submit" look={settings ? 'plain' : 'primary'} busy={save.isPending}>Speichern</Button>{settings && <Button look="quiet" icon={Eye} onClick={() => setShowing(true)}>Passwort anzeigen</Button>}</div>
      </Form>
      {showing && <ShowPassword onClose={() => setShowing(false)} />}
    </Card>
  )
}

function ShowPassword({ onClose }: { onClose: () => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string>()
  const [shown, setShown] = useState<string>()
  const show = api.system.showBackupPassword.useMutation({ onSuccess: (r) => setShown(r.password), onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" title="Passwort der Sicherung" onClose={onClose} footer={<Button onClick={onClose}>Schließen</Button>}>
      {shown ? <div className="grid gap-3"><TextInput readOnly value={shown} onChange={() => {}} onFocus={(e) => e.target.select()} /><div><Button onClick={() => copy(shown, 'Kopiert')}>Kopieren</Button></div></div> : (
        <Form className="grid gap-3" onSubmit={() => show.mutate({ password })}>
          <Field label="Ihr eigenes Passwort" error={error}><TextInput autoFocus type="password" autoComplete="current-password" value={password} onChange={setPassword} /></Field>
          <div><Button look="primary" type="submit" busy={show.isPending}>Anzeigen</Button></div>
        </Form>
      )}
    </Dialog>
  )
}
