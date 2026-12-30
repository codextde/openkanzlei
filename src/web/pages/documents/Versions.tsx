import { useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { ApiError, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Checkbox, Dialog, Field, Form, TextInput, toast } from '../../kit/index.ts'
import { type Detail } from './parts.tsx'

/** Asks what is new, then stores the file as the next version. Whoever has checked the document out can keep it. */
export function NewVersion({ doc, look }: { doc: Detail; look?: 'primary' }) {
  const client = useClient()
  const input = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<File | null>(null)
  const [note, setNote] = useState('')
  const [keep, setKeep] = useState(false)
  const [busy, setBusy] = useState(false)
  const send = async () => {
    setBusy(true)
    const done = await upload(`/documents/${client.id}/${doc.id}/version`, [file!], { note, keep: keep ? '1' : '0' }).then(() => (toast('Neue Fassung abgelegt'), true), (e) => (toast(e instanceof ApiError ? e.message : 'Das hat nicht geklappt.', 'bad'), false))
    setBusy(false)
    if (done) (setFile(null), setNote(''))
  }
  return (
    <>
      <Button className="self-start" size="sm" look={look} icon={Upload} onClick={() => input.current?.click()}>Neue Fassung hochladen</Button>
      <input ref={input} type="file" hidden onChange={(e) => (setFile(e.target.files?.[0] ?? null), (e.target.value = ''))} />
      {file && (
        <Dialog open size="sm" onClose={() => setFile(null)} title={`${doc.version + 1}. Fassung`} hint={file.name} footer={<><Button onClick={() => setFile(null)}>Abbrechen</Button><Button look="primary" type="submit" form="new-version" busy={busy}>Ablegen</Button></>}>
          <Form id="new-version" className="flex flex-col gap-3" onSubmit={() => void send()}>
            <Field label="Was ist neu?"><TextInput value={note} onChange={setNote} maxLength={200} placeholder="zum Beispiel: § 4 geändert" /></Field>
            {doc.lock?.mine && <Checkbox checked={keep} onChange={setKeep} label="Weiter daran arbeiten (bleibt ausgecheckt)" />}
          </Form>
        </Dialog>
      )}
    </>
  )
}

export function Versions({ doc, mayWrite }: { doc: Detail; mayWrite: boolean }) {
  const client = useClient()
  const open = mayWrite && !doc.deletedAt && !['booked', 'approval', 'approved'].includes(doc.status) && (!doc.lock || doc.lock.mine)
  if (!open && doc.versions.length === 0) return null
  return (
    <section className="border-t border-line pt-4 flex flex-col gap-2">
      {doc.versions.length > 0 && <h3 className="font-semibold">Frühere Fassungen</h3>}
      {doc.versions.map((v) => (
        <a key={v.version} className="block hover:text-accent" href={`/api/documents/${client.id}/${doc.id}/version/${v.version}`} target="_blank" rel="noreferrer">
          <span className="flex justify-between gap-3"><span className="truncate min-w-0">{v.version}. {v.name}</span><span className="text-sm text-muted whitespace-nowrap">bis {formatDate(v.createdAt.slice(0, 10))}</span></span>
          {(v.note || v.finalAt) && <span className="block text-sm text-muted">{[v.note && `Danach: ${v.note}`, v.finalAt && `Festgeschrieben am ${formatDate(v.finalAt.slice(0, 10))}${v.finalBy ? ` von ${v.finalBy}` : ''}`].filter(Boolean).join('. ')}</span>}
        </a>
      ))}
      {open && <NewVersion doc={doc} />}
    </section>
  )
}
