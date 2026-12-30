import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { Button, Callout, Card, Field, Fields, Spinner, TextInput } from '../../kit/index.ts'

type Info = Out<'system', 'infoSettings'>

/** Whom people ask about the program, and the look for a new version when somebody presses the button. */
export function ProgramCard({ version }: { version: string }) {
  const { data } = api.system.infoSettings.use()
  return <Card title="Hilfe und neue Versionen">{data ? <Editor key={JSON.stringify(data)} saved={data} version={version} /> : <Spinner />}</Card>
}

function Editor({ saved, version }: { saved: Info; version: string }) {
  const [form, setForm] = useState(saved)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const check = api.system.checkUpdate.useMutation({ onError: (e) => (setError(e), true) })
  const save = api.system.saveInfo.useMutation({ success: 'Gespeichert', onError: (e) => (setError(e), true) })
  const field = (key: keyof Info, label: string, hint: string, placeholder?: string) => (
    <Field label={label} hint={hint} error={error?.field === key && error.message}><TextInput value={form[key]} placeholder={placeholder} onChange={(v) => (setError(null), setForm({ ...form, [key]: v || null }))} /></Field>
  )
  const changed = JSON.stringify(form) !== JSON.stringify(saved)
  return (
    <div className="grid gap-4">
      <p className="text-muted">Kontakt und Adressen stehen bei allen Personen unter „Mein Zugang“, „Über das Programm“. Leere Felder erscheinen dort nicht.</p>
      <Fields>
        {field('contact', 'Kontakt bei Fragen zum Programm', 'E-Mail, Telefon oder Name.')}
        {field('tracker', 'Adresse für Fehlerberichte', 'Wo Fehler und Wünsche gesammelt werden.', 'https://')}
        {field('source', 'Adresse des Quellcodes', 'Pflicht, wenn Sie das Programm geändert haben und andere es nutzen (§ 13 der Lizenz).', 'https://')}
        {field('updates', 'Adresse für neue Versionen', 'Wird nur abgefragt, wenn Sie auf den Knopf drücken.', 'https://')}
      </Fields>
      {error && !['contact', 'tracker', 'source', 'updates'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
      {check.data && (check.data.newer
        ? <Callout tone="warn" title={`Version ${check.data.version} ist da`} actions={check.data.url && <Button size="sm" href={check.data.url}>Ansehen</Button>}>Sie nutzen {version}. Machen Sie vor dem Wechsel eine Sicherung.</Callout>
        : <Callout tone="good">Sie nutzen die neueste Version.</Callout>)}
      <div className="flex flex-wrap gap-2">
        <Button busy={save.isPending} disabled={!changed} onClick={() => save.mutate(form)}>Speichern</Button>
        {saved.updates && <Button icon={RefreshCw} busy={check.isPending} disabled={changed} onClick={() => (setError(null), check.mutate({}))}>Nach neuer Version suchen</Button>}
      </div>
    </div>
  )
}
