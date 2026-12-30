import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Details, Dialog, Empty, Facts, Field, Form, Select, Table, TextInput } from '../../kit/index.ts'
import { Disposal } from './Disposal.tsx'
import { atTime, sizeOf, useParam } from './parts.tsx'

type Row = Out<'documents', 'disposals'>['rows'][number]
export const runStates = { draft: ['accent', 'in Prüfung'], waiting: ['warn', 'wartet auf Freigabe'], released: ['warn', 'wird gelöscht'], done: ['good', 'gelöscht'], cancelled: ['plain', 'abgebrochen'] } as const

/** Once a year: what may go, checked by one person and released by another. */
export function Retention() {
  const [run, setRun] = useParam('lauf')
  const { data } = api.documents.disposals.use(undefined, { refetchInterval: 30_000 })
  const [starting, setStarting] = useState(false)
  if (run) return <Disposal id={Number(run)} onBack={() => setRun(null)} />
  if (data && !data.can) return <Card flush><Empty icon={Trash2} title="Dafür fehlt Ihnen das Recht">Löschlisten sieht, wer Belege festschreiben darf.</Empty></Card>
  const due = data?.due.count ?? 0
  return (
    <>
      {data && (due > 0
        ? <Callout tone="warn" title={`Bei ${due === 1 ? 'einem Dokument' : `${due.toLocaleString('de-DE')} Dokumenten`} (${sizeOf(data.due.bytes)}) ist die Aufbewahrungsfrist vorbei`} actions={<Button size="sm" look="primary" onClick={() => setStarting(true)}>Löschliste anlegen</Button>}>Sie prüfen die Liste, eine zweite Person gibt sie frei. Erst dann wird gelöscht.</Callout>
        : <Callout tone="good">Zurzeit ist bei keinem weiteren Dokument die Aufbewahrungsfrist vorbei. Anfang Januar werden Sie erinnert, wenn etwas zu prüfen ist.</Callout>)}
      <Card title="Löschläufe" flush>
        <Table<Row> rows={data?.rows} rowKey={(r) => r.id} onRow={(r) => setRun(String(r.id))} empty={<Empty icon={Trash2} title="Noch kein Löschlauf">Jeder Lauf hinterlässt ein Löschprotokoll: was, wann, durch wen, ohne die Namen der Dokumente.</Empty>}
          columns={[
            { key: 'createdAt', label: 'Angelegt', width: 160, render: (r) => atTime(r.createdAt) },
            { key: 'status', label: 'Stand', width: 170, render: (r) => <Badge tone={runStates[r.status][0]}>{runStates[r.status][1]}</Badge> },
            { key: 'listed', label: 'Dokumente', type: 'number', width: 110, value: (r) => r.deleted ?? r.listed },
            { key: 'size', label: 'Größe', wide: true, width: 100, align: 'right', value: (r) => r.bytes ?? r.size, render: (r) => sizeOf(r.bytes ?? r.size) },
            { key: 'creator', label: 'Geprüft von', wide: true, value: (r) => r.submitter ?? r.creator },
            { key: 'releaser', label: 'Freigegeben von', wide: true },
            { key: 'note', label: 'Bemerkung', wide: true, render: (r) => <span className="block truncate max-w-[220px]">{r.note}</span> },
          ]} />
      </Card>
      <Card title="Fristen">
        <Facts items={[['10 Jahre', 'Bücher, Jahresabschlüsse, Auswertungen, Steuererklärungen und Bescheide'], ['8 Jahre', 'Buchungsbelege: Rechnungen, Quittungen, Kontoauszüge, Lohnunterlagen'], ['6 Jahre', 'Verträge, Briefe und sonstige Unterlagen']]} />
        <p className="mt-3 text-muted">Die Frist beginnt mit dem Ende des Kalenderjahrs. Sie läuft weiter, solange ein Dokument für eine Steuer wichtig ist, deren Festsetzungsfrist noch nicht vorbei ist (§ 147 Abs. 3 und 4 AO). Offene Bescheide und laufende Prüfungen erkennt die Liste und nimmt solche Dokumente vorerst heraus. In Sicherungen bleiben gelöschte Dateien, bis die Sicherung selbst abläuft.</p>
        <div className="mt-3"><Details label="Zehn Jahre für Banken, Versicherungen und Wertpapierinstitute"><LongVouchers now={data?.longVouchers ?? []} /></Details></div>
      </Card>
      {starting && <StartDialog onClose={() => setStarting(false)} onDone={(id) => setRun(String(id))} />}
    </>
  )
}

function StartDialog({ onClose, onDone }: { onClose: () => void; onDone: (id: number) => void }) {
  const { data: clients } = api.clients.list.use({ archived: true })
  const [clientId, setClientId] = useState<number | null>(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState<string>()
  const start = api.documents.startDisposal.useMutation({ onSuccess: (id) => (onClose(), onDone(id)), onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open size="sm" onClose={onClose} title="Löschliste anlegen" hint="Noch wird nichts gelöscht." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="start-disposal" busy={start.isPending}>Liste anlegen</Button></>}>
      <Form id="start-disposal" className="flex flex-col gap-4" onSubmit={() => start.mutate({ clientId: clientId ?? undefined, note })}>
        {error && <Callout tone="bad">{error}</Callout>}
        <Field label="Mandant"><Select value={clientId} empty="Alle, die ich sehen darf" options={(clients ?? []).map((c) => ({ value: c.id, label: c.name }))} onChange={(id: number | '') => (setError(undefined), setClientId(id || null))} /></Field>
        <Field label="Bemerkung"><TextInput value={note} onChange={setNote} maxLength={200} /></Field>
      </Form>
    </Dialog>
  )
}

function LongVouchers({ now }: { now: { id: number; name: string }[] }) {
  const { data: clients } = api.clients.list.use()
  const save = api.documents.saveLongVouchers.useMutation({ success: (_, i) => (i.on ? 'Belege bleiben zehn Jahre' : 'Belege bleiben acht Jahre') })
  return (
    <div className="flex flex-col gap-2 max-w-md">
      <p className="text-muted">Für Institute, Versicherungen und Wertpapierinstitute gelten auch für Buchungsbelege zehn Jahre (§ 257 Abs. 4 HGB).</p>
      {now.map((c) => <div key={c.id} className="flex items-center justify-between gap-3">{c.name}<Button size="sm" onClick={() => save.mutate({ clientId: c.id, on: false })}>Aufheben</Button></div>)}
      <Select aria-label="Mandant mit zehn Jahren" value={null} empty="Mandant hinzufügen" options={(clients ?? []).filter((c) => !now.some((n) => n.id === c.id)).map((c) => ({ value: c.id, label: c.name }))} onChange={(id: number | '') => id && save.mutate({ clientId: id, on: true })} />
    </div>
  )
}
