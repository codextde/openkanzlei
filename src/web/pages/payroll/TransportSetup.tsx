import { type ReactNode, useState } from 'react'
import { Download, ExternalLink } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, ApiError, type Out, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, confirm, Dialog, DropZone, Facts, Field, Fields, Form, NumberInput, Select, Switch, Table, TextInput, toast } from '../../kit/index.ts'
import { file } from './parts.tsx'
import type { Transport as State } from './Transport.tsx'

/** Everything sending needs once: certificate, release, lists of the trust centre, numbers, and what the ITSG gives the program. */
const External = ({ href, children }: { href: string; children: ReactNode }) => <a className="inline-flex items-center gap-1 text-accent" href={href} target="_blank" rel="noreferrer">{children}<ExternalLink size={13} /></a>
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="flex flex-col gap-3"><h3 className="font-medium">{title}</h3>{children}</section>

export function TransportSetup({ s, onClose }: { s: State; onClose: () => void }) {
  const client = useClient()
  const [v, setV] = useState(s.settings)
  const [busy, setBusy] = useState(false)
  const save = api.payroll.saveSvTransport.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const take = async (path: string, files: File[], done: string) => {
    setBusy(true)
    try {
      await upload(`payroll/${client.id}/import/${path}`, files.slice(0, 1))
      toast(done)
    } catch (error) {
      toast(error instanceof ApiError ? error.message : 'Das hat nicht geklappt.', 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open size="lg" onClose={onClose} title="Senden einrichten" hint={`Absender ${s.sender}, ${s.ofFirm ? 'die Kanzlei' : 'der Mandant selbst'}`} footer={<><Button onClick={onClose}>{s.admin ? 'Abbrechen' : 'Schließen'}</Button>{s.admin && <Button look="primary" type="submit" form="sv-transport" busy={save.isPending}>Speichern</Button>}</>}>
      <div className="flex flex-col gap-7">
        <Part title={`Zertifikat des Absenders ${s.sender}`}><Certificate s={s} busy={busy} onAnswer={(f) => void take('sv-certificate', f, 'Das Zertifikat ist hinterlegt.')} /></Part>
        {s.ofFirm && <Part title="Freigabe dieses Mandanten"><Release s={s} /></Part>}
        <Part title="Liste der Annahmestellen">
          <p className="text-muted">Jede Datei wird für ihre Annahmestelle verschlüsselt. Die Zertifikate dafür veröffentlicht das Trust Center in einer Liste, meist einmal im Jahr neu. <External href={s.links.receivers}>annahme-rsa4096.agv laden</External></p>
          {s.offices && <p>{`${s.offices.count} Annahmestellen, eingelesen am ${formatDate(s.offices.at.slice(0, 10))}, gültig bis ${formatDate(s.offices.until)}.`}</p>}
          {s.admin && <DropZone compact multiple={false} busy={busy} onFiles={(f) => void take('sv-offices', f, 'Die Liste ist eingelesen.')}>Liste hierher ziehen oder auswählen</DropZone>}
        </Part>
        <Part title="Sperrliste">
          <p className="text-muted">Das Trust Center veröffentlicht jede Woche, welche Zertifikate gesperrt sind. Mit der Liste nimmt OpenKanzlei von ihnen nichts mehr an und verschlüsselt nichts für sie. <External href={s.links.revoked}>sperrliste-ag-rsa4096.crl laden</External></p>
          <p>{s.revoked ? `Stand ${formatDate(s.revoked.from)}, die nächste erscheint spätestens am ${formatDate(s.revoked.to)}.` : 'Noch nicht eingelesen, Sperrungen bleiben unbemerkt.'}</p>
          {s.admin && s.offices && <DropZone compact multiple={false} busy={busy} onFiles={(f) => void take('sv-revoked', f, 'Die Sperrliste ist eingelesen.')}>Sperrliste hierher ziehen oder auswählen</DropZone>}
        </Part>
        {s.admin && <Numbers s={s} />}
        {s.admin ? (
          <Form id="sv-transport" className="flex flex-col gap-7" onSubmit={() => save.mutate(v)}>
            <Part title="Zulassung der ITSG">
              <p className="text-muted">Nach bestandener Systemprüfung vergibt die ITSG diese beiden Nummern für das Programm. OpenKanzlei hat sie noch nicht, die Felder bleiben deshalb leer. Ohne sie wird nichts gesendet.</p>
              <Fields>
                <Field label="Produktnummer" hint="Sieben Zeichen, PROD-ID"><TextInput value={v.product} onChange={(product) => setV({ ...v, product })} maxLength={7} /></Field>
                <Field label="Modifikationsnummer" hint="Acht Zeichen, MOD-ID"><TextInput value={v.modification} onChange={(modification) => setV({ ...v, modification })} maxLength={8} /></Field>
                <Field label="Softwarenummer der SOKA-BAU" hint="Nur für Baubetriebe, zum Beispiel S1234567"><TextInput value={v.fund ?? ''} onChange={(fund) => setV({ ...v, fund })} maxLength={10} /></Field>
              </Fields>
            </Part>
            <Part title="Server">
              <Switch checked={v.test} onChange={(test) => setV({ ...v, test })} label="Testbetrieb" hint="Dateien tragen die Kennung für Testdaten und gelten nicht als abgegeben." />
              <Fields>
                {(['gkv', 'dsrv'] as const).map((key) => <Field key={key} label={s.servers[key].name} hint="Leer: veröffentlichte Adresse"><TextInput value={v[key]} onChange={(url) => setV({ ...v, [key]: url })} placeholder={s.servers[key][v.test ? 'test' : 'live']} maxLength={300} /></Field>)}
              </Fields>
            </Part>
          </Form>
        ) : <p className="text-muted">Zulassung, Annahmestellen und Server ändert ein Administrator.</p>}
      </div>
    </Dialog>
  )
}

function Certificate({ s, busy, onAnswer }: { s: State; busy: boolean; onAnswer: (files: File[]) => void }) {
  const client = useClient()
  const [v, setV] = useState({ firm: s.proposal.firm, person: s.proposal.person })
  const create = api.payroll.createSvRequest.useMutation({ success: 'Der Antrag ist erzeugt.' })
  const discard = api.payroll.discardSvRequest.useMutation({ success: 'Der Antrag ist verworfen.' })
  const c = s.certificate
  const r = s.request
  return (
    <>
      <p className="text-muted">Das Trust Center der ITSG bestätigt, wer sendet. OpenKanzlei erzeugt den Schlüssel und den Antrag, der geheime Schlüssel bleibt verschlüsselt auf diesem Server. Den Antrag laden Sie im Portal des Trust Centers hoch. <External href={s.links.request}>Zertifikat beantragen</External></p>
      {c && <p>{`${c.firm}, ${c.person}, gültig vom ${formatDate(c.from)} bis ${formatDate(c.to)}.`}</p>}
      {!s.manage && <p className="text-muted">Das Zertifikat der Kanzlei verwaltet ein Administrator.</p>}
      {s.manage && r && (
        <>
          <Facts items={[['Antrag vom', formatDate(r.on)], ['Unternehmen', r.firm], ['Ansprechpartner', r.person], ['Hashcode', <span key="h" className="font-mono text-sm break-all">{r.hash}</span>]]} />
          <div className="flex flex-wrap gap-2">
            <Button icon={Download} href={file(client.id, `sv-request/${r.id}`)}>Antrag (p10)</Button>
            <Button icon={Download} href={file(client.id, `sv-request/${r.id}/hash`)}>Hashcode (PDF)</Button>
            <Button look="quiet" busy={discard.isPending} onClick={async () => (await confirm({ title: 'Antrag verwerfen?', text: 'Der Schlüssel wird gelöscht. Ein Zertifikat, das noch zu diesem Antrag kommt, ist dann nutzlos.', action: 'Verwerfen', danger: true })) && discard.mutate({ clientId: client.id, id: r.id })}>Verwerfen</Button>
          </div>
          <DropZone compact multiple={false} busy={busy} onFiles={onAnswer}>Antwort des Trust Centers (p7c) hierher ziehen oder auswählen</DropZone>
        </>
      )}
      {s.manage && !r && (
        <Form className="flex flex-col gap-3" onSubmit={() => create.mutate({ clientId: client.id, ...v })}>
          <Fields>
            <Field label="Unternehmen" hint="Umlaute werden ersetzt, das Trust Center nimmt sie nicht an"><TextInput value={v.firm} onChange={(firm) => setV({ ...v, firm })} maxLength={64} /></Field>
            <Field label="Ansprechpartner"><TextInput value={v.person} onChange={(person) => setV({ ...v, person })} maxLength={64} /></Field>
          </Fields>
          <Button type="submit" className="self-start" busy={create.isPending}>{c ? 'Neuen Antrag erzeugen' : 'Antrag erzeugen'}</Button>
        </Form>
      )}
    </>
  )
}

/** The certificate of the firm speaks for a client only with this. */
function Release({ s }: { s: State }) {
  const client = useClient()
  const change = api.payroll.releaseSvClient.useMutation({ success: 'Gespeichert' })
  return (
    <>
      <p className="text-muted">Das Zertifikat der Kanzlei spricht nur für Mandanten, die ein Administrator freigegeben hat. Die Freigabe gilt für die Nummern, die hier stehen. Ändert sich eine davon oder kommt eine dazu, endet sie.</p>
      <p>{s.numbers.length ? `Nummern des Mandanten: ${s.numbers.join(', ')}` : 'Der Mandant hat noch keine Nummer.'}</p>
      <div className="flex flex-wrap items-center gap-3">
        <span>{s.release ? `Freigegeben am ${formatDate(s.release.on)}.` : 'Nicht freigegeben.'}</span>
        {s.manage && <Button busy={change.isPending} onClick={() => change.mutate({ clientId: client.id, on: !s.release })}>{s.release ? 'Freigabe zurücknehmen' : 'Mandanten freigeben'}</Button>}
      </div>
    </>
  )
}

type Chain = Pick<Out<'payroll', 'svNumbers'>['list'][number], 'sender' | 'receiver' | 'clientId' | 'number' | 'title' | 'receiverName' | 'client'> & { procedure: Out<'payroll', 'svNumbers'>['procedures'][number]['value'] }
const keyOf = (n: Chain) => [n.sender, n.procedure, n.receiver, n.clientId].join(' ')
/** The last number of every row of files. After a backup was brought back somebody has to say what they are. */
function Numbers({ s }: { s: State }) {
  const client = useClient()
  const { data } = api.payroll.svNumbers.use({})
  const [changed, setChanged] = useState<Record<string, number | null>>({})
  const [more, setMore] = useState<Chain[]>([])
  const [next, setNext] = useState<{ procedure: Chain['procedure']; receiver: string } | null>(null)
  const save = api.payroll.confirmSvNumbers.useMutation({ success: 'Die Nummern sind bestätigt.', onSuccess: () => { setChanged({}); setMore([]) } })
  if (!data) return null
  const list = [...(data.list as Chain[]), ...more]
  const confirmed = async () => {
    const next = list.map((n) => ({ sender: n.sender, procedure: n.procedure, receiver: n.receiver, clientId: n.clientId, number: changed[keyOf(n)] ?? n.number }))
    const lower = next.some((n, i) => n.number < list[i]!.number)
    if (!lower || (await confirm({ title: 'Nummer verringern?', text: 'Die Annahmestelle lehnt eine Datei ab, deren Nummer sie schon kennt. Verringern Sie nur, wenn die Nummer hier falsch ist.', action: 'Verringern', danger: true }))) save.mutate({ list: next, lower })
  }
  const add = () => {
    const p = data.procedures.find((x) => x.value === next?.procedure)
    if (!next || !p) return
    const row: Chain = { sender: s.sender, procedure: next.procedure, receiver: next.receiver, clientId: p.audit ? client.id : null, number: 0, title: p.label, receiverName: `Annahmestelle ${next.receiver}`, client: p.audit ? client.name : null }
    if (!list.some((n) => keyOf(n) === keyOf(row))) setMore([...more, row])
    setNext(null)
  }
  return (
    <Part title="Dateinummern">
      {s.backup && <Callout tone="warn" title="Bitte bestätigen">{`Diese Daten stammen aus der Sicherung vom ${formatDate(s.backup)}. Was danach hinausging, steht hier nicht. Bitte für jede Zeile die Nummer der letzten gesendeten Datei eintragen und fehlende Zeilen hinzufügen. Bis dahin geht keine echte Datei hinaus.`}</Callout>}
      <p className="text-muted">Jede Annahmestelle erwartet die Dateien eines Absenders ohne Lücke gezählt. Hat vorher ein anderes Programm gesendet, tragen Sie hier die letzte Nummer ein.</p>
      {list.length > 0 && (
        <Table rows={list} rowKey={keyOf} columns={[
          { key: 'title', label: 'Dateien', render: (n) => <><div>{n.title}</div><div className="text-sm text-muted">{[n.receiverName, n.client, `Absender ${n.sender}`].filter(Boolean).join(', ')}</div></> },
          { key: 'number', label: 'Letzte Nummer', width: 150, sortable: false, render: (n) => <NumberInput aria-label={`Letzte Nummer, ${n.title} an ${n.receiverName}`} value={keyOf(n) in changed ? changed[keyOf(n)] : n.number} digits={0} min={n.clientId === null ? 0 : n.number} max={999_999} onChange={(v) => setChanged({ ...changed, [keyOf(n)]: v })} /> },
        ]} />
      )}
      {next && (
        <Form className="flex flex-col gap-3" onSubmit={add}>
          <Fields>
            <Field label="Verfahren"><Select value={next.procedure} onChange={(procedure) => setNext({ ...next, procedure })} options={data.procedures} /></Field>
            <Field label="Betriebsnummer der Annahmestelle"><TextInput value={next.receiver} inputMode="numeric" pattern="\d{8}" required maxLength={8} onChange={(receiver) => setNext({ ...next, receiver: receiver.replace(/\s/g, '') })} /></Field>
          </Fields>
          <Button type="submit" className="self-start">Hinzufügen</Button>
        </Form>
      )}
      <div className="flex flex-wrap gap-2">
        {!next && <Button onClick={() => setNext({ procedure: 'notices', receiver: '' })}>Zeile hinzufügen</Button>}
        {(s.backup || more.length > 0 || Object.keys(changed).length > 0) && <Button busy={save.isPending} onClick={() => void confirmed()}>Nummern bestätigen</Button>}
      </div>
    </Part>
  )
}
