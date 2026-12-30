import { useEffect, useState } from 'react'
import { CheckCircle2, FileText, Trash2 } from 'lucide-react'
import { type FileKind, fileKinds } from '~/server/modules/clients/intakeKinds.ts'
import { api, ApiError } from '../../api.ts'
import { Button, Callout, Card, Checkbox, DropZone, Facts, Field, Progress, Select, Spinner } from '../../kit/index.ts'
import { legalForms } from '../admin/legal.ts'
import { lighter } from '../documents/upload.tsx'
import { type Answers, emptyAnswers, type Errors, type Offer, steps } from './intakeSteps.tsx'

const token = location.hash.slice(1)
const key = `aufnahme:${token.slice(0, 8)}`
const text = (e: unknown) => (e instanceof Error ? e.message : 'Das hat nicht geklappt.')

/** The form a new client opens with the link of the firm, without an account. */
export default function Intake() {
  const [offer, setOffer] = useState<Offer | null>(null)
  const [error, setError] = useState<string | null>(token ? null : 'Der Link ist unvollständig. Bitte öffnen Sie ihn noch einmal aus der Nachricht Ihrer Kanzlei.')
  const [done, setDone] = useState(false)
  useEffect(() => {
    document.title = 'Aufnahmebogen'
    if (token) api.clients.intakeOpen.call({ token }).then(setOffer, (e: Error) => setError(e.message))
  }, [])
  return (
    <main className="mx-auto flex min-h-dvh max-w-[600px] flex-col gap-4 px-4 pt-6 pb-16">
      {error ? <Callout tone="bad">{error}</Callout> : done ? (
        <div className="grid justify-items-center gap-2 py-16 text-center"><CheckCircle2 size={36} className="text-good" /><h1 className="text-xl font-semibold">Vielen Dank</h1><p className="text-muted">Ihre Angaben sind bei {offer!.firm.name}. Die Kanzlei meldet sich bei Ihnen. Sie können diese Seite schließen.</p></div>
      ) : offer ? <Wizard offer={offer} onDone={() => (sessionStorage.removeItem(key), setDone(true))} /> : <Spinner />}
    </main>
  )
}

function Wizard({ offer, onDone }: { offer: Offer; onDone: () => void }) {
  const [a, setA] = useState<Answers>(() => ({ ...emptyAnswers(offer), ...(JSON.parse(sessionStorage.getItem(key) ?? '{}') as Partial<Answers>) }))
  const [n, setN] = useState(0)
  const [errors, setErrors] = useState<Errors>({})
  // A reload or an incoming call must not cost the answers; they are gone when the tab closes.
  useEffect(() => sessionStorage.setItem(key, JSON.stringify(a)), [a])
  const list = steps(a)
  const step = list[n]
  const go = (to: number) => (setN(to), scrollTo(0, 0))
  const next = () => {
    const missing = step ? step.check(a) : {}
    setErrors(missing)
    if (Object.keys(missing).length === 0) go(n + 1)
  }
  /** Back to the page with the field the server did not like. */
  const wrong = (field: string, message: string) => {
    const at = list.findIndex((s) => s.fields.includes(field))
    if (at >= 0) (setErrors({ [field]: message }), go(at))
  }
  return (
    <>
      <header className="grid gap-2">
        <div><h1 className="text-xl font-semibold">Willkommen bei {offer.firm.name}</h1><p className="text-muted">{step ? step.title : 'Unterlagen und Abschicken'}, Schritt {n + 1} von {list.length + 1}</p></div>
        <Progress value={(n + 1) / (list.length + 1)} />
      </header>
      {n === 0 && offer.note && <Callout title="Nachricht der Kanzlei"><span className="whitespace-pre-wrap">{offer.note}</span></Callout>}
      {step ? (
        <form noValidate className="grid grid-cols-1 gap-4" onSubmit={(e) => (e.preventDefault(), next())}>
          {step.view(a, (patch) => setA((old) => ({ ...old, ...patch })), errors)}
          <div className="mt-2 flex gap-3">{n > 0 && <Button className="h-12!" onClick={() => go(n - 1)}>Zurück</Button>}<Button look="primary" type="submit" className="h-12! flex-1">Weiter</Button></div>
        </form>
      ) : <Finish offer={offer} answers={a} onBack={() => go(n - 1)} onWrong={wrong} onDone={onDone} />}
      <p className="mt-4 text-sm text-faint">Was Sie nicht wissen, lassen Sie frei. Ihre Angaben gehen verschlüsselt an {offer.firm.name}{offer.firm.phone ? `, Telefon ${offer.firm.phone}` : ''}, und dienen der Aufnahme als Mandant und den gesetzlichen Prüfpflichten.</p>
    </>
  )
}

const asBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve((reader.result as string).split(',')[1]!)
  reader.onerror = () => reject(new Error('Die Datei lässt sich nicht lesen.'))
  reader.readAsDataURL(file)
})

function Finish({ offer, answers: a, onBack, onWrong, onDone }: { offer: Offer; answers: Answers; onBack: () => void; onWrong: (field: string, message: string) => void; onDone: () => void }) {
  const [files, setFiles] = useState(offer.files)
  const [kind, setKind] = useState<FileKind>(a.legalForm === 'privat' ? 'assessment' : 'trade')
  const [truth, setTruth] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const guard = async (run: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    await run().catch((e: unknown) => (setError(text(e)), e instanceof ApiError && e.field && onWrong(e.field, e.message)))
    setBusy(false)
  }
  const add = async (list: File[]) => {
    for (const file of list) setFiles(await api.clients.intakeUpload.call({ token, kind, name: file.name, body: await asBase64(await lighter(file)) }))
  }
  return (
    <>
      <Card title="Ihre Angaben"><Facts items={[['Name', a.name], ['Rechtsform', legalForms[a.legalForm]], ['Anschrift', `${a.street}, ${a.zip} ${a.city}`], ['Personen', a.people.map((p) => p.name).join(', ')], ['IBAN', a.iban || 'fehlt noch'], ['Steuernummer', a.taxNumber || 'fehlt noch']]} /></Card>
      <Card title="Unterlagen">
        <p className="mb-3 text-muted">Fotos oder PDF. Hilfreich sind Gewerbeanmeldung, Gesellschaftsvertrag und ein Foto des Ausweises, Vorder- und Rückseite.</p>
        {files.length > 0 && <ul className="mb-3 divide-y divide-line">{files.map((f) => (
          <li key={f.id} className="flex items-center gap-2 py-1.5"><FileText size={16} className="shrink-0 text-muted" /><span className="min-w-0 flex-1 truncate">{fileKinds[f.kind]}: {f.name}</span><Button size="sm" look="quiet" icon={Trash2} aria-label={`${f.name} entfernen`} onClick={() => void guard(async () => setFiles(await api.clients.intakeRemove.call({ token, id: f.id })))} /></li>
        ))}</ul>}
        <Field label="Was laden Sie hoch?"><Select value={kind} onChange={(k: FileKind) => setKind(k)} options={fileKinds} /></Field>
        <div className="mt-3"><DropZone compact busy={busy} accept="image/*,application/pdf" onFiles={(list) => void guard(() => add(list))}>{busy ? 'Bitte warten' : 'Foto aufnehmen oder Datei wählen'}</DropZone></div>
      </Card>
      <Checkbox checked={truth} onChange={setTruth} label="Die Angaben sind vollständig und richtig. Änderungen teile ich der Kanzlei mit." />
      {error && <Callout tone="bad">{error}</Callout>}
      <div className="flex gap-3"><Button className="h-12!" onClick={onBack}>Zurück</Button><Button look="primary" className="h-12! flex-1" busy={busy} disabled={!truth} onClick={() => void guard(async () => (await api.clients.intakeSubmit.call({ token, form: { ...a, truth: true } }), onDone()))}>Abschicken</Button></div>
    </>
  )
}
