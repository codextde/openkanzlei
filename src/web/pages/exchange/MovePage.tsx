import { useState } from 'react'
import { Check, FileText, Truck } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Dialog, Empty, Field, Fields, Form, Page, Saldo, Segmented, Select, Sheet, Spinner, Table, TextInput } from '../../kit/index.ts'
import { ImportSheet } from './ImportSheet.tsx'
import { PackageCard, UploadZone } from './ImportTab.tsx'

type Move = Out<'exchange', 'move'>
type Step = Move['steps'][number]

export default function MovePage() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const { data } = api.exchange.move.use({ clientId: client.id })
  const save = api.exchange.saveMove.useMutation()
  const finish = api.exchange.saveMove.useMutation({ success: 'Umzug abgeschlossen' })
  const [pack, setPack] = useState<string | null>(null)
  const [open, setOpen] = useState<number | null>(null)
  const [compare, setCompare] = useState<number | null>(null)
  const [letter, setLetter] = useState(false)
  if (!data) return <Page title="Umzug"><Spinner /></Page>
  const { state, steps } = data
  const need = steps.filter((s) => !s.optional && (s.state === 'open' || s.state === 'bad')).length
  if (!state) return (
    <Page title="Umzug" narrow>
      <Card>
        <Empty icon={Truck} title="Buchführung aus einem anderen Programm übernehmen"
          action={mayWrite && <><Button look="primary" onClick={() => save.mutate({ clientId: client.id, source: 'datev', firstYear: client.fiscalYears.at(-1)!.start })}>Mit Dateien im DATEV-Format</Button><Button onClick={() => save.mutate({ clientId: client.id, source: 'gobd', firstYear: client.fiscalYears.at(-1)!.start })}>Mit Prüferdaten (GoBD)</Button><Button onClick={() => save.mutate({ clientId: client.id, source: 'other', firstYear: client.fiscalYears.at(-1)!.start })}>Mit Tabellen (CSV)</Button></>}>
          Sie bekommen eine Liste, welche Dateien die bisherige Kanzlei liefern muss, und lesen sie der Reihe nach ein. Am Ende vergleicht OpenKanzlei jeden Saldo mit dem alten Bestand. Prüferdaten kann jede Buchführung ausgeben: Es ist der Datensatz für die Betriebsprüfung mit der Datei index.xml.
        </Empty>
      </Card>
      <Trademark />
    </Page>
  )
  const skip = (s: Step) => save.mutate({ clientId: client.id, skipped: state.skipped.includes(s.key) ? state.skipped.filter((k) => k !== s.key) : [...state.skipped, s.key] })
  return (
    <Page title="Umzug" hint={{ datev: 'Übernahme aus Dateien im DATEV-Format', gobd: 'Übernahme aus Prüferdaten mit index.xml', other: 'Übernahme aus Tabellen (Excel oder CSV)' }[state.source]} actions={(
      <>
        <Button icon={FileText} onClick={() => setLetter(true)}>Anforderung an die alte Kanzlei</Button>
        {mayWrite && !state.finishedAt && <Button look="primary" icon={Check} busy={finish.isPending} disabled={need > 0} onClick={() => finish.mutate({ clientId: client.id, finished: true })}>Umzug abschließen</Button>}
      </>
    )}>
      {state.finishedAt && <Callout tone="good" title={`Abgeschlossen am ${formatDate(state.finishedAt)}`} actions={mayWrite && <Button size="sm" onClick={() => save.mutate({ clientId: client.id, finished: false })}>Wieder öffnen</Button>}>Alle Salden stimmten mit dem alten Bestand überein.</Callout>}
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Herkunft" value={state.source} onChange={(source) => save.mutate({ clientId: client.id, source })} items={[{ value: 'datev', label: 'DATEV-Format' }, { value: 'gobd', label: 'Prüferdaten (GoBD)' }, { value: 'other', label: 'Tabellen (CSV)' }]} />
        <span className="text-muted">Buchungen ab</span>
        <div className="w-32"><Select aria-label="Erstes Jahr" value={state.firstYear} onChange={(firstYear) => save.mutate({ clientId: client.id, firstYear })} options={client.fiscalYears.map((y) => ({ value: y.start, label: y.name }))} /></div>
        <span className="text-sm text-faint max-sm:hidden">Fehlende Jahre legt das Einlesen der Buchungen selbst an.</span>
      </div>
      {mayWrite && !state.finishedAt && <UploadZone onDone={setPack}>Dateien der alten Kanzlei hier ablegen, gern mehrere auf einmal</UploadZone>}
      {pack && <PackageCard key={pack} pack={pack} onOpen={setOpen} />}
      <Card title="Was gebraucht wird" actions={<span className="text-sm text-muted">{need ? `${need} noch offen` : 'Vollständig'}</span>} flush>
        <ol className="divide-y divide-line border-t border-line">
          {steps.map((s, i) => (
            <li key={s.key} className="grid grid-cols-[28px_minmax(0,1fr)_auto] gap-x-2 px-4 py-3">
              <span className="text-faint tabular-nums">{i + 1}</span>
              <div className="min-w-0">
                <div className="font-medium">{s.title}{s.optional && <span className="text-faint font-normal"> wenn vorhanden</span>}</div>
                <div>{s.ask}</div>
                <div className="text-sm text-muted">{s.detail ?? s.why}</div>
              </div>
              <div className="flex flex-col items-end gap-1.5">
                <StepState step={s} />
                {s.key.startsWith('control:') && (s.state === 'bad' || s.state === 'done') && <Button size="sm" onClick={() => setCompare(s.yearId!)}>Vergleich</Button>}
                {s.link && s.state !== 'skipped' && <Button size="sm" href={`/m/${client.id}${s.link}`}>Zur Seite {s.title}</Button>}
                {mayWrite && (s.state === 'open' || s.state === 'skipped') && !state.finishedAt && <Button size="sm" look="quiet" onClick={() => skip(s)}>{s.state === 'skipped' ? 'Doch nötig' : 'Gibt es nicht'}</Button>}
              </div>
            </li>
          ))}
        </ol>
      </Card>
      <p className="text-sm text-muted">Alles ohne eigene Seite kommt in das Feld oben, in beliebiger Mischung: Das Programm erkennt jede Datei und liest sie in der richtigen Reihenfolge. Nicht gebraucht werden Adressen zu diversen Konten und Mengen der Landwirtschaft. Offene Posten entstehen aus den Buchungen.</p>
      <Trademark />
      <ImportSheet id={open} onClose={() => setOpen(null)} />
      {compare !== null && <Comparison yearId={compare} onClose={() => setCompare(null)} />}
      {letter && <LetterDialog state={state} onClose={() => setLetter(false)} />}
    </Page>
  )
}

const Trademark = () => <p className="text-sm text-faint">DATEV ist eine Marke der DATEV eG. OpenKanzlei steht mit ihr in keiner Verbindung.</p>
const states = { done: ['good', 'Da'], open: ['warn', 'Fehlt'], skipped: ['plain', 'Entfällt'], bad: ['bad', 'Weicht ab'] } as const
const StepState = ({ step }: { step: Step }) => <Badge tone={step.state === 'open' && step.optional ? 'plain' : states[step.state][0]}>{states[step.state][1]}</Badge>

function Comparison({ yearId, onClose }: { yearId: number; onClose: () => void }) {
  const client = useClient()
  const { data } = api.exchange.compare.use({ clientId: client.id, yearId })
  return (
    <Sheet open onClose={onClose} size="lg" title={`Saldenvergleich ${data?.year ?? ''}`} hint={data?.control ? `${data.control.name}, Stand ${formatDate(data.control.asOf)}` : undefined}>
      {!data ? <Spinner /> : data.differences.length === 0 ? <Callout tone="good">Alle {data.same.toLocaleString('de-DE')} Konten haben hier denselben Saldo wie im alten Bestand.</Callout> : (
        <div className="grid gap-4">
          <p className="text-muted">{data.same.toLocaleString('de-DE')} Konten stimmen, diese nicht. Häufige Ursachen: ein Stapel fehlt, ein Konto wurde beim Einlesen umgeschlüsselt, oder die Liste hat einen anderen Stichtag.</p>
          <div className="border border-line rounded-lg">
            <Table rows={data.differences} rowKey={(d) => d.account} columns={[
              { key: 'account', label: 'Konto', width: 80 }, { key: 'name', label: 'Bezeichnung', wide: true }, { key: 'theirs', label: 'Alter Bestand', type: 'money', render: (d) => <Saldo cents={d.theirs} /> }, { key: 'ours', label: 'Hier', type: 'money', render: (d) => <Saldo cents={d.ours} /> },
              { key: 'difference', label: 'Unterschied', type: 'money', total: true },
            ]} />
          </div>
        </div>
      )}
    </Sheet>
  )
}

function LetterDialog({ state, onClose }: { state: NonNullable<Move['state']>; onClose: () => void }) {
  const client = useClient()
  const [firm, setFirm] = useState(state.oldFirm)
  const save = api.exchange.saveMove.useMutation({ onSuccess: () => (window.open(fileUrl(`exchange/${client.id}/letter.pdf`), '_blank', 'noreferrer'), onClose()) })
  const field = (key: keyof typeof firm) => ({ value: firm[key], onChange: (v: string) => setFirm({ ...firm, [key]: v }) })
  return (
    <Dialog open onClose={onClose} title="Anforderung an die alte Kanzlei" hint="Brief mit allen Dateien, die noch fehlen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="letter" busy={save.isPending}>PDF öffnen</Button></>}>
      <Form id="letter" onSubmit={() => save.mutate({ clientId: client.id, oldFirm: firm })} className="grid gap-3.5">
        <Field label="Kanzlei"><TextInput {...field('name')} /></Field>
        <Field label="Straße"><TextInput {...field('street')} /></Field>
        <Fields><Field label="PLZ"><TextInput {...field('zip')} /></Field><Field label="Ort"><TextInput {...field('city')} /></Field></Fields>
      </Form>
    </Dialog>
  )
}
