import { Paperclip } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api, documentUrl, type Out, upload } from '../../api.ts'
import { Button, Card, DateInput, Dialog, Field, Form, TextInput, toast } from '../../kit/index.ts'
import { useYear } from './parts.tsx'

type Signed = NonNullable<Out<'closing', 'report'>['declaration']>

/** The declaration that came back signed. The report names it only from here. */
export function Declaration({ signed }: { signed: Signed | null }) {
  const { key, may, client } = useYear()
  const [editing, setEditing] = useState(false)
  const save = api.closing.saveDeclaration.useMutation({ success: 'Unterschrift zurückgenommen' })
  return (
    <Card title="Unterschrift" actions={may && <div className="flex gap-2">{signed && <Button size="sm" look="quiet" busy={save.isPending} onClick={() => save.mutate({ ...key, declaration: null })}>Zurücknehmen</Button>}<Button size="sm" onClick={() => setEditing(true)}>{signed ? 'Ändern' : 'Unterschrift eintragen'}</Button></div>}>
      {signed
        ? <p>{signed.signedBy} hat am {formatDate(signed.signedOn)} unterschrieben. {signed.documentId && <a className="text-accent" href={documentUrl(client.id, signed.documentId)} target="_blank" rel="noreferrer">Erklärung öffnen</a>}</p>
        : <p className="text-muted">Noch keine unterschriebene Erklärung. Solange sie fehlt, erwähnt der Erstellungsbericht sie nicht.</p>}
      {editing && <SignedDialog signed={signed} onClose={() => setEditing(false)} />}
    </Card>
  )
}

function SignedDialog({ signed, onClose }: { signed: Signed | null; onClose: () => void }) {
  const { key, year } = useYear()
  const [form, setForm] = useState<{ signedOn: string | null; signedBy: string; documentId: number | null }>(signed ?? { signedOn: null, signedBy: '', documentId: null })
  const [file, setFile] = useState(signed?.documentId ? 'Datei liegt bei' : '')
  const save = api.closing.saveDeclaration.useMutation({ success: 'Unterschrift festgehalten', onSuccess: onClose })
  const attach = (files: FileList | null) => files?.length && void upload<{ id: number; name: string }>(`closing/${key.clientId}/${key.fiscalYearId}/file`, [files[0]!]).then((r) => (setForm((f) => ({ ...f, documentId: r.id })), setFile(r.name)), (e: Error) => toast(e.message, 'bad'))
  return (
    <Dialog open onClose={onClose} size="sm" title="Unterschriebene Erklärung" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="signed" disabled={!form.signedOn} busy={save.isPending}>Speichern</Button></>}>
      <Form id="signed" onSubmit={() => form.signedOn && save.mutate({ ...key, declaration: { signedOn: form.signedOn, signedBy: form.signedBy, documentId: form.documentId } })} className="grid gap-3">
        <Field label="Unterschrieben am"><DateInput reference={year.end} value={form.signedOn} onChange={(signedOn) => setForm({ ...form, signedOn })} /></Field>
        <Field label="Unterschrieben von"><TextInput value={form.signedBy} maxLength={120} onChange={(signedBy) => setForm({ ...form, signedBy })} placeholder="Jonas Brandt" /></Field>
        <div className="flex items-center gap-2 min-w-0">
          <label className="inline-flex items-center gap-1.5 h-[34px] px-3.5 rounded-md border border-line-strong bg-surface hover:bg-hover font-medium cursor-pointer focus-within:outline-2 focus-within:outline-accent"><Paperclip size={16} />{file ? 'Andere Datei' : 'Datei anhängen'}<input type="file" className="sr-only" onChange={(e) => attach(e.target.files)} /></label>
          <span className="truncate text-muted">{file}</span>
        </div>
      </Form>
    </Dialog>
  )
}
