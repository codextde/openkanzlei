import { useRef, useState } from 'react'
import { Check, Download, FilePlus2, Mail, Paperclip, Send, Trash2, Unlink } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { letterDrafts } from '~/core/legal/letters.ts'
import { gapIn } from '~/core/legal/textBlocks.ts'
import { api, documentUrl, fileUrl, upload } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, Dialog, DropZone, Empty, Field, Fields, Form, Menu, SearchInput, Sheet, Spinner, Table, TextArea, TextInput, toast } from '../../kit/index.ts'
import { when } from '../practice/parts.tsx'
import { Dictations } from './Dictations.tsx'
import { LetterSheet } from './Letter.tsx'
import type { MatterData, TabProps } from './Matter.tsx'
import { useTextBlocks } from './TextBlocks.tsx'

type Paper = MatterData['documents'][number]
type Message = MatterData['messages'][number]
const size = (bytes: number) => (bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

export function MatterPapers({ matter, mayWrite }: TabProps) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<'link' | 'message' | null>(null)
  const [letter, setLetter] = useState<string | null>(null)
  const mayRead = useCan('belege:read')
  const unlink = api.legal.unlinkDocument.useMutation({ success: 'Aus der Akte genommen' })
  const sent = api.legal.markSent.useMutation({ success: 'Als gesendet vermerkt' })
  const remove = api.legal.removeMessage.useMutation({ success: 'Gelöscht' })
  const add = async (files: File[]) => {
    setBusy(true)
    await upload(`/legal/matters/${matter.id}/documents`, files).then(() => toast(files.length === 1 ? 'Dokument abgelegt' : `${files.length} Dokumente abgelegt`), (e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  return (
    <>
      <Card title="Dokumente" flush actions={mayWrite && <>{mayRead && <Button size="sm" icon={Paperclip} onClick={() => setOpen('link')}>Aus Belegen</Button>}<Menu trigger={(p) => <Button {...p} size="sm" look="primary" icon={Mail}>Schreiben</Button>} items={[...Object.entries(letterDrafts).map(([key, d]) => ({ label: d.label, onSelect: () => setLetter(key) })), { label: 'Leeres Schreiben', onSelect: () => setLetter('') }]} /></>}>
        <Table<Paper>
          rows={matter.documents} rowKey={(d) => d.id} onRow={(d) => window.open(documentUrl(matter.clientId, d.id), '_blank')} empty={<Empty title="Noch keine Dokumente">Schriftsätze, Bescheide und Verträge dieser Akte liegen hier. Der Mandant sieht sie nicht.</Empty>}
          columns={[{ key: 'date', label: 'Datum', type: 'date', width: 110 }, { key: 'title', label: 'Dokument', value: (d) => d.title ?? d.name, render: (d) => <span className="font-medium">{d.title ?? d.name}</span> }, { key: 'size', label: 'Größe', wide: true, width: 90, render: (d) => <span className="text-muted">{size(d.size)}</span> },
            { key: 'unlink', label: '', width: 44, sortable: false, render: (d) => mayWrite && <Button size="sm" look="quiet" icon={Unlink} aria-label={`${d.title ?? d.name} aus der Akte nehmen`} onClick={async (e) => (e.stopPropagation(), (await confirm({ title: 'Aus der Akte nehmen?', text: 'Das Dokument selbst bleibt beim Mandanten gespeichert.', action: 'Herausnehmen' })) && unlink.mutate({ matterId: matter.id, id: d.id }))} /> }]}
        />
        {mayWrite && <div className="p-4"><DropZone compact busy={busy} onFiles={(f) => void add(f)}>Dateien hierher ziehen oder wählen</DropZone></div>}
      </Card>
      <Dictations matter={matter} mayWrite={mayWrite} />
      <Card title="Nachrichten an Gerichte und Anwälte (beA)" actions={mayWrite && <Button size="sm" icon={Send} onClick={() => setOpen('message')}>Nachricht vorbereiten</Button>}>
        <p className="text-muted max-w-[80ch]">OpenKanzlei hat keine Verbindung zum beA; dafür braucht es die beA-Karte und eine zugelassene Schnittstelle. Hier entsteht die fertige Nachricht: Schriftsatz als PDF und Anlagen, nummeriert und so benannt, wie Gerichte es verlangen. Senden Sie die Dateien selbst über das beA und vermerken Sie es hier.</p>
        {matter.messages.length > 0 && <ul className="grid gap-2.5 mt-4">{matter.messages.map((m) => <MessageRow key={m.id} message={m} matterId={matter.id} mayWrite={mayWrite} onSent={() => sent.mutate({ id: m.id })} onRemove={() => remove.mutate({ id: m.id })} />)}</ul>}
      </Card>
      {open === 'link' && <LinkDialog matter={matter} onClose={() => setOpen(null)} />}
      {open === 'message' && <MessageSheet matter={matter} onClose={() => setOpen(null)} />}
      {letter !== null && <LetterSheet matter={matter} kind={letter} onClose={() => setLetter(null)} />}
    </>
  )
}

const MessageRow = ({ message: m, matterId, mayWrite, onSent, onRemove }: { message: Message; matterId: number; mayWrite: boolean; onSent: () => void; onRemove: () => void }) => (
  <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line pt-2.5">
    <span className="min-w-0 flex-1 basis-60"><span className="font-medium">{m.subject}</span><span className="block text-sm text-muted">{m.recipient}, {m.sentAt ? `gesendet ${when(m.sentAt)}` : `angelegt ${when(m.createdAt)}`}</span></span>
    {m.sentAt && <Badge tone="good">gesendet</Badge>}
    <Button size="sm" icon={Download} href={fileUrl(`legal/matters/${matterId}/messages/${m.id}/zip`)}>Dateien</Button>
    {mayWrite && !m.sentAt && <><Button size="sm" icon={Check} onClick={async () => (await confirm({ title: 'Ist die Nachricht über das beA raus?', text: 'Bitte vorher die Eingangsbestätigung des Gerichts prüfen (§ 130a Abs. 5 ZPO).', action: 'Ja, gesendet' })) && onSent()}>Gesendet</Button><Button size="sm" look="quiet" icon={Trash2} aria-label="Nachricht löschen" onClick={onRemove} /></>}
  </li>
)

function LinkDialog({ matter, onClose }: { matter: MatterData; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const [chosen, setChosen] = useState<number[]>([])
  const { data, error } = api.legal.clientPapers.use({ matterId: matter.id, search })
  const add = api.legal.linkDocuments.useMutation({ success: 'In die Akte gelegt', onSuccess: onClose })
  return (
    <Dialog open size="lg" onClose={onClose} title={`Belege von ${matter.clientName}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" icon={FilePlus2} busy={add.isPending} disabled={!chosen.length} onClick={() => add.mutate({ matterId: matter.id, ids: chosen })}>{chosen.length > 1 ? `${chosen.length} Dokumente übernehmen` : 'Übernehmen'}</Button></>}>
      <SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer, Absender" className="mb-3" />
      {error ? <Empty title={error.message} /> : !data ? <Spinner /> : data.length === 0 ? <Empty title="Nichts gefunden" /> : <ul className="max-h-[50dvh] overflow-y-auto">{data.map((d) => <li key={d.id} className="flex items-center justify-between gap-3 border-b border-line last:border-0"><Checkbox checked={chosen.includes(d.id)} onChange={(on) => setChosen(on ? [...chosen, d.id] : chosen.filter((x) => x !== d.id))} label={d.title ?? d.name} /><span className="text-sm text-muted">{formatDate(d.date)}</span></li>)}</ul>}
    </Dialog>
  )
}

function MessageSheet({ matter, onClose }: { matter: MatterData; onClose: () => void }) {
  const [form, setForm] = useState({ recipient: matter.court ?? '', safeId: '', reference: matter.courtRef ?? '', subject: '', body: '' })
  const [documents, setDocuments] = useState<number[]>([])
  const [error, setError] = useState<string | null>(null)
  const text = useRef<HTMLTextAreaElement>(null)
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const blocks = useTextBlocks(matter, text, (body) => set({ body }))
  const save = api.legal.saveMessage.useMutation({ success: 'Nachricht ist fertig. Jetzt die Dateien laden und über das beA senden.', onSuccess: onClose, onError: (e) => (setError(e.field === 'documents' ? e.message : null), e.field === 'documents') })
  return (
    <Sheet open size="lg" onClose={onClose} title="Nachricht vorbereiten" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="message" busy={save.isPending} disabled={!form.recipient.trim() || !form.subject.trim() || form.body.trim().length < 10 || gapIn(form.body) !== null}>Erstellen</Button></>}>
      <Form id="message" onSubmit={() => save.mutate({ matterId: matter.id, ...form, safeId: form.safeId || null, reference: form.reference || null, documents })} className="grid gap-4">
        <Fields>
          <Field label="Empfänger"><TextInput value={form.recipient} onChange={(recipient) => set({ recipient })} /></Field>
          <Field label="Aktenzeichen"><TextInput value={form.reference} onChange={(reference) => set({ reference })} /></Field>
          <Field label="SAFE-ID" hint="aus dem Verzeichnis im beA, zum Kopieren"><TextInput value={form.safeId} onChange={(safeId) => set({ safeId })} /></Field>
          <Field label="Betreff" hint="wird der Name der Datei, z. B. Berufungsschrift"><TextInput value={form.subject} onChange={(subject) => set({ subject })} /></Field>
        </Fields>
        <Field label="Schriftsatz" hint={gapIn(form.body) && <span className="text-warn">Noch eine Lücke: {gapIn(form.body)}</span>}><TextArea ref={text} rows={12} value={form.body} onChange={(body) => set({ body })} /></Field>
        {blocks.button}
        <section>
          <h3 className="font-semibold mb-1">Anlagen</h3>
          {matter.documents.length === 0 && <p className="text-muted">In der Akte liegen noch keine Dokumente.</p>}
          {matter.documents.map((d) => <Checkbox key={d.id} checked={documents.includes(d.id)} onChange={(on) => setDocuments(on ? [...documents, d.id] : documents.filter((x) => x !== d.id))} label={d.title ?? d.name} />)}
          {error && <p className="text-bad mt-1">{error}</p>}
        </section>
        <Callout>Der Name unter dem Schriftsatz und Ihr eigenes beA ersetzen die Unterschrift (§ 130a Abs. 3 ZPO). Schickt jemand anderes die Nachricht ab, braucht es eine qualifizierte Signatur.</Callout>
      </Form>
      {blocks.dialog}
    </Sheet>
  )
}
