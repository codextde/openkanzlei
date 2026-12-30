import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { type Change, changes, type FileKind, fileKinds } from '~/core/public/centralCourt.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, confirm, DateInput, DropZone, Field, Fields, Select, Sheet, Spinner, Switch, TextInput } from '../../kit/index.ts'
import type { TownScope } from './shared.tsx'

type Files = Out<'public', 'courtFiles'>
type Identity = Files['identity']
const states = { ready: <Badge tone="warn">Antwort fehlt</Badge>, entered: <Badge tone="good">Eingetragen</Badge>, held: <Badge tone="warn">Zurückgestellt</Badge>, refused: <Badge tone="bad">Abgewiesen</Badge>, dropped: <Badge>Verworfen</Badge> }

/** List of assets and entry order as the file the central enforcement court takes, and its answer. */
export function CourtFileSheet({ scope: { clientId, info }, may, d, onClose }: { scope: TownScope; may: boolean; d: { id: number; nr: number; name: string }; onClose: () => void }) {
  const { data } = api.public.courtFiles.use({ clientId, id: d.id })
  const drop = api.public.dropCourtFile.useMutation({ success: 'Verworfen' })
  return (
    <Sheet open size="lg" title="Zentrales Vollstreckungsgericht" hint={`${d.name}, Vermögensauskunft ${d.nr}`} onClose={onClose}>
      {!data ? <Spinner /> : (
        <div className="flex flex-col gap-4">
          <Callout title={data.court ?? 'Zentrales Vollstreckungsgericht Ihres Landes'}>Das Programm schreibt die Datei nach XJustiz, das Vermögensverzeichnis kommt als PDF dazu. Senden müssen Sie sie selbst mit dem besonderen Behördenpostfach oder EGVP. Dafür registriert sich {info.config.enforcement || 'die Gemeinde'} einmal bei diesem Gericht.</Callout>
          {data.files.map((f) => (
            <div key={f.id} className="flex flex-wrap items-center gap-2 border-b border-line pb-3">
              <span className="flex-1 basis-56 min-w-0">{f.change ? `${changes[f.change].split(',')[0]}: ` : ''}{fileKinds[f.kind]}<span className="block text-sm text-muted">{[`Vom ${formatDate(f.at.slice(0, 10))}`, f.number, f.answer].filter(Boolean).join(', ')}</span></span>
              {states[f.state]}
              {may && f.state !== 'dropped' && <Button size="sm" href={fileUrl(`public/${clientId}/court/${f.id}`)}>Herunterladen</Button>}
              {may && (f.state === 'ready' || f.state === 'held') && <Button size="sm" look="quiet" busy={drop.isPending} onClick={async () => { if (await confirm({ title: 'Datei verwerfen?', text: 'Nur, wenn das Gericht sie nicht hat. Sonst steht die Person nach der nächsten Datei zweimal im Verzeichnis.', action: 'Verwerfen', danger: true })) drop.mutate({ clientId, id: f.id }) }}>Verwerfen</Button>}
            </div>
          ))}
          {may && data.files.some((f) => f.state !== 'entered') && <Answer clientId={clientId} />}
          {may && (data.kinds.assets || data.kinds.entry) && <Make clientId={clientId} id={d.id} data={data} />}
        </div>
      )}
    </Sheet>
  )
}

function Answer({ clientId }: { clientId: number }) {
  const [result, setResult] = useState<{ state: 'entered' | 'held' | 'refused'; number: string; text: string } | null>(null)
  const read = api.public.readCourtAnswer.useMutation({ onSuccess: setResult })
  return (
    <div className="flex flex-col gap-2">
      <DropZone compact multiple={false} accept=".xml" busy={read.isPending} onFiles={([file]) => { if (file) void file.text().then((xml) => read.mutate({ clientId, xml })) }}>Antwort des Gerichts einlesen (xjustiz_nachricht.xml)</DropZone>
      {result && <Callout tone={result.state === 'entered' ? 'good' : result.state === 'held' ? 'warn' : 'bad'} title={result.state === 'entered' ? `Eingetragen unter ${result.number}` : result.state === 'held' ? 'Zurückgestellt, weil die Person widersprochen hat' : 'Abgewiesen'}>{result.state === 'entered' ? 'Mit dieser Nummer ändern oder löschen Sie den Eintrag später.' : result.state === 'held' ? 'Das Gericht meldet sich, wenn über den Widerspruch entschieden ist.' : `${result.text || 'Das Gericht nennt keinen Grund.'} Bitte korrigieren Sie die Angaben und senden Sie eine neue Datei.`}</Callout>}
    </div>
  )
}

function Make({ clientId, id, data }: { clientId: number; id: number; data: Files }) {
  const { kinds } = data
  const [kind, setKind] = useState<FileKind>(kinds.entry && (data.numbers.assets || !kinds.assets) ? 'entry' : 'assets')
  const [change, setChange] = useState<Change | 'new'>('new')
  const [number, setNumber] = useState('')
  const [who, setWho] = useState<Identity>(data.identity)
  const set = (c: Partial<Identity>) => setWho({ ...who, ...c })
  const make = api.public.makeCourtFile.useMutation({ success: 'Datei geschrieben', onSuccess: (r) => window.location.assign(fileUrl(`public/${clientId}/court/${r.id}`)) })
  const known = data.numbers[kind]
  const text = (key: { [K in keyof Identity]: Identity[K] extends string ? K : never }[keyof Identity], label: string, hint?: string) => <Field label={label} hint={hint}><TextInput value={who[key]} onChange={(v) => set({ [key]: v })} /></Field>
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); make.mutate({ clientId, id, kind, change: change === 'new' ? null : change, number, identity: who }) }}>
      <Fields>
        <Field label="Was geht an das Gericht?"><Select value={kind} onChange={setKind} options={(Object.keys(fileKinds) as FileKind[]).filter((k) => kinds[k]).map((k) => ({ value: k, label: fileKinds[k] }))} /></Field>
        <Field label="Anlass"><Select value={change} onChange={setChange} options={{ new: 'Neu', ...changes }} /></Field>
      </Fields>
      {change !== 'new' && <Field label="Verfahrensnummer des Gerichts" hint={known ? undefined : 'Steht in der Antwort auf Ihre erste Datei'}><TextInput value={number || known} onChange={setNumber} placeholder="R2602R und 11 Ziffern" /></Field>}
      <Field label="Schuldner"><Select value={who.person ? 'person' : 'company'} onChange={(v) => set({ person: v === 'person' })} options={{ person: 'Natürliche Person', company: 'Firma, Verein oder andere Organisation' }} /></Field>
      {who.person ? <>
        <Fields>{text('firstName', 'Vorname')}{text('lastName', 'Nachname')}{text('birthName', 'Geburtsname', 'Falls abweichend')}<Field label="Geschlecht"><Select value={who.gender} onChange={(gender) => set({ gender })} options={([2, 1, 3, 0] as const).map((g) => ({ value: g, label: data.genders[g] }))} /></Field><Field label="Geboren am"><DateInput value={who.birthDate} onChange={(birthDate) => set({ birthDate })} /></Field>{text('birthPlace', 'Geburtsort')}</Fields>
        {text('trade', 'Firma', 'Nur bei Kaufleuten')}
      </> : <>
        <Fields>{text('lastName', 'Name')}<Field label="Rechtsform"><Select value={who.legalForm} onChange={(legalForm) => set({ legalForm })} empty="Bitte wählen" options={data.legalForms} /></Field>{text('seat', 'Sitz')}{text('trade', 'Zusatz zum Namen')}</Fields>
        <Fields columns={3}><Field label="Register"><Select value={who.registerKind} onChange={(registerKind) => set({ registerKind })} empty="Keines" options={data.registerKinds} /></Field>{text('registerNr', 'Registernummer')}{text('registerCourt', 'Registergericht', 'Schlüssel der Justiz, zum Beispiel R2602 für Hagen')}</Fields>
      </>}
      <Fields columns={4}>{text('street', 'Straße')}{text('house', 'Hausnummer')}{text('zip', 'Postleitzahl')}{text('city', 'Ort')}</Fields>
      <Switch checked={who.guarded} onChange={(guarded) => set({ guarded })} label="Für die Person gilt eine Auskunftssperre" />
      <div><Button look="primary" type="submit" busy={make.isPending}>Datei schreiben</Button></div>
    </form>
  )
}
