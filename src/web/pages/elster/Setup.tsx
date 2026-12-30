import { CheckCircle2, Circle, ExternalLink } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api, ApiError, type Out, queryClient, upload } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, Dialog, DropZone, Field, Form, Page, Spinner, Switch, TextInput, toast } from '../../kit/index.ts'

type State = Out<'elster', 'setup'>
const External = ({ href, children }: { href: string; children: ReactNode }) => <a className="inline-flex items-center gap-1 text-accent" href={href} target="_blank" rel="noreferrer">{children}<ExternalLink size={13} /></a>

/** What is needed to send, what is there, and what works without it. */
export default function Setup() {
  const admin = useMe().role === 'admin'
  const { data: s } = api.elster.setup.use()
  const [pin, setPin] = useState('')
  const testSend = api.elster.testSend.useMutation({ onSuccess: (r) => toast(r.text, r.ok ? 'plain' : 'bad') })
  const save = api.elster.saveSetup.useMutation()
  if (!s) return <Page title="ELSTER"><Spinner /></Page>
  return (
    <Page narrow title="ELSTER" hint="Direkt aus OpenKanzlei an die Finanzverwaltung senden" actions={<Button href="/uebermittlungen">Übermittlungen</Button>}>
      {s.ready ? (
        <Callout tone="good" title="Eingerichtet">{s.test ? 'Der Testbetrieb ist eingeschaltet: Alles geht als Testfall hinaus und gilt nicht als abgegeben.' : 'Meldungen lassen sich direkt senden.'}</Callout>
      ) : (
        <Callout title={`Zum Senden fehlt noch: ${s.missing.join(', ')}`}>Bis dahin geht alles auch ohne: OpenKanzlei rechnet und prüft die Meldungen, Sie geben die Zahlen in Mein ELSTER ein oder laden die Datei im Portal hoch und vermerken Ticket und Protokoll unter „Übermittlungen“.</Callout>
      )}
      <Library s={s} admin={admin} />
      <Manufacturer s={s} admin={admin} />
      <Certificate s={s} admin={admin} />
      <Privacy s={s} admin={admin} />
      {admin && (
        <Card title="Testen">
          <div className="grid gap-4">
            <Switch checked={s.test} disabled={save.isPending} onChange={(test) => save.mutate({ test })} label="Testbetrieb" hint="Alle Meldungen tragen den Testmerker. Die Finanzverwaltung nimmt sie an und wirft sie weg; bei uns gelten sie nicht als abgegeben." />
            <Form className="flex flex-wrap items-end gap-3" onSubmit={() => testSend.mutate({ pin: pin || undefined })}>
              {!s.certificate?.pinStored && <Field label="PIN des Zertifikats" className="w-52"><TextInput type="password" autoComplete="off" value={pin} onChange={setPin} disabled={!s.ready} /></Field>}
              <Button type="submit" look={s.ready ? 'primary' : 'plain'} disabled={!s.ready} busy={testSend.isPending}>Testfall senden</Button>
              <p className="text-muted basis-full">Sendet eine erfundene Voranmeldung mit einer amtlichen Test-Steuernummer. {s.ready ? '' : 'Geht, sobald oben alles eingerichtet ist.'}</p>
            </Form>
          </div>
        </Card>
      )}
      {!admin && <p className="text-muted">Ändern kann diese Angaben nur die Administration.</p>}
    </Page>
  )
}

const Step = ({ done, title, state, children, actions }: { done: boolean; title: string; state?: ReactNode; children: ReactNode; actions?: ReactNode }) => (
  <Card title={<span className="flex items-center gap-2">{done ? <CheckCircle2 size={18} className="text-good" /> : <Circle size={18} className="text-faint" />}{title}</span>} actions={state ?? actions}>
    <div className="grid gap-3 md:pl-[26px]">{children}</div>
  </Card>
)

function Library({ s, admin }: { s: State; admin: boolean }) {
  const [path, setPath] = useState(s.library.path ?? '')
  const test = api.elster.testLibrary.useMutation({ success: (v) => `ERiC ${v} ist geladen.` })
  const save = api.elster.saveSetup.useMutation({ onSuccess: () => test.mutate({}) })
  return (
    <Step done={s.library.found && !s.library.old} title="ERiC-Bibliothek" state={s.library.version && <Badge tone={s.library.old ? 'warn' : 'good'}>{`Version ${s.library.version}`}</Badge>}>
      <p className="text-muted">ERiC ist das Programm der Finanzverwaltung, das jede Meldung prüft, verschlüsselt und sendet. Es darf nicht mit OpenKanzlei verteilt werden. Wer es betreibt, meldet sich als Entwickler an, lädt das Paket für den eigenen Server und entpackt es dort. <External href={s.links.developer}>Entwicklerbereich von ELSTER</External></p>
      {!s.library.supported && <Callout tone="warn">Für Linux auf ARM-Prozessoren gibt es keine ERiC-Bibliothek. Nötig ist ein Server mit x86-Prozessor.</Callout>}
      {s.library.old && <Callout tone="warn">Diese Version nimmt die Finanzverwaltung nicht mehr lange an. Bitte die aktuelle laden.</Callout>}
      {admin && (s.library.fixed ? <p>Der Ordner ist auf dem Server mit OPENKANZLEI_ERIC festgelegt.</p> : (
        <Form className="flex flex-wrap items-end gap-3" onSubmit={() => save.mutate({ path })}>
          <Field label="Ordner auf dem Server" hint={`Darin liegt ${s.library.name}.`} className="flex-1 min-w-64"><TextInput value={path} onChange={setPath} placeholder="/opt/eric/lib" /></Field>
          <Button type="submit" className="mb-6" busy={save.isPending || test.isPending}>Speichern und laden</Button>
        </Form>
      ))}
    </Step>
  )
}

function Manufacturer({ s, admin }: { s: State; admin: boolean }) {
  const [id, setId] = useState(s.manufacturerId)
  const save = api.elster.saveSetup.useMutation({ success: 'Gespeichert.' })
  return (
    <Step done={/^\d{5}$/.test(s.manufacturerId)} title="HerstellerID">
      <p className="text-muted">Fünf Ziffern, die ELSTER bei der Anmeldung als Entwickler vergibt. Sie stehen in jeder Meldung. Eine gemeinsame Nummer für alle Installationen gibt es nicht, weil jede Kanzlei ihre eigene Software betreibt.</p>
      {admin && (
        <Form className="flex items-end gap-3" onSubmit={() => save.mutate({ manufacturerId: id })}>
          <Field label="HerstellerID" className="w-36"><TextInput inputMode="numeric" maxLength={5} value={id} onChange={setId} placeholder="00000" /></Field>
          <Button type="submit" disabled={id === s.manufacturerId} busy={save.isPending}>Speichern</Button>
        </Form>
      )}
    </Step>
  )
}

function Certificate({ s, admin }: { s: State; admin: boolean }) {
  const [open, setOpen] = useState(false)
  const remove = api.elster.removeCertificate.useMutation({ success: 'Das Zertifikat ist entfernt.' })
  const c = s.certificate
  const drop = async () => (await confirm({ title: 'Zertifikat entfernen?', text: 'Senden geht danach erst wieder mit einem neuen Zertifikat.', action: 'Entfernen', danger: true })) && remove.mutate({})
  return (
    <Step done={Boolean(c)} title="Zertifikat">
      <p className="text-muted">Die Datei mit der Endung .pfx aus Mein ELSTER, am besten das Organisationszertifikat der Kanzlei. Damit unterschreibt die Kanzlei für alle Mandanten. <External href={s.links.register}>Bei Mein ELSTER registrieren</External></p>
      {c && <p>{c.name}{c.info ? `, ${c.info}` : ''}. {c.pinStored ? 'Die PIN ist verschlüsselt hinterlegt.' : 'Die PIN wird bei jedem Senden erfragt.'}</p>}
      {admin && <div className="flex gap-2"><Button onClick={() => setOpen(true)}>{c ? 'Zertifikat ersetzen' : 'Zertifikat hinterlegen'}</Button>{c && <Button look="danger" onClick={() => void drop()}>Entfernen</Button>}</div>}
      {open && <CertificateDialog onClose={() => setOpen(false)} />}
    </Step>
  )
}

function CertificateDialog({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [path, setPath] = useState('')
  const [pin, setPin] = useState('')
  const [keepPin, setKeepPin] = useState(false)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try {
      if (file) await upload('/elster/certificate', [file], { pin, keepPin: keepPin ? '1' : '0' })
      else await api.elster.certificatePath.call({ path, pin, keepPin })
      void queryClient.invalidateQueries()
      toast('Das Zertifikat ist hinterlegt.')
      onClose()
    } catch (error) {
      toast(error instanceof ApiError ? error.message : 'Das hat nicht geklappt.', 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onClose={onClose} title="Zertifikat hinterlegen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="certificate" disabled={!file && !path} busy={busy}>Hinterlegen</Button></>}>
      <Form id="certificate" className="grid gap-4" onSubmit={() => void save()}>
        <DropZone compact multiple={false} accept=".pfx,.p12" onFiles={(f) => setFile(f[0] ?? null)}>{file ? file.name : '.pfx-Datei hierher ziehen oder auswählen'}</DropZone>
        {!file && <Field label="Oder Pfad auf dem Server" hint="Dann wird die Datei nicht kopiert."><TextInput value={path} onChange={setPath} placeholder="/etc/openkanzlei/kanzlei.pfx" /></Field>}
        <Field label="PIN" hint="Wird sofort geprüft, wenn ERiC eingerichtet ist."><TextInput type="password" autoComplete="off" value={pin} onChange={setPin} /></Field>
        <Checkbox checked={keepPin} onChange={setKeepPin} label="PIN verschlüsselt speichern, damit mehrere Meldungen in einem Zug gehen" />
      </Form>
    </Dialog>
  )
}

function Privacy({ s, admin }: { s: State; admin: boolean }) {
  const accept = api.elster.acceptPrivacy.useMutation({ success: 'Bestätigt.' })
  return (
    <Step done={Boolean(s.privacy)} title="Datenschutzhinweise">
      <p className="text-muted">Vor der ersten Übermittlung muss jemand die Hinweise der Finanzverwaltung zur Verarbeitung der Daten zur Kenntnis nehmen. <External href={s.links.privacy}>Datenschutzhinweise lesen</External></p>
      {s.privacy ? <p>Zur Kenntnis genommen von {s.privacy.by} am {formatDate(s.privacy.at)}.</p> : admin && <Button className="justify-self-start" busy={accept.isPending} onClick={() => accept.mutate({})}>Zur Kenntnis genommen</Button>}
    </Step>
  )
}
