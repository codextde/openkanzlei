import { Check, Download, Landmark, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api, type ApiError, fileUrl, type Out, upload } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Combobox, confirm, DropZone, Empty, Field, Fields, SearchInput, Segmented, Select, Spinner, Table, TextArea, TextInput, Toolbar } from '../../kit/index.ts'
import { FormDialog } from './shared.tsx'

type Data = Extract<Out<'public', 'frame'>, { ready: true }>
type Line = Data['fields'][number]
type Problem = Data['problems'][number]

/** The chart a town loads itself, for a state the program does not carry. */
export function OwnFrame({ clientId }: { clientId: number }) {
  const { data } = api.public.frame.use({ clientId })
  if (!data) return <Spinner />
  return data.ready ? <Frame clientId={clientId} data={data} /> : <Start clientId={clientId} data={data} />
}

function Start({ clientId, data }: { clientId: number; data: Extract<Out<'public', 'frame'>, { ready: false }> }) {
  const [state, setState] = useState(data.wanted ?? '')
  const [base, setBase] = useState('')
  const mayCommit = useCan('rewe:commit')
  const start = api.public.startFrame.useMutation({ success: 'Vorlage angelegt' })
  return (
    <Card title="Mit eigenen Unterlagen einrichten">
      <div className="flex flex-col gap-4">
        <p>Für jedes Land können Sie Kontenrahmen, Produktrahmen und Formulare aus den amtlichen Dokumenten selbst laden. Das Programm prüft, ob jedes Konto seinen Platz hat, und plant, bucht und schließt dann damit ab.</p>
        <Fields>
          <Field label="Ihr Land"><Select value={state} onChange={setState} options={data.states.map((s) => ({ value: s.state, label: s.name }))} /></Field>
          <Field label="Aufbau wie in" hint="Nehmen Sie ein Land, dessen Kontenklassen Ihren gleichen. Zahlen und Texte ersetzen Sie danach."><Select value={base} onChange={setBase} options={data.templates.map((s) => ({ value: s.state, label: s.name }))} /></Field>
        </Fields>
        <div><Button look="primary" disabled={!mayCommit || !state || !base} busy={start.isPending} onClick={() => start.mutate({ clientId, state, base })}>Beginnen</Button></div>
      </div>
    </Card>
  )
}

const origin = { template: ['warn', 'Aus der Vorlage'], file: ['good', 'Aus Ihrer Datei'], checked: ['good', 'Verglichen'] } as const
function Frame({ clientId, data }: { clientId: number; data: Data }) {
  const mayCommit = useCan('rewe:commit')
  const [editing, setEditing] = useState<Line | null>(null)
  const [adding, setAdding] = useState(false)
  const check = api.public.checkFrame.useMutation({ success: 'Vermerkt' })
  const drop = api.public.dropFrame.useMutation({ success: 'Verworfen' })
  const setUp = api.public.setUp.useMutation({ success: 'Kontenrahmen eingerichtet' })
  const stops = data.problems.filter((p) => p.stops)
  const open = data.parts.filter((p) => p.from === 'template')
  const ready = !stops.length && !open.length
  return (
    <>
      <Card title={`Eigener Kontenrahmen für ${data.name}`} actions={<>
        <Button size="sm" icon={Download} href={fileUrl(`public/${clientId}/frame.xlsx`)}>Als Excel</Button>
        {mayCommit && !data.inUse && <Button size="sm" look="quiet" icon={Trash2} aria-label="Verwerfen" onClick={async () => { if (await confirm({ title: 'Eigenen Rahmen verwerfen?', text: 'Alles Geladene und Eingetragene geht verloren.', action: 'Verwerfen', danger: true })) drop.mutate({ clientId }) }} />}
      </>}>
        <div className="flex flex-col gap-4">
          {!data.inUse && <ol className="list-decimal pl-5 flex flex-col gap-1">
            <li>Laden Sie die Excel-Datei herunter. Sie enthält den Aufbau von {data.base} als Vorlage, ein Blatt je Teil.</li>
            <li>Ersetzen Sie Konten, Produkte und Formulare durch die amtlichen Ihres Landes. Für die Konten reicht auch die Kontenliste Ihres bisherigen Programms.</li>
            <li>Laden Sie die Datei hier wieder hoch und arbeiten Sie die Punkte unter „Prüfung“ ab.</li>
          </ol>}
          {mayCommit && <FilePart clientId={clientId} />}
        </div>
      </Card>
      <Card title="Teile" flush>
        <Table
          rows={data.parts} rowKey={(p) => p.part}
          columns={[
            { key: 'name', label: 'Teil', render: (p) => <span className="block py-1 font-medium">{p.name}<span className="block text-sm text-muted font-normal">{p.count}</span></span> },
            { key: 'from', label: 'Stand', render: (p) => <span className="flex flex-wrap items-center gap-2"><Badge tone={origin[p.from][0]}>{origin[p.from][1]}</Badge>{p.problems > 0 && <Badge tone="bad">{p.problems === 1 ? '1 Fehler' : `${p.problems} Fehler`}</Badge>}{p.by && <span className="text-sm text-muted">{p.by}</span>}</span> },
            { key: 'do', label: '', render: (p) => p.from === 'template' && mayCommit && <Button size="sm" icon={Check} onClick={async () => { if (await confirm({ title: `${p.name}: stimmt mit dem amtlichen Dokument überein?`, text: `Dieser Teil stammt aus ${data.base}. Bestätigen Sie nur, wenn Sie ihn mit dem Dokument Ihres Landes verglichen haben.`, action: 'Verglichen' })) check.mutate({ clientId, part: p.part }) }}>Verglichen</Button> },
          ]}
        />
      </Card>
      <Card title="Prüfung" flush={data.problems.length > 0} actions={mayCommit && <Button size="sm" onClick={() => setAdding(true)}>Konto ergänzen</Button>}>
        {data.problems.length === 0 ? <Callout tone="good">Jedes Konto hat seinen Platz, und alles, worauf der Rahmen verweist, gibt es.</Callout> : <Problems clientId={clientId} data={data} onEdit={(key) => setEditing(data.fields.find((f) => f.key === key) ?? null)} />}
      </Card>
      {!data.inUse && (
        <Callout tone={ready ? 'good' : 'accent'} title={ready ? 'Der Kontenrahmen ist vollständig' : 'Noch nicht einsatzbereit'} actions={mayCommit && <Button look="primary" icon={Landmark} disabled={!ready} busy={setUp.isPending} onClick={() => setUp.mutate({ clientId, state: 'own' })}>Einrichten</Button>}>
          {ready ? 'Mit „Einrichten“ bekommt die Gemeinde diese Konten. Die kaufmännischen werden ausgeblendet.' : [stops.length && `${stops.length === 1 ? 'Ein Fehler ist' : `${stops.length} Fehler sind`} offen.`, open.length && `Noch nicht verglichen: ${open.map((p) => p.name).join(', ')}.`].filter(Boolean).join(' ')}
        </Callout>
      )}
      <Details data={data} mayCommit={mayCommit} onEdit={setEditing} />
      {editing && <LineDialog clientId={clientId} data={data} line={editing} onClose={() => setEditing(null)} />}
      {adding && <AccountDialog clientId={clientId} onClose={() => setAdding(false)} />}
    </>
  )
}

function FilePart({ clientId }: { clientId: number }) {
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ tone: 'good' | 'bad'; title: string; notes: string[] } | null>(null)
  const send = async (file: File) => {
    setBusy(true)
    await upload<{ loaded: string[]; notes: string[] }>(`public/${clientId}/frame`, [file]).then(
      (r) => setDone({ tone: 'good', title: `Übernommen: ${r.loaded.join(', ')}`, notes: r.notes }),
      (e: ApiError) => setDone({ tone: 'bad', title: e.message, notes: [] }),
    )
    setBusy(false)
  }
  return (
    <>
      <DropZone accept=".xlsx,.csv,.txt" multiple={false} compact busy={busy} onFiles={([file]) => file && void send(file)}><span className="flex items-center gap-2">Excel oder CSV hierher ziehen oder auswählen</span></DropZone>
      {done && <Callout tone={done.tone} title={done.title}>{done.notes.map((n) => <span key={n} className="block">{n}</span>)}</Callout>}
    </>
  )
}

function Problems({ clientId, data, onEdit }: { clientId: number; data: Data; onEdit: (key: string) => void }) {
  const mayCommit = useCan('rewe:commit')
  const save = api.public.saveFrameValues.useMutation({ success: 'Gespeichert' })
  return (
    <Table<Problem>
      rows={data.problems} rowKey={(p) => p.text}
      columns={[
        { key: 'stops', label: '', width: 90, render: (p) => <Badge tone={p.stops ? 'bad' : 'warn'}>{p.stops ? 'Fehler' : 'Hinweis'}</Badge> },
        { key: 'text', label: 'Was', render: (p) => <span className="block py-1">{p.text}{mayCommit && (p.proposal || p.key) && <span className="flex flex-wrap gap-2 mt-1">
          {p.proposal && <Button size="sm" onClick={() => save.mutate({ clientId, values: { [p.key!]: p.proposal!.nr } })}>{p.proposal.nr} {p.proposal.name} nehmen</Button>}
          {p.key && <Button size="sm" icon={Pencil} onClick={() => onEdit(p.key!)}>Eintragen</Button>}
        </span>}</span> },
      ]}
    />
  )
}

function Details({ data, mayCommit, onEdit }: { data: Data; mayCommit: boolean; onEdit: (line: Line) => void }) {
  const [part, setPart] = useState<'texts' | 'keys'>('texts')
  const [search, setSearch] = useState('')
  const rows = data.fields.filter((f) => f.part === part && `${f.group} ${f.label} ${f.value}`.toLowerCase().includes(search.toLowerCase()))
  return (
    <>
      <Toolbar>
        <Segmented value={part} onChange={setPart} label="Bereich" items={[{ value: 'texts', label: 'Fristen, Wortlaut, Gebühren' }, { value: 'keys', label: 'Zuordnung' }]} />
        <SearchInput value={search} onChange={setSearch} placeholder="Zum Beispiel Mahnung" />
      </Toolbar>
      <Card flush>
        <Table<Line>
          rows={rows} rowKey={(f) => f.key} height={560} onRow={mayCommit ? onEdit : undefined}
          columns={[
            { key: 'label', label: 'Angabe', width: 300, render: (f) => <span className="block py-1">{f.label}{f.need && !f.value && <Badge tone="bad">Pflicht</Badge>}<span className="block text-sm text-muted">{f.group}</span></span> },
            { key: 'value', label: 'Wert', render: (f) => (f.value ? <span className="block py-1 whitespace-pre-line line-clamp-3">{f.value}</span> : <span className="text-muted">Nicht eingetragen</span>) },
          ]}
          empty={<Empty title="Nichts gefunden">Versuchen Sie ein anderes Wort.</Empty>}
        />
      </Card>
    </>
  )
}

function LineDialog({ clientId, data, line, onClose }: { clientId: number; data: Data; line: Line; onClose: () => void }) {
  const [value, setValue] = useState(line.value)
  const save = api.public.saveFrameValues.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const long = ['lines', 'list', 'pairs', 'triples'].includes(line.type) || line.value.length > 70 || /statuteForm|article|remedy/.test(line.key)
  return (
    <FormDialog title={line.label} hint={line.group} size={long ? 'lg' : undefined} action="Speichern" busy={save.isPending} onClose={onClose} onSubmit={() => save.mutate({ clientId, values: { [line.key]: value } })}>
      <Field label={line.label} hint={line.hint ?? undefined} error={save.error?.message}>
        {line.choices ? <Select value={line.choices.find((c) => c.label === value || c.value === value)?.value ?? ''} onChange={setValue} empty="Nicht eingetragen" options={line.choices} />
          : line.type === 'account' ? <Combobox free value={value} onChange={setValue} placeholder="Nummer oder Name" options={data.accounts.map((a) => ({ value: a.nr, label: a.name }))} />
            : long ? <TextArea rows={8} value={value} onChange={setValue} /> : <TextInput value={value} onChange={setValue} />}
      </Field>
    </FormDialog>
  )
}

function AccountDialog({ clientId, onClose }: { clientId: number; onClose: () => void }) {
  const [nr, setNr] = useState('')
  const [name, setName] = useState('')
  const save = api.public.addFrameAccount.useMutation({ success: 'Konto ergänzt', onSuccess: onClose })
  return (
    <FormDialog title="Konto ergänzen" hint="Für Aufgaben, zu denen der amtliche Rahmen kein eigenes Konto hat, zum Beispiel die Barkasse" action="Speichern" busy={save.isPending} disabled={nr.length !== 4 || name.trim().length < 2} onClose={onClose} onSubmit={() => save.mutate({ clientId, nr, name })}>
      <Fields>
        <Field label="Konto" error={save.error?.message}><TextInput inputMode="numeric" maxLength={4} value={nr} onChange={setNr} /></Field>
        <Field label="Bezeichnung"><TextInput value={name} onChange={setName} /></Field>
      </Fields>
    </FormDialog>
  )
}
