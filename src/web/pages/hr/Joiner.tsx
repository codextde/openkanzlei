import { type ReactNode, useEffect, useState } from 'react'
import { CheckCircle2, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, ApiError } from '../../api.ts'
import { Badge, Button, Callout, Card, Checkbox, Facts, Field, Progress, Spinner } from '../../kit/index.ts'
import { type Answers, emptyAnswers, type Offer, steps } from './joinerSteps.tsx'
import { SignaturePad } from './SignaturePad.tsx'

const token = location.hash.slice(1)
const key = `eintritt:${token.slice(0, 8)}`

/** The form a new employee opens with the link, without an account. */
export default function Joiner() {
  const [offer, setOffer] = useState<Offer | null>(null)
  const [error, setError] = useState<string | null>(token ? null : 'Der Link ist unvollständig. Bitte öffnen Sie ihn noch einmal aus der Nachricht Ihres Arbeitgebers.')
  const [done, setDone] = useState(false)
  useEffect(() => {
    document.title = 'Personalfragebogen'
    if (token) api.hr.joinerOpen.call({ token }).then(setOffer, (e: Error) => setError(e.message))
  }, [])
  return (
    <main className="min-h-dvh max-w-[560px] mx-auto px-4 pt-6 pb-16 flex flex-col gap-4">
      {error ? <Callout tone="bad">{error}</Callout> : done ? (
        <div className="py-16 text-center grid justify-items-center gap-2"><CheckCircle2 size={36} className="text-good" /><h1 className="text-xl font-semibold">Vielen Dank</h1><p className="text-muted">Ihre Angaben sind bei {offer!.employer}. Sie können diese Seite schließen, der Link gilt nicht mehr.</p></div>
      ) : offer ? <Wizard offer={offer} onDone={() => (sessionStorage.removeItem(key), setDone(true))} /> : <Spinner />}
    </main>
  )
}

function Wizard({ offer, onDone }: { offer: Offer; onDone: () => void }) {
  const [a, setA] = useState<Answers>(() => ({ ...emptyAnswers(offer), ...(JSON.parse(sessionStorage.getItem(key) ?? '{}') as Partial<Answers>) }))
  const [n, setN] = useState(0)
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({})
  // A reload or an incoming call must not cost the answers; they are gone when the tab closes.
  useEffect(() => sessionStorage.setItem(key, JSON.stringify(a)), [a])
  const list = steps(offer)
  const step = list[n]
  const next = () => {
    const missing = step ? step.check(a) : {}
    setErrors(missing)
    if (Object.keys(missing).length === 0) (setN(n + 1), scrollTo(0, 0))
  }
  return (
    <>
      <header className="grid grid-cols-1 gap-2">
        <div><h1 className="text-xl font-semibold">Willkommen bei {offer.employer}</h1><p className="text-muted">{step ? `${step.title}, Schritt ${n + 1} von ${list.length + 1}` : 'Prüfen und unterschreiben'}</p></div>
        <Progress value={(n + 1) / (list.length + 1)} />
      </header>
      {n === 0 && <Card><Facts items={[['Beschäftigung', offer.offer.kindLabel], ['Tätigkeit', offer.offer.jobTitle], ['Beginn', formatDate(offer.offer.start)], ['Befristet bis', offer.offer.limitedUntil && formatDate(offer.offer.limitedUntil)], ['Vergütung', offer.offer.salary ? `${formatEuro(offer.offer.salary)} brutto je ${offer.offer.payKind === 'hourly' ? 'Stunde' : 'Monat'}` : null], ['Stunden je Woche', offer.offer.week.reduce((x, h) => x + h, 0).toLocaleString('de-DE')], ['Urlaub', `${offer.offer.vacationDays.toLocaleString('de-DE')} Tage im Jahr`]]} /></Card>}
      {step ? (
        <form noValidate className="grid grid-cols-1 gap-4" onSubmit={(e) => (e.preventDefault(), next())}>
          {step.view(a, (patch) => setA({ ...a, ...patch }), errors)}
          <Nav back={n > 0 ? () => setN(n - 1) : undefined}><Button look="primary" type="submit" className="h-12! flex-1">Weiter</Button></Nav>
        </form>
      ) : <Sign offer={offer} answers={a} onBack={() => setN(n - 1)} onJump={setN} onDone={onDone} />}
      <p className="text-sm text-faint mt-4">Ihre Angaben gehen verschlüsselt an {offer.employer} und dienen nur der Lohnabrechnung und den Meldungen an Finanzamt und Sozialversicherung.</p>
    </>
  )
}
const Nav = ({ back, children }: { back?: () => void; children: ReactNode }) => <div className="flex gap-3 mt-2">{back && <Button className="h-12!" onClick={back}>Zurück</Button>}{children}</div>

/** Shrinks a photo from the phone before it is sent. */
async function toUpload(file: File): Promise<{ name: string; body: string }> {
  let blob: Blob = file
  if (file.type.startsWith('image/')) {
    const picture = await createImageBitmap(file)
    const scale = Math.min(1, 2000 / Math.max(picture.width, picture.height))
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) })
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
    blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b ?? file), 'image/jpeg', 0.85))
  }
  const url = await new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.readAsDataURL(blob)
  })
  return { name: blob === file ? file.name : file.name.replace(/\.\w+$/, '.jpg'), body: url.split(',')[1]! }
}

function Sign({ offer, answers: a, onBack, onJump, onDone }: { offer: Offer; answers: Answers; onBack: () => void; onJump: (step: number) => void; onDone: () => void }) {
  const [files, setFiles] = useState(offer.uploads)
  const [truth, setTruth] = useState(false)
  const [signature, setSignature] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const guard = async (run: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    await run().catch((e) => {
      setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.')
      const wrong = e instanceof ApiError && steps(offer).findIndex((s) => s.fields.includes(e.field ?? ''))
      if (typeof wrong === 'number' && wrong >= 0) onJump(wrong)
    })
    setBusy(false)
  }
  const minijob = offer.offer.kind === 'minijob'
  return (
    <div className="grid grid-cols-1 gap-4">
      <Card title="Ihre Angaben"><Facts items={[['Name', `${a.firstName} ${a.lastName}`], ['Geboren', a.birthDate && formatDate(a.birthDate)], ['Anschrift', `${a.street}, ${a.zip} ${a.city}`], ['Steuer-ID', a.taxId || 'fehlt noch'], ['Rentenversicherungsnummer', a.svNumber || 'fehlt noch'], ['Krankenversicherung', a.insurance === 'private' ? 'privat' : offer.insurers.find((i) => i.id === a.insurer)?.name], ['IBAN', a.iban || 'fehlt noch'], ['Rentenversicherung', minijob ? (a.pensionOptOut ? 'Befreiung beantragt' : 'pflichtversichert') : null]]} /></Card>
      <Card title="Unterlagen (freiwillig)">
        <p className="text-muted mb-2">Fotos oder PDF, zum Beispiel Krankenkassenkarte, Sozialversicherungsausweis, Arbeitserlaubnis, Immatrikulation.</p>
        {files.map((name, i) => <div key={name + i} className="flex items-center justify-between gap-2"><Badge tone="good">{name}</Badge><Button size="sm" look="quiet" icon={Trash2} aria-label={`${name} entfernen`} onClick={() => void guard(async () => setFiles(await api.hr.joinerRemoveUpload.call({ token, index: i })))} /></div>)}
        <label className="mt-2 flex justify-center items-center h-11 rounded-lg border border-dashed border-line-strong text-muted cursor-pointer">{busy ? 'Bitte warten' : 'Foto aufnehmen oder Datei wählen'}<input type="file" hidden accept="image/jpeg,image/png,application/pdf" disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void guard(async () => setFiles(await api.hr.joinerUpload.call({ token, ...(await toUpload(file)) }))) }} /></label>
      </Card>
      <Card title="Unterschrift">
        <Checkbox checked={truth} onChange={setTruth} label="Die Angaben sind vollständig und richtig. Änderungen, vor allem weitere Beschäftigungen, melde ich sofort." />
        {minijob && a.pensionOptOut && <p className="text-sm text-muted my-2">Mit der Unterschrift beantragen Sie auch die Befreiung von der Rentenversicherungspflicht.</p>}
        <Field label="Hier unterschreiben"><SignaturePad onChange={setSignature} /></Field>
      </Card>
      {error && <Callout tone="bad">{error}</Callout>}
      <Nav back={onBack}><Button look="primary" className="h-12! flex-1" busy={busy} disabled={!truth || !signature} onClick={() => void guard(async () => (await api.hr.joinerSubmit.call({ token, form: { ...a, birthDate: a.birthDate!, truth: true, taxId: a.taxId || null, svNumber: a.svNumber || null, insurer: a.insurance === 'private' ? null : a.insurer || null, children: a.children.map((c) => ({ ...c, birthDate: c.birthDate! })) }, signature: signature! }), onDone()))}>Unterschreiben und abschicken</Button></Nav>
    </div>
  )
}
