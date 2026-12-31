import { useState } from 'react'
import { FileText, Mail, Pencil, Trash2, UserCheck } from 'lucide-react'
import { addMonths, formatDate, today } from '~/core/dates.ts'
import { riskyWords } from '~/core/hr/applicants.ts'
import { api, type Out, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, confirm, DateInput, Dialog, DropZone, Facts, Field, Menu, Select, Sheet, Spinner, TextArea, TextInput, toast } from '../../kit/index.ts'
import { type Applicant, stageText, stageTone } from './Applicants.tsx'
import { receiptTypes } from './ExpenseDialog.tsx'
import { moment } from './parts.tsx'
import { PdfDialog } from './PdfDialog.tsx'

type Data = Out<'hr', 'applicant'>
export const Risky = ({ text }: { text: string }) => {
  const found = riskyWords(text)
  return found.length ? <Callout tone="warn" title="Bitte anders schreiben">{found.map((f) => `„${f.word}“ (${f.reason})`).join(', ')} kann als Hinweis auf eine Benachteiligung gelesen werden (§§ 1, 22 AGG).</Callout> : null
}

/** One application: papers, notes, the next step. */
export function ApplicantSheet({ id, mail, write, onClose, onEdit, onHire }: { id: number; mail: boolean; write: boolean; onClose: () => void; onEdit: () => void; onHire: () => void }) {
  const client = useClient()
  const ids = { clientId: client.id, id }
  const [note, setNote] = useState('')
  const [writing, setWriting] = useState(false)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const erase = api.hr.eraseApplicant.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const { data: a } = api.hr.applicant.use(erase.isIdle || erase.isError ? ids : false, { keepPrevious: false })
  const move = api.hr.moveApplicant.useMutation({ success: (_, i) => `Stand: ${stageText[i.stage]}` })
  const add = api.hr.noteApplicant.useMutation({ onSuccess: () => setNote('') })
  const removeNote = api.hr.removeApplicantNote.useMutation()
  const removeFile = api.hr.removeApplicantFile.useMutation({ success: 'Gelöscht' })
  const send = async (files: File[]) => {
    setBusy(true)
    for (const file of files) await upload(`/hr/applicant/${client.id}/${id}`, [file]).catch((e: Error) => toast(e.message, 'bad'))
    setBusy(false)
  }
  if (!a) return <Sheet open title="Bewerbung" onClose={onClose}><Spinner /></Sheet>
  const hired = a.stage === 'hired'
  const drop = async () => (await confirm({ title: `Bewerbung von ${a.name} löschen?`, text: a.decided ? 'Alle Angaben, Notizen und Unterlagen verschwinden sofort. Vor Ablauf der Frist fehlt Ihnen dann jeder Nachweis, falls die Person Ansprüche stellt.' : 'Alle Angaben, Notizen und Unterlagen verschwinden sofort.', action: 'Löschen', danger: true })) && erase.mutate(ids)
  return (
    <Sheet open title={a.name} hint={a.job} onClose={onClose}
      footer={write && <>
        <Menu trigger={(p) => <Button {...p}>Mehr</Button>} items={[{ label: 'Angaben ändern', icon: Pencil, onSelect: onEdit }, a.stage === 'rejected' && { label: a.consentUntil ? 'Einverständnis ändern' : 'Einverständnis festhalten', icon: UserCheck, onSelect: () => setConsent(true) }, { label: 'Jetzt löschen', icon: Trash2, danger: true, onSelect: drop }]} />
        {!hired && <Button icon={Mail} onClick={() => setWriting(true)}>Schreiben</Button>}
        {!hired && a.stage !== 'rejected' && a.stage !== 'withdrawn' && <Button look="primary" icon={UserCheck} onClick={onHire}>Einstellen</Button>}
      </>}>
      <div className="grid grid-cols-1 gap-5">
        <div className="flex flex-wrap items-center gap-3">
          {write && !hired ? <Select aria-label="Stand" className="w-44" value={a.stage} disabled={move.isPending} onChange={(stage: Applicant['stage']) => move.mutate({ ...ids, stage })} options={(['new', 'review', 'interview', 'offer', 'rejected', 'withdrawn'] as const).map((s) => ({ value: s, label: stageText[s] }))} /> : <Badge tone={stageTone[a.stage]}>{stageText[a.stage]}</Badge>}
          {a.until && <span className="text-sm text-muted">wird am {formatDate(a.until)} gelöscht{a.consentUntil === a.until && ', mit Einverständnis'}</span>}
        </div>
        {hired && <Callout tone="good">Der Personalfragebogen ist unterwegs, Sie finden ihn unter „Eintritte“. Beim Übernehmen wandern die Unterlagen in die Personalakte.</Callout>}
        <Facts items={[['Eingang', formatDate(a.received)], ['E-Mail', a.email && <a className="hover:underline" href={`mailto:${a.email}`}>{a.email}</a>], ['Telefon', a.phone], ['Anschrift', [a.street, [a.zip, a.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Quelle', a.source]]} />
        <section className="grid grid-cols-1 gap-2">
          <h3 className="font-semibold">Unterlagen</h3>
          {a.files.length > 0 && <ul className="border border-line rounded-lg">{a.files.map((f) => <li key={f.id} className="flex items-center gap-3 px-3 min-h-10 border-t border-line first:border-0"><FileText size={16} className="text-muted shrink-0" /><a className="min-w-0 flex-1 truncate hover:underline" target="_blank" rel="noreferrer" href={`/api/hr/applicant/${client.id}/${id}/${f.id}`}>{f.name}</a><span className="text-sm text-muted">{Math.max(1, Math.round(f.size / 1024)).toLocaleString('de-DE')} KB</span>{write && <Button look="quiet" size="sm" icon={Trash2} aria-label={`${f.name} löschen`} onClick={() => removeFile.mutate({ ...ids, fileId: f.id })} />}</li>)}</ul>}
          {write && <DropZone compact busy={busy} accept={receiptTypes} onFiles={send}>Anschreiben, Lebenslauf, Zeugnisse (PDF oder Foto)</DropZone>}
        </section>
        <section className="grid grid-cols-1 gap-2">
          <h3 className="font-semibold">Verlauf</h3>
          {write && <><TextArea rows={2} aria-label="Notiz" value={note} onChange={setNote} placeholder="Eindruck aus dem Gespräch: Erfahrung, Können, Verfügbarkeit" /><Risky text={note} />{note.trim().length > 1 && <div><Button size="sm" busy={add.isPending} onClick={() => add.mutate({ ...ids, text: note })}>Notiz speichern</Button></div>}</>}
          <ul className="grid grid-cols-1 gap-2.5">{a.events.map((e) => <Event key={e.id} event={e} onRemove={write && e.kind === 'note' ? () => removeNote.mutate({ ...ids, noteId: e.id }) : undefined} />)}</ul>
        </section>
      </div>
      {writing && <Letter applicant={a} mail={mail} onClose={() => setWriting(false)} />}
      {consent && <Consent applicant={a} onClose={() => setConsent(false)} />}
    </Sheet>
  )
}

function Event({ event: e, onRemove }: { event: Data['events'][number]; onRemove?: () => void }) {
  const [open, setOpen] = useState(false)
  const [title, ...rest] = e.text.split('\n\n')
  return (
    <li className="flex items-start gap-2">
      <span className="min-w-0 flex-1">
        <span className="block whitespace-pre-wrap break-words">{e.kind === 'stage' ? `Stand: ${e.text}` : e.kind === 'letter' ? title : e.text}{e.kind === 'letter' && rest.length > 0 && <button type="button" className="ml-2 text-sm text-accent hover:underline" onClick={() => setOpen(!open)}>{open ? 'Text schließen' : 'Text zeigen'}</button>}</span>
        {open && <span className="block whitespace-pre-wrap rounded-md bg-sunken px-3 py-2 my-1 text-sm">{rest.join('\n\n')}</span>}
        <span className="block text-sm text-muted">{e.userName}, {moment(e.at)}</span>
      </span>
      {onRemove && <Button look="quiet" size="sm" icon={Trash2} aria-label="Notiz löschen" onClick={onRemove} />}
    </li>
  )
}

function Letter({ applicant: a, mail, onClose }: { applicant: Data; mail: boolean; onClose: () => void }) {
  const client = useClient()
  const [kind, setKind] = useState<Data['letters'][number]['kind']>(a.stage === 'new' ? 'received' : a.stage === 'interview' || a.stage === 'offer' ? 'afterInterview' : 'rejection')
  const preset = (k: typeof kind) => a.letters.find((l) => l.kind === k)!
  const [subject, setSubject] = useState(preset(kind).subject)
  const [text, setText] = useState(preset(kind).text)
  const [pdf, setPdf] = useState<string | null>(null)
  const ids = { clientId: client.id, id: a.id, subject, text }
  const print = api.hr.applicantLetterPdf.useMutation({ onSuccess: (r) => setPdf(r.pdf) })
  const send = api.hr.sendApplicantLetter.useMutation({ success: (r) => (r.mailed ? 'Verschickt' : 'Als verschickt vermerkt'), onSuccess: onClose })
  const refuses = kind !== 'received'
  if (pdf) return <PdfDialog title={subject} pdf={pdf} onClose={() => setPdf(null)} />
  return (
    <Dialog open size="lg" title={`Schreiben an ${a.name}`} onClose={onClose} footer={<>
      <Button icon={FileText} busy={print.isPending} onClick={() => print.mutate(ids)}>Brief als PDF</Button>
      <span className="flex-1" />
      <Button busy={send.isPending && !send.variables?.mail} onClick={() => send.mutate({ ...ids, kind, mail: false })}>Selbst verschickt</Button>
      {mail && a.email && <Button look="primary" icon={Mail} busy={send.isPending && send.variables?.mail} onClick={() => send.mutate({ ...ids, kind, mail: true })}>Per E-Mail schicken</Button>}
    </>}>
      <div className="grid grid-cols-1 gap-3.5">
        <Field label="Vorlage"><Select value={kind} onChange={(k) => (setKind(k), setSubject(preset(k).subject), setText(preset(k).text))} options={a.letters.map((l) => ({ value: l.kind, label: l.title }))} /></Field>
        <Field label="Betreff"><TextInput value={subject} onChange={setSubject} /></Field>
        <Field label="Text"><TextArea rows={13} value={text} onChange={setText} /></Field>
        <Risky text={text} />
        {refuses && <Callout tone="plain">Die Absage nennt bewusst keinen Grund. Hat die Person eine Schwerbehinderung angegeben und gibt es eine Schwerbehindertenvertretung oder einen Betriebsrat, sprechen Sie vorher mit ihnen (§ 164 Abs. 1 SGB IX).</Callout>}
        {!mail && a.email && <p className="text-sm text-muted">Der Postausgang ist nicht eingerichtet. Kopieren Sie den Text in Ihr E-Mail-Programm und wählen Sie danach „Selbst verschickt“.</p>}
      </div>
    </Dialog>
  )
}

function Consent({ applicant: a, onClose }: { applicant: Data; onClose: () => void }) {
  const client = useClient()
  const [until, setUntil] = useState<string | null>(a.consentUntil ?? addMonths(today(), 12))
  const save = api.hr.consentApplicant.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="sm" title="Unterlagen länger behalten" onClose={onClose} footer={<>{a.consentUntil && <Button look="danger" onClick={() => save.mutate({ clientId: client.id, id: a.id, until: null })}>Zurückgenommen</Button>}<span className="flex-1" /><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!until} busy={save.isPending} onClick={() => save.mutate({ clientId: client.id, id: a.id, until })}>Speichern</Button></>}>
      <div className="grid grid-cols-1 gap-3.5">
        <p>Nur wenn {a.name} zugestimmt hat, am besten schriftlich. Die Zustimmung lässt sich jederzeit zurücknehmen.</p>
        <Field label="Behalten bis"><DateInput value={until} onChange={setUntil} /></Field>
      </div>
    </Dialog>
  )
}
