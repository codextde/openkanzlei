import { useState } from 'react'
import { CalendarClock, GitCompare, Pencil, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { spanText } from '~/core/legal/library/versions.ts'
import { api, type ApiError, upload } from '../../api.ts'
import { Button, Callout, Card, confirm, DateInput, Dialog, DropZone, Empty, Field, Fields, Form, Select, Table, TextInput } from '../../kit/index.ts'
import type { LawData } from './Law.tsx'

type Version = LawData['versions'][number]
export const spanLabel = (v: Version): string => spanText({ ...v, known: v.known === 1 })
const sources = { site: 'gesetze-im-internet.de', link: 'Link', file: 'Datei' }
/** A day inside the version, to open it; nothing for the newest. */
const dayIn = (v: Version, newest: boolean) => (newest ? null : (v.validTo ?? v.validFrom))

/** Which version is on the page, and the way to the others. `changed` are those in which this place reads differently. */
export function VersionBar({ law, day, changed, onDay, onCompare }: { law: LawData; day: string | null; changed?: number[]; onDay: (day: string | null) => void; onCompare: (version: number) => void }) {
  const { version, versions } = law
  if (!version) return null
  const first = versions.at(-1)!
  const since = changed?.length ? changed : null
  return (
    <>
      {day && !version.sure && <Callout tone="warn" title={`Für den ${formatDate(day)} hat Ihre Kanzlei keine Fassung`}>Gezeigt wird die nächste vorhandene: {spanLabel(version)}. {law.kind !== 'letter' && 'Eine ältere Fassung fügen Sie unter „Fassungen“ hinzu.'}</Callout>}
      <div className="flex flex-wrap items-end gap-3 no-print">
        <Field label="Fassung" className="w-full sm:w-72"><Select value={version.id} onChange={(id) => onDay(dayIn(versions.find((v) => v.id === id)!, id === versions[0]!.id))} options={versions.map((v) => ({ value: v.id, label: `${spanLabel(v)}${since?.includes(v.id) ? ', hier geändert' : ''}` }))} /></Field>
        <Field label="Stand am" className="w-36"><DateInput value={day} onChange={onDay} /></Field>
        {versions.length > 1 && <Button icon={GitCompare} onClick={() => onCompare(since && !since.includes(version.id) ? since.at(-1)! : version.id === first.id ? versions.at(-2)!.id : version.id)}>Was hat sich geändert?</Button>}
      </div>
    </>
  )
}

const files = '.pdf,.docx,.html,.htm,.txt,.xml,.zip'
/** All versions with their days: correct them, compare them, add an older one. */
export function VersionsDialog({ law, onClose }: { law: LawData; onClose: () => void }) {
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Version | null>(null)
  const remove = api.legal.removeLawVersion.useMutation({ success: 'Fassung entfernt' })
  if (adding) return <VersionForm law={law} onClose={() => setAdding(false)} />
  if (editing) return <VersionForm law={law} version={editing} onClose={() => setEditing(null)} />
  const first = law.versions.at(-1)
  return (
    <Dialog open size="lg" onClose={onClose} title={`Fassungen: ${law.abbr}`} footer={<><Button onClick={onClose}>Schließen</Button>{law.mayChange && <Button look="primary" icon={CalendarClock} onClick={() => setAdding(true)}>Fassung hinzufügen</Button>}</>}>
      <div className="grid gap-4">
        <p>{!first ? 'Es gibt noch keinen Text.' : first.validFrom ? `Fassungen gibt es ab dem ${formatDate(first.validFrom)}. Was davor galt, steht hier erst, wenn Sie es als Datei hinzufügen.` : `Die älteste Fassung galt ${spanLabel(first)}. Seit wann, ist nicht eingetragen.`} {law.kind === 'federal' && 'Ändert sich das Gesetz, bleibt der alte Text mit seinen Tagen erhalten.'}</p>
        <Card flush>
          <Table<Version>
            rows={law.versions} rowKey={(v) => v.id} empty={<Empty title="Noch keine Fassung" />}
            columns={[
              { key: 'validFrom', label: 'Gilt', sortable: false, render: (v) => <span className="block py-1"><span className="block">{spanLabel(v)}</span>{v.state && <span className="block text-sm text-muted">{v.state}</span>}</span> },
              { key: 'source', label: 'Herkunft', sortable: false, wide: true, render: (v) => <span className="block py-1 text-sm text-muted">{v.fileName ?? sources[v.source]}<span className="block">geladen am {formatDate(v.loadedAt.slice(0, 10))}</span></span> },
              ...(law.mayChange ? [{ key: 'actions', label: '', sortable: false, width: 90, render: (v: Version) => (
                <span className="flex justify-end gap-1">
                  <Button size="sm" look="quiet" icon={Pencil} aria-label={`${spanLabel(v)}: Tage ändern`} onClick={() => setEditing(v)} />
                  {law.versions.length > 1 && <Button size="sm" look="quiet" icon={Trash2} aria-label={`${spanLabel(v)}: entfernen`} onClick={async () => (await confirm({ title: 'Fassung entfernen?', text: `${law.abbr}, ${spanLabel(v)}. Der Text verschwindet aus der Suche.`, action: 'Entfernen' })) && remove.mutate({ id: v.id })} />}
                </span>
              ) }] : []),
            ]}
          />
        </Card>
      </div>
    </Dialog>
  )
}

function VersionForm({ law, version, onClose }: { law: LawData; version?: Version; onClose: () => void }) {
  const [form, setForm] = useState({ validFrom: version?.validFrom ?? null, validTo: version?.validTo ?? null, state: version?.state ?? '' })
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [busy, setBusy] = useState(false)
  const save = api.legal.saveLawVersion.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), Boolean(e.field)) })
  const send = async () => {
    if (version) return save.mutate({ id: version.id, ...form })
    setBusy(true)
    await upload(`/legal/laws/${law.id}/version`, [file!], { validFrom: form.validFrom ?? '', validTo: form.validTo ?? '', state: form.state }).then(onClose, (e: ApiError) => setError(e))
    setBusy(false)
  }
  const wrong = (field: string) => (error?.field === field ? error.message : undefined)
  return (
    <Dialog open onClose={onClose} title={version ? 'Tage ändern' : `Fassung hinzufügen: ${law.abbr}`} footer={<><Button onClick={onClose}>Zurück</Button><Button look="primary" type="submit" form="version" busy={busy || save.isPending} disabled={!version && !file}>Speichern</Button></>}>
      <Form id="version" onSubmit={() => void send()} className="grid gap-4">
        {error && !['validFrom', 'validTo'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        {!version && (
          <>
            <p>{law.kind === 'federal' ? 'Nehmen Sie die XML-Datei von gesetze-im-internet.de, wenn Sie eine ältere gespeichert haben, sonst den Text als PDF, Word, HTML oder Textdatei.' : 'PDF, Word, HTML oder Textdatei.'}</p>
            <DropZone accept={files} multiple={false} busy={busy} compact={Boolean(file)} onFiles={([f]) => setFile(f ?? null)}>{file?.name ?? 'Datei hierher ziehen oder auswählen'}</DropZone>
          </>
        )}
        <Fields>
          <Field label="Gilt ab" error={wrong('validFrom')} hint="Leer, wenn Sie es nicht wissen"><DateInput value={form.validFrom} onChange={(validFrom) => setForm({ ...form, validFrom })} /></Field>
          <Field label="Gilt bis" error={wrong('validTo')} hint="Leer: bis zur nächsten Fassung"><DateInput value={form.validTo} onChange={(validTo) => setForm({ ...form, validTo })} /></Field>
        </Fields>
        <Field label="Bezeichnung" hint="Zum Beispiel das Gesetz, das sie gebracht hat"><TextInput value={form.state} onChange={(state) => setForm({ ...form, state })} /></Field>
      </Form>
    </Dialog>
  )
}
