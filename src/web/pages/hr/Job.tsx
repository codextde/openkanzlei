import { type ReactNode, useEffect, useState } from 'react'
import { CheckCircle2, FileText, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { blocks, employments, salaryText } from '~/core/hr/openings.ts'
import { api, type ApiError, type Out } from '../../api.ts'
import { Button, Callout, Card, Details, Facts, Field, Fields, Spinner, TextArea, TextInput } from '../../kit/index.ts'
import { toUpload } from './toUpload.ts'

const token = location.pathname.split('/')[2] ?? ''
type Job = Out<'hr', 'jobOpen'>
const maxFiles = 5

/** The public page of an opening with its form. Nobody needs an account, and nothing can be read back. */
export default function JobPage() {
  const [job, setJob] = useState<Job | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  useEffect(() => {
    api.hr.jobOpen.call({ token }).then((j) => (setJob(j), (document.title = `${j.title}, ${j.employer}`)), (e: ApiError) => setError(e.status === 400 ? 'Diese Stelle ist nicht mehr ausgeschrieben.' : e.message))
  }, [])
  return (
    <main className="min-h-dvh max-w-[680px] mx-auto px-4 pt-8 pb-16 grid content-start gap-6">
      {error ? <Callout tone="warn" title={error}>Fragen Sie im Zweifel direkt beim Arbeitgeber nach.</Callout> : !job ? <Spinner /> : done ? (
        <div className="py-16 text-center grid justify-items-center gap-2"><CheckCircle2 size={36} className="text-good" /><h1 className="text-xl font-semibold">Vielen Dank für Ihre Bewerbung</h1><p className="text-muted">Sie ist bei {job.employer} eingegangen. {job.contact ?? 'Der Arbeitgeber'} meldet sich bei Ihnen. Sie können diese Seite schließen.</p></div>
      ) : <>
        <header className="grid gap-1"><p className="text-muted">{job.employer}</p><h1 className="text-2xl font-semibold tracking-tight text-balance">{job.title}</h1></header>
        <Card><Facts items={[
          ['Arbeitsort', job.remote ? 'von zu Hause, in Deutschland' : [job.street, [job.zip, job.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')], ['Umfang', employments[job.employment]], ['Gehalt', salaryText(job)], ['Beginn', job.start ? formatDate(job.start) : 'ab sofort'], ['Bewerben bis', job.until && formatDate(job.until)],
          ['Fragen an', [job.contact, job.phone, job.email].filter(Boolean).join(', ')],
        ]} /></Card>
        <article className="grid gap-3 leading-relaxed">{blocks(job.text).map((b, i) => ('items' in b ? <ul key={i} className="list-disc pl-5 grid gap-1">{b.items.map((t, n) => <li key={n}>{t}</li>)}</ul> : <p key={i}>{b.lines.map((t, n) => <span key={n}>{n > 0 && <br />}{t}</span>)}</p>))}</article>
        <Apply job={job} onDone={() => (setDone(true), scrollTo(0, 0))} />
      </>}
    </main>
  )
}

const Tick = ({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }) => (
  <label className="flex items-start gap-2.5 cursor-pointer"><input type="checkbox" className="size-4.5 mt-0.5 shrink-0 accent-(--accent)" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>
)

function Apply({ job, onDone }: { job: Job; onDone: () => void }) {
  const [v, setV] = useState({ name: '', email: '', phone: '', message: '', website: '' })
  const [files, setFiles] = useState<{ name: string; body: string }[]>([])
  const [privacy, setPrivacy] = useState(false)
  const [keep, setKeep] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ message: string; field?: string; status?: number } | null>(null)
  const set = (patch: Partial<typeof v>) => (setV({ ...v, ...patch }), setError(null))
  const at = (field: string) => (error?.field === field ? error.message : undefined)
  // Too many of others at once: nobody is turned away without another way.
  const instead = error?.status === 429 && job.email && ` Sie können Ihre Unterlagen auch an ${job.email} schicken.`
  const take = async (list: FileList | null) => {
    setError(null)
    if (files.length + (list?.length ?? 0) > maxFiles) return setError({ message: 'Höchstens fünf Dateien.', field: 'files' })
    const added = await Promise.all([...(list ?? [])].map(toUpload)).catch(() => null)
    if (added) setFiles([...files, ...added])
    else setError({ message: 'Eine Datei lässt sich nicht lesen. Bitte PDF, JPG oder PNG wählen.', field: 'files' })
  }
  const send = async () => {
    if (v.name.trim().length < 3) return setError({ message: 'Bitte Ihren Namen eintragen.', field: 'name' })
    if (!/^\S+@\S+\.\S+$/.test(v.email.trim())) return setError({ message: 'Diese E-Mail-Adresse stimmt nicht.', field: 'email' })
    if (!privacy) return setError({ message: 'Bitte bestätigen Sie den Hinweis zum Datenschutz.', field: 'privacy' })
    setBusy(true)
    setError(null)
    await api.hr.jobApply.call({ token, ...v, email: v.email.trim(), keep, privacy: true, files }).then(onDone, (e: ApiError) => setError(e))
    setBusy(false)
  }
  return (
    <form noValidate className="grid gap-5 border-t border-line pt-6" onSubmit={(e) => (e.preventDefault(), void send())}>
      <h2 className="text-lg font-semibold">Jetzt bewerben</h2>
      <Fields>
        <Field label="Name" error={at('name')}><TextInput autoComplete="name" value={v.name} maxLength={120} onChange={(name) => set({ name })} /></Field>
        <Field label="E-Mail" error={at('email')}><TextInput type="email" autoComplete="email" value={v.email} maxLength={200} onChange={(email) => set({ email })} /></Field>
        <Field label="Telefon" hint="Freiwillig"><TextInput type="tel" autoComplete="tel" value={v.phone} maxLength={40} onChange={(phone) => set({ phone })} /></Field>
      </Fields>
      <Field label="Nachricht" hint="Freiwillig, zum Beispiel ab wann Sie anfangen können."><TextArea rows={5} value={v.message} maxLength={5000} onChange={(message) => set({ message })} /></Field>
      <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden"><label>Website<input tabIndex={-1} autoComplete="off" value={v.website} onChange={(e) => set({ website: e.target.value })} /></label></div>
      <div className="grid gap-2">
        <span className="font-medium">Unterlagen</span>
        {files.length > 0 && <ul className="border border-line rounded-lg">{files.map((f, i) => <li key={i} className="flex items-center gap-3 px-3 min-h-11 border-t border-line first:border-0"><FileText size={16} className="text-muted shrink-0" /><span className="min-w-0 flex-1 truncate">{f.name}</span><Button look="quiet" size="sm" icon={Trash2} aria-label={`${f.name} entfernen`} onClick={() => setFiles(files.filter((_, n) => n !== i))} /></li>)}</ul>}
        {files.length < maxFiles && <label className="flex justify-center items-center h-12 rounded-lg border border-dashed border-line-strong text-muted cursor-pointer focus-within:border-accent">Lebenslauf, Zeugnisse hinzufügen<input type="file" multiple className="sr-only" accept="application/pdf,image/jpeg,image/png" onChange={(e) => { const list = e.target.files; void take(list).then(() => (e.target.value = '')) }} /></label>}
        <p className="text-sm text-muted">PDF, JPG oder PNG, höchstens fünf Dateien und zusammen 15 MB.</p>
        {at('files') && <p className="text-sm text-bad">{at('files')}{instead}</p>}
      </div>
      <div className="grid gap-3">
        <Tick checked={privacy} onChange={(on) => (setPrivacy(on), setError(null))}>Ich habe den Hinweis zum Datenschutz gelesen.</Tick>
        {at('privacy') && <p className="text-sm text-bad">{at('privacy')}</p>}
        <Tick checked={keep} onChange={setKeep}>{job.employer} darf meine Unterlagen zwölf Monate aufheben und mich auch bei anderen Stellen ansprechen. Das ist freiwillig. Ich kann es jederzeit mit einer Nachricht zurücknehmen.</Tick>
        <Details label="Hinweis zum Datenschutz"><Privacy job={job} /></Details>
      </div>
      {error && !['name', 'email', 'files', 'privacy'].includes(error.field ?? '') && <Callout tone="bad">{error.message}{instead}</Callout>}
      <Button look="primary" type="submit" className="h-12! w-full" busy={busy}>Bewerbung abschicken</Button>
    </form>
  )
}

/** Art. 13 DSGVO. */
const Privacy = ({ job }: { job: Job }) => (
  <div className="grid gap-2 text-sm text-muted">
    <p>Verantwortlich ist {job.employer}{job.place && `, ${job.place}`}{job.email && `, ${job.email}`}.</p>
    <p>Ihre Angaben und Unterlagen dienen nur dazu, über Ihre Bewerbung zu entscheiden (Art. 6 Abs. 1 Buchst. b DSGVO). Pflicht sind Name und E-Mail, alles andere ist freiwillig. Bitte schicken Sie keine Angaben zu Gesundheit, Religion oder Familie.</p>
    <p>Sehen können sie nur Personen, die beim Arbeitgeber über die Einstellung entscheiden{job.firm && job.firm !== job.employer ? `, und ${job.firm}, die für ihn Lohn und Personal betreut` : ''}. An andere gehen sie nicht.</p>
    <p>{job.months} Monate nach der Entscheidung wird alles gelöscht. So lange können Ansprüche aus dem Allgemeinen Gleichbehandlungsgesetz bestehen (Art. 6 Abs. 1 Buchst. f DSGVO). Haben Sie der längeren Aufbewahrung zugestimmt, gilt diese bis zum Widerruf (Art. 6 Abs. 1 Buchst. a DSGVO).</p>
    <p>Sie können Auskunft, Berichtigung, Löschung, Einschränkung und Übertragung verlangen, der Verarbeitung widersprechen und sich bei einer Datenschutzbehörde beschweren. Eine automatische Entscheidung gibt es nicht.</p>
  </div>
)
