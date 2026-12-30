import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Download } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, DropZone, Facts, Field, Form, NumberInput, Progress, Spinner, Table } from '../../kit/index.ts'
import { fileSize, when } from '../portal/parts.tsx'
import { describeCounts } from './clientCounts.ts'

type Preview = Out<'system', 'importPreview'>
type Step = { at: 'choose' } | { at: 'upload'; sent: number; size: number } | { at: 'check' } | { at: 'preview'; id: string; preview: Preview } | { at: 'done'; client: Out<'system', 'importClient'> }

/** Sends the files piece by piece: an export can be larger than any single request may be. */
async function send(files: File[], onSent: (bytes: number) => void, stopped: () => boolean): Promise<string> {
  const { id, piece } = await api.system.importStart.call({ files: files.map((f) => ({ name: f.name, size: f.size })) })
  let sent = 0
  for (const [n, file] of files.entries()) {
    for (let at = 0; at < file.size; at += piece) {
      if (stopped()) return id
      const part = file.slice(at, at + piece)
      const response = await fetch(`/api/system/import/${id}/${n}?at=${at}`, { method: 'POST', credentials: 'same-origin', body: part }).catch(() => null)
      if (!response?.ok) throw new Error(((await response?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Die Übertragung ist abgebrochen. Bitte noch einmal versuchen.')
      onSent((sent += part.size))
    }
  }
  return id
}

/** Reads the full export of a client from another installation. */
export function ImportClient() {
  const [step, setStep] = useState<Step>({ at: 'choose' })
  const [error, setError] = useState('')
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => void (gone.current = true)
  }, [])
  const start = async (files: File[]) => {
    setError('')
    const size = files.reduce((n, f) => n + f.size, 0)
    setStep({ at: 'upload', sent: 0, size })
    try {
      const id = await send(files.toSorted((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true })), (sent) => setStep({ at: 'upload', sent, size }), () => gone.current)
      if (gone.current) return void api.system.importCancel.call({ id })
      setStep({ at: 'check' })
      setStep({ at: 'preview', id, preview: await api.system.importPreview.call({ id }) })
    } catch (e) {
      setError((e as Error).message)
      setStep({ at: 'choose' })
    }
  }
  if (step.at === 'preview') return <Confirm id={step.id} preview={step.preview} onCancel={() => (void api.system.importCancel.call({ id: step.id }), setStep({ at: 'choose' }))} onDone={(client) => setStep({ at: 'done', client })} />
  if (step.at === 'done') return <Done client={step.client} onAgain={() => setStep({ at: 'choose' })} />
  return (
    <Card title="Mandant einlesen">
      <div className="grid gap-4">
        <p className="max-w-[70ch] text-muted">Übernimmt einen Mandanten aus einer anderen Installation von OpenKanzlei, zum Beispiel nach einem Kanzleiwechsel. Dafür genügt der Datenauszug, den der Mandant in seinem Portal herunterlädt. Vollständig, auch mit Notizen und Fristen, ist der Auszug der anderen Kanzlei unter Datenschutz. Besteht er aus mehreren Teilen, wählen Sie bitte alle zusammen aus.</p>
        {error && <Callout tone="bad" title="Das ließ sich nicht einlesen">{error}</Callout>}
        {step.at === 'choose' && <DropZone accept=".zip,application/zip" onFiles={(files) => void start(files)}>ZIP hierher ziehen oder auswählen</DropZone>}
        {step.at === 'upload' && <div className="grid gap-2 py-6"><Progress value={step.sent / step.size} /><p className="text-sm text-muted" role="status">{fileSize(step.sent)} von {fileSize(step.size)} übertragen</p></div>}
        {step.at === 'check' && <Spinner label="Der Auszug wird geprüft und zur Probe eingelesen" />}
      </div>
    </Card>
  )
}

function Confirm({ id, preview: p, onCancel, onDone }: { id: string; preview: Preview; onCancel: () => void; onDone: (client: Out<'system', 'importClient'>) => void }) {
  const [number, setNumber] = useState<number | null>(p.number)
  const [error, setError] = useState<{ field?: string; text: string }>()
  const read = api.system.importClient.useMutation({ onSuccess: onDone, onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const missing = p.missingParts.length > 0
  const own = p.by === 'client'
  return (
    <>
      <Card title={p.name}>
        <div className="grid gap-6">
          <Facts columns={2} items={[
            [own ? 'Bisherige Kanzlei' : 'Kanzlei', p.firm], ['Heruntergeladen von', own ? 'Mandant, im Portal' : 'Kanzlei'], ['Auszug vom', when(p.createdAt, true)], ['Nummer dort', p.before], ['Version dort', p.program],
            ...describeCounts(p.counts), ['Umfang der Dateien', fileSize(p.size)],
            ['Prüfzahl', <span key="check" className="tabular-nums whitespace-nowrap">{p.check}</span>],
          ]} />
          <p className="text-sm text-muted max-w-[70ch]">{own ? 'Dieselbe Prüfzahl zeigt das Portal der bisherigen Kanzlei in den Stammdaten beim Datenauszug. Lassen Sie sie sich vom Mandanten dort zeigen.' : 'Die Prüfzahl steht auch im Protokoll der anderen Kanzlei, beim Herunterladen des Auszugs.'} Stimmt sie überein, hat unterwegs niemand etwas verändert.</p>
        </div>
      </Card>
      {p.years.length > 0 && (
        <Card title="Wirtschaftsjahre" flush>
          <Table rows={p.years} rowKey={(y) => y.name} columns={[
            { key: 'name', label: 'Jahr' }, { key: 'entries', label: 'Buchungen', type: 'number', width: 120 }, { key: 'locked', label: 'Festgeschrieben', type: 'number', width: 140 },
            { key: 'closed', label: 'Stand', width: 140, wide: true, render: (y) => (y.closed ? <Badge>abgeschlossen</Badge> : <Badge tone="accent">offen</Badge>) },
          ]} />
        </Card>
      )}
      <Card title="Das kommt nicht mit">
        <ul className="list-disc pl-5 grid gap-1">
          <li>Personen und ihre Rechte, Passwörter, Zugänge zu Banken und Postfächern, offene Links</li>
          {p.left.filter((l) => !/^(Personen|Zugangsdaten|Offene Einladungen)/.test(l.reason)).map((l) => <li key={l.reason}>{l.reason}{l.rows !== null && <span className="text-muted"> ({l.rows.toLocaleString('de-DE')})</span>}</li>)}
        </ul>
        {p.hints.length > 0 && <div className="mt-4"><Callout tone="warn" title="Bitte beachten"><ul className="list-disc pl-4 grid gap-1">{p.hints.map((h) => <li key={h}>{h}</li>)}</ul></Callout></div>}
      </Card>
      <Card title="Einlesen">
        <Form className="grid gap-4 max-w-md" onSubmit={() => (setError(undefined), read.mutate({ id, number: number ?? 0 }))}>
          <Field label="Mandantennummer in dieser Kanzlei" hint={p.number === p.before ? undefined : `Die bisherige Nummer ${p.before} ist hier schon vergeben.`} error={error?.field === 'number' && error.text}><NumberInput digits={0} value={number} onChange={setNumber} /></Field>
          {missing && <Callout tone="bad" title={p.missingParts.length === 1 ? `Teil ${p.missingParts[0]} fehlt` : `Die Teile ${p.missingParts.join(', ')} fehlen`}>Der Auszug hat {p.parts} Teile. Bitte brechen Sie ab und wählen Sie alle zusammen aus.</Callout>}
          {error && error.field !== 'number' && <Callout tone="bad">{error.text}</Callout>}
          <div className="flex flex-wrap gap-2"><Button look="primary" type="submit" icon={Download} busy={read.isPending} disabled={missing || !number}>Mandant einlesen</Button><Button disabled={read.isPending} onClick={onCancel}>Abbrechen</Button></div>
        </Form>
      </Card>
    </>
  )
}

const Done = ({ client, onAgain }: { client: Out<'system', 'importClient'>; onAgain: () => void }) => (
  <Card title={`${client.name} ist eingelesen`}>
    <div className="grid gap-4 max-w-[70ch]">
      <p>Der Mandant hat hier die Nummer {client.number}. Festgeschriebene Buchungen sind unverändert und geprüft.{client.by === 'firm' && ' Das Protokoll der anderen Kanzlei liegt bei den Belegen im Ordner „Übernahme“.'}</p>
      <ul className="list-disc pl-5 grid gap-1">
        <li>Zugänge für den Mandanten und Rechte für Mitarbeitende neu vergeben</li>
        <li>Bank und E-Mail-Postfach neu verbinden</li>
        {client.by === 'client' && <li>Vollmacht einholen, Identität prüfen und Fristen eintragen</li>}
        <li>{client.by === 'client' ? 'Mit dem Mandanten' : 'Mit der anderen Kanzlei'} festlegen, ab wann nur noch hier gebucht, gezahlt und gemeldet wird</li>
      </ul>
      <div className="flex flex-wrap gap-2"><Button look="primary" icon={ArrowRight} href={`/m/${client.id}`}>Mandant öffnen</Button><Button onClick={onAgain}>Weiteren einlesen</Button></div>
    </div>
  </Card>
)
