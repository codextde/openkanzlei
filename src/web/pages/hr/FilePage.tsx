import { useState } from 'react'
import { ChevronLeft, Download, FileText, Pencil, PenLine, Trash2, UserPlus } from 'lucide-react'
import { useParams } from 'wouter'
import { formatDate, localDay, today } from '~/core/dates.ts'
import { api, type Out, upload } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, DropZone, Facts, Field, Fields, Form, Page, Select, Spinner, Split, Switch, TextInput, toast } from '../../kit/index.ts'
import { AccessDialog } from './AccessDialog.tsx'
import { receiptTypes } from './ExpenseDialog.tsx'
import { accessText } from './Files.tsx'
import { moment, plural } from './parts.tsx'
import { TemplateDialog } from './TemplateDialog.tsx'

type File_ = Out<'hr', 'personnelFile'>
type Doc = File_['files'][number]

/** One personnel file: papers by folder, dates to watch, who looked at what. */
export default function FilePage() {
  const client = useClient()
  const write = useCan('lohn:write')
  const employeeId = Number(useParams<{ id: string }>().id)
  const ids = { clientId: client.id, employeeId }
  const { data: f, error } = api.hr.personnelFile.use(ids, { keepPrevious: false })
  const [adding, setAdding] = useState<File[] | null>(null)
  const [doc, setDoc] = useState<Doc | null>(null)
  const [open, setOpen] = useState<'template' | 'access' | 'permit' | null>(null)
  const remove = api.hr.removeFile.useMutation({ success: 'Gelöscht' })
  if (error) return <Page title="Personalakte"><Callout tone="bad">{error.message}</Callout></Page>
  if (!f) return <Spinner />
  const folders = f.folders.map((name) => ({ name, files: f.files.filter((d) => d.folder === name) }))
  const url = (d: Doc) => `/api/hr/file/${client.id}/${employeeId}/${d.id}`
  return (
    <Page title={<span className="flex items-center gap-1"><Button look="quiet" icon={ChevronLeft} aria-label="Alle Personalakten" href="/personalakte" className="-ml-2" />{f.name}</span>} hint={[f.jobTitle, f.department, f.kind].filter(Boolean).join(', ')}
      actions={write && <><Button icon={UserPlus} onClick={() => setOpen('access')}>{f.access ? 'Zugang' : 'Zugang geben'}</Button><Button look="primary" icon={PenLine} onClick={() => setOpen('template')}>Aus Vorlage</Button></>}>
      <Split side={
        <>
          <Card title="Eckdaten" actions={write && <Button look="quiet" size="sm" icon={Pencil} aria-label="Fristen ändern" onClick={() => setOpen('permit')} />}>
            <Facts items={[['Personalnummer', f.number], ['Eintritt', formatDate(f.start)], ['Austritt', f.end && formatDate(f.end)], ['Befristet bis', f.limitedUntil && formatDate(f.limitedUntil)], ['Probezeit bis', f.probationUntil && formatDate(f.probationUntil)], ['Geburtstag', f.birthDate && formatDate(f.birthDate)], [f.profile.permit || 'Arbeitserlaubnis', f.profile.permitUntil && `bis ${formatDate(f.profile.permitUntil)}`], ['Grad der Behinderung', f.disability && `${f.disability.degree}${f.disability.equal ? ', gleichgestellt' : ''}`], ['Entbindung erwartet', f.profile.expecting && formatDate(f.profile.expecting)], ['Telefon', f.phone], ['Stelle', f.position], ['Berichtet an', f.manager], ['Eigener Zugang', accessText(f.access)]]} />
          </Card>
          {f.trainings.length > 0 && <Card title="Schulungen" actions={<Button look="quiet" size="sm" href="/personalakte?tab=schulungen">Alle</Button>}><Facts items={f.trainings.map((t) => [t.course, t.state === 'missing' ? <Badge key="m" tone="bad">fehlt</Badge> : t.planned ? `Termin ${formatDate(t.planned)}` : t.validUntil ? <span key="v" className={t.state === 'expired' ? 'text-bad' : ''}>bis {formatDate(t.validUntil)}</span> : formatDate(t.last)])} /></Card>}
          <AccessLog employeeId={employeeId} />
        </>
      }>
        {write && <DropZone compact accept={receiptTypes} onFiles={setAdding}>Dokumente ablegen (PDF oder Foto)</DropZone>}
        {f.files.length === 0 && <Card><p className="text-muted">Die Akte ist leer.</p></Card>}
        {folders.filter((x) => x.files.length > 0).map((folder) => (
          <Card key={folder.name} title={folder.name} flush>
            <ul>
              {folder.files.map((d) => (
                <li key={d.id} className="flex items-center gap-3 px-4 min-h-11 border-t border-line first:border-0">
                  <FileText size={16} className="text-muted shrink-0" />
                  <a href={url(d)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate hover:underline">{d.title}</a>
                  {d.expires && <Badge tone={d.expires < today() ? 'bad' : 'plain'}>gültig bis {formatDate(d.expires)}</Badge>}
                  {d.visible && <Badge tone="accent">für Mitarbeiter sichtbar</Badge>}
                  <span className="text-sm text-muted max-sm:hidden">{formatDate(d.date ?? localDay(d.createdAt))}</span>
                  <span className="flex">
                    <Button look="quiet" size="sm" icon={Download} aria-label="Herunterladen" href={`${url(d)}?download=1`} />
                    {write && <Button look="quiet" size="sm" icon={Pencil} aria-label="Ändern" onClick={() => setDoc(d)} />}
                    {write && <Button look="quiet" size="sm" icon={Trash2} aria-label="Löschen" onClick={async () => (await confirm({ title: `${d.title} löschen?`, text: 'Es verschwindet aus der Akte. Die Datei wird nach der Aufbewahrungsfrist endgültig gelöscht, dann mit Freigabe durch eine zweite Person.', action: 'Löschen', danger: true })) && remove.mutate({ ...ids, id: d.id })} />}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </Split>
      {adding && <DocDialog files={adding} employeeId={employeeId} folders={f.folders} onClose={() => setAdding(null)} />}
      {doc && <DocDialog doc={doc} employeeId={employeeId} folders={f.folders} onClose={() => setDoc(null)} />}
      {open === 'template' && <TemplateDialog employeeId={employeeId} onClose={() => setOpen(null)} />}
      {open === 'access' && <AccessDialog file={f} onClose={() => setOpen(null)} />}
      {open === 'permit' && <PermitDialog file={f} onClose={() => setOpen(null)} />}
    </Page>
  )
}

function DocDialog({ files, doc, employeeId, folders, onClose }: { files?: File[]; doc?: Doc; employeeId: number; folders: File_['folders']; onClose: () => void }) {
  const client = useClient()
  const [folder, setFolder] = useState<File_['folders'][number]>((doc?.folder as File_['folders'][number]) ?? 'Vertrag')
  const [title, setTitle] = useState(doc?.title ?? (files?.length === 1 ? files[0]!.name.replace(/\.\w+$/, '') : ''))
  const [visible, setVisible] = useState(doc?.visible ?? false)
  const [expires, setExpires] = useState<string | null>(doc?.expires ?? null)
  const [busy, setBusy] = useState(false)
  const change = api.hr.changeFile.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const save = async () => {
    if (doc) return change.mutate({ clientId: client.id, employeeId, id: doc.id, folder, title, visible, expires })
    setBusy(true)
    try {
      for (const file of files!) await upload(`/hr/file/${client.id}/${employeeId}`, [file], { folder, visible: visible ? '1' : '0', ...(files!.length === 1 ? { title } : {}), ...(expires ? { expires } : {}) })
      toast('Abgelegt')
      onClose()
    } catch (e) {
      toast((e as Error).message, 'bad')
    }
    setBusy(false)
  }
  return (
    <Dialog open title={doc ? 'Dokument ändern' : files!.length === 1 ? 'Dokument ablegen' : `${plural(files!.length, 'Dokument', 'Dokumente')} ablegen`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="doc" busy={busy || change.isPending}>{doc ? 'Speichern' : 'Ablegen'}</Button></>}>
      <Form id="doc" onSubmit={save} className="grid grid-cols-1 gap-3.5">
        {(doc || files!.length === 1) && <Field label="Bezeichnung"><TextInput autoFocus value={title} onChange={setTitle} /></Field>}
        <Fields>
          <Field label="Ablage"><Select value={folder} onChange={setFolder} options={folders.map((f) => ({ value: f, label: f }))} /></Field>
          <Field label="Gültig bis (freiwillig)" hint="60 Tage vorher erscheint eine Erinnerung."><DateInput value={expires} onChange={setExpires} /></Field>
        </Fields>
        <Switch checked={visible} onChange={setVisible} label="Der Mitarbeiter darf es sehen" hint="Er findet es unter „Lohn und Dokumente“." />
      </Form>
    </Dialog>
  )
}

function AccessLog({ employeeId }: { employeeId: number }) {
  const client = useClient()
  const { data } = api.hr.accessLog.use({ clientId: client.id, employeeId })
  const [all, setAll] = useState(false)
  if (!data?.length) return null
  return (
    <Card title="Zugriffe" actions={data.length > 5 && <Button look="quiet" size="sm" onClick={() => setAll(!all)}>{all ? 'Weniger' : `Alle ${data.length}`}</Button>}>
      <ul className="grid grid-cols-1 gap-1.5 text-sm">{data.slice(0, all ? undefined : 5).map((l) => <li key={l.id}><span className="block truncate">{l.action}: {l.name}</span><span className="block text-muted">{l.userName}, {moment(l.at)}</span></li>)}</ul>
    </Card>
  )
}

function PermitDialog({ file, onClose }: { file: File_; onClose: () => void }) {
  const client = useClient()
  const [permit, setPermit] = useState(file.profile.permit ?? '')
  const [permitUntil, setUntil] = useState(file.profile.permitUntil)
  const [disabledFrom, setDisabled] = useState(file.profile.disabledFrom)
  const [expecting, setExpecting] = useState(file.profile.expecting)
  const save = api.hr.savePermit.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open title="Fristen und Schutzrechte" hint="Vertrag, Probezeit und Behinderung stehen in den Stammdaten der Lohnabrechnung." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="permit" busy={save.isPending}>Speichern</Button></>}>
      <Form id="permit" onSubmit={() => save.mutate({ clientId: client.id, employeeId: file.id, permit: permit || null, permitUntil, disabledFrom, expecting })}>
        <Fields>
          <Field label="Aufenthaltstitel oder Arbeitserlaubnis"><TextInput autoFocus value={permit} onChange={setPermit} placeholder="Blaue Karte EU" /></Field><Field label="Gültig bis" hint="90 Tage vorher erscheint eine Erinnerung."><DateInput value={permitUntil} onChange={setUntil} /></Field>
          {file.disability && <Field label="Schwerbehinderung ab" hint="Zusatzurlaub zählt ab diesem Tag."><DateInput value={disabledFrom} onChange={setDisabled} /></Field>}
          <Field label="Erwarteter Geburtstermin" hint="Prüft die Arbeitszeiten nach dem Mutterschutzgesetz."><DateInput value={expecting} onChange={setExpecting} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
