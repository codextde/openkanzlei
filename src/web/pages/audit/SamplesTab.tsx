import { useState } from 'react'
import { Check, Dices, Trash2 } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import type { SampleSource } from '~/server/modules/audit/samples.ts'
import { api, type Out } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { AccountInput, Badge, Button, Callout, Card, confirm, Dialog, Empty, Facts, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Select, Sheet, Spinner, Table, TextInput } from '../../kit/index.ts'
import { EntrySheet } from '../booking/EntrySheet.tsx'
import { dayOf } from '../exchange/shared.tsx'
import type { TabProps } from './AuditPage.tsx'
import { count, Late, Saved, TwoLines } from './shared.tsx'

const sources: Record<SampleSource, string> = { sales: 'Umsatzerlöse', purchases: 'Aufwendungen', additions: 'Zugänge im Anlagevermögen', customers: 'Salden der Debitoren', suppliers: 'Salden der Kreditoren', account: 'Ein Konto', entries: 'Alle Buchungen' }
type Sample = Out<'audit', 'sample'>
const methods = { units: 'nach Betrag', random: 'zufällig', layers: 'in Schichten' } as const
const hints = {
  units: 'Jeder Euro hat dieselbe Chance. Große Beträge kommen dadurch sicher in die Auswahl, und das Ergebnis lässt sich hochrechnen.',
  random: 'Jeder Posten hat dieselbe Chance, unabhängig vom Betrag. Gut für die Frage, ob eine Regel eingehalten wird.',
  layers: 'Die Posten werden nach ihrer Größe getrennt. Große werden alle geprüft, kleine in Stichproben, und jede Schicht wird für sich hochgerechnet.',
} as const
type Layers = NonNullable<Sample['layers']>
const span = (l: Layers[number]) => (l.to === null ? `ab ${formatEuro(l.from)}` : `${formatEuro(l.from)} bis unter ${formatEuro(l.to)}`)
const LayerList = ({ layers }: { layers: Layers }) => <ul className="grid gap-0.5">{layers.map((l) => <li key={l.from}>{span(l)}: {l.all ? `alle ${l.count}` : `${l.size} von ${l.count}`}</li>)}</ul>
const Result = ({ s }: { s: Pick<Sample, 'accept' | 'checked' | 'count'> }) => (s.accept === null ? <Badge>{s.checked} von {s.count}</Badge> : <Badge tone={s.accept ? 'good' : 'bad'}>{s.accept ? 'Im Rahmen' : 'Fehler zu groß'}</Badge>)

export function SamplesTab({ file, edit }: TabProps) {
  const [drawing, setDrawing] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const draw = edit && <Button look="primary" icon={Dices} onClick={() => setDrawing(true)}>Stichprobe ziehen</Button>
  return (
    <>
      <Card flush title={file.samples.length > 0 && 'Gezogene Stichproben'} actions={file.samples.length > 0 && draw}>
        <Table rows={file.samples} rowKey={(s) => s.id} onRow={(s) => setOpen(s.id)} empty={<Empty icon={Dices} title="Noch keine Stichprobe" action={draw}>Die Auswahl trifft eine gespeicherte Startzahl. So lässt sich jederzeit zeigen, dass niemand die Belege ausgesucht hat.</Empty>} columns={[
          { key: 'name', label: 'Stichprobe', render: (s) => <TwoLines top={s.name}>{sources[s.source]}{s.account ? ` ${s.account}` : ''}, {methods[s.method]}, Startzahl {s.seed}</TwoLines> },
          { key: 'population', label: 'Aus', type: 'number', width: 90, wide: true },
          { key: 'total', label: 'Summe', type: 'money', width: 130, wide: true },
          { key: 'count', label: 'Gezogen', type: 'number', width: 90 },
          { key: 'likely', label: 'Hochgerechnet', type: 'money', width: 130, wide: true, value: (s) => (s.accept === null ? null : s.likely) },
          { key: 'accept', label: 'Stand', width: 130, render: (s) => <Result s={s} /> },
        ]} />
      </Card>
      {drawing && <DrawDialog file={file} onClose={() => setDrawing(false)} onDrawn={(id) => (setDrawing(false), setOpen(id))} />}
      {open !== null && <SampleSheet id={open} edit={edit} onClose={() => setOpen(null)} />}
    </>
  )
}

function DrawDialog({ file, onClose, onDrawn }: { file: TabProps['file']; onClose: () => void; onDrawn: (id: number) => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const [draft, setDraft] = useState({ name: '', source: 'sales' as SampleSource, account: '', method: 'units' as keyof typeof methods, size: 25 as number | null, first: Math.round(file.measure.performance / 10) as number | null, confidence: 0.95, tolerable: file.measure.performance as number | null, expected: 0 as number | null, seed: null as number | null })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof draft>) => (setDraft({ ...draft, ...change }), setError(null))
  const ready = Boolean(draft.tolerable) && (draft.source !== 'account' || draft.account) && (draft.method === 'units' || draft.size)
  const input = { clientId: client.id, source: draft.source, account: draft.source === 'account' ? draft.account : null, method: draft.method, size: draft.size ?? undefined, limits: draft.method === 'layers' ? [draft.first, draft.tolerable].filter((x): x is number => Boolean(x)) : undefined, confidence: draft.confidence, tolerable: draft.tolerable ?? 0, expected: draft.expected ?? 0 }
  const plan = api.audit.samplePlan.use(ready ? { ...input, fiscalYearId: year.id } : false)
  const draw = api.audit.drawSample.useMutation({ onSuccess: onDrawn, onError: (e) => (setError(e), true) })
  const fault = (field: string) => (error?.field === field ? error.message : undefined)
  return (
    <Dialog open onClose={onClose} title="Stichprobe ziehen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" icon={Dices} type="submit" form="draw" disabled={!ready || !plan.data?.count} busy={draw.isPending}>Ziehen</Button></>}>
      <Form id="draw" className="grid gap-3.5" onSubmit={() => ready && draw.mutate({ ...input, fileId: file.id, name: draft.name, seed: draft.seed ?? undefined })}>
        <Fields>
          <Field label="Aus welchen Beträgen?"><Select value={draft.source} onChange={(source) => set({ source })} options={(Object.keys(sources) as SampleSource[]).map((s) => ({ value: s, label: sources[s] }))} /></Field>
          {draft.source === 'account' ? <Field label="Konto" error={fault('account')}><AccountInput value={draft.account} onChange={(account) => set({ account })} /></Field> : <Field label="Name"><TextInput placeholder={sources[draft.source]} value={draft.name} onChange={(name) => set({ name })} /></Field>}
        </Fields>
        <Field label="Auswahl" hint={hints[draft.method]}><Segmented value={draft.method} onChange={(method) => set({ method })} items={[{ value: 'units', label: 'Nach Betrag' }, { value: 'layers', label: 'In Schichten' }, { value: 'random', label: 'Zufällig' }]} /></Field>
        <Fields>
          <Field label="Zulässiger Fehler" hint="Vorschlag: Wesentlichkeit für einzelne Posten" error={fault('tolerable')}><MoneyInput value={draft.tolerable} onChange={(tolerable) => set({ tolerable })} /></Field>
          {draft.method === 'units' ? <Field label="Erwarteter Fehler" error={fault('expected')} hint="Null, wenn die Vorjahre sauber waren"><MoneyInput value={draft.expected} onChange={(expected) => set({ expected })} /></Field> : <Field label={draft.method === 'layers' ? 'Anzahl unter dem zulässigen Fehler' : 'Anzahl'}><NumberInput digits={0} value={draft.size} onChange={(size) => set({ size })} /></Field>}
        </Fields>
        <Fields>
          {draft.method === 'layers' && <Field label="Kleine Posten gehen bis" hint="Ab dem zulässigen Fehler werden alle geprüft"><MoneyInput value={draft.first} onChange={(first) => set({ first })} /></Field>}
          {draft.method === 'units' && <Field label="Sicherheit" hint="95 % ohne andere Prüfungen, sonst weniger"><Segmented value={String(draft.confidence)} onChange={(c) => set({ confidence: Number(c) })} items={[0.8, 0.9, 0.95].map((c) => ({ value: String(c), label: `${c * 100} %` }))} /></Field>}
          <Field label="Startzahl" hint="Leer lassen, dann entscheidet der Zufall"><NumberInput digits={0} value={draft.seed} onChange={(seed) => set({ seed })} /></Field>
        </Fields>
        {error && !error.field && <Callout tone="bad">{error.message}</Callout>}
        {plan.error ? <Callout tone="warn">{plan.error.message}</Callout> : ready && plan.data && <Callout tone={plan.data.count ? 'accent' : 'warn'}>{plan.data.count ? `${count(plan.data.count, 'Posten', 'Posten')} über ${formatEuro(plan.data.total)}. ${plan.data.layers ? '' : plan.data.size >= plan.data.count ? 'Bei dieser Vorgabe kommen fast alle in die Auswahl.' : `Gezogen ${draft.method === 'units' ? `werden höchstens ${plan.data.size}` : plan.data.size === 1 ? 'wird einer' : `werden ${plan.data.size}`}.`}` : 'In dieser Auswahl gibt es keine Beträge.'}{plan.data.layers && <LayerList layers={plan.data.layers} />}</Callout>}
      </Form>
    </Dialog>
  )
}

function SampleSheet({ id, edit, onClose }: { id: number; edit: boolean; onClose: () => void }) {
  const client = useClient()
  const { year } = usePeriod()
  const { data: s } = api.audit.sample.use({ clientId: client.id, fiscalYearId: year.id, id }, { keepPrevious: false })
  const [entry, setEntry] = useState<number | null>(null)
  const save = api.audit.checkItems.useMutation()
  const remove = api.audit.removeSample.useMutation({ success: 'Stichprobe gelöscht', onSuccess: onClose })
  const drop = async () => {
    if (await confirm({ title: 'Stichprobe löschen?', text: 'Das Protokoll hält fest, dass sie gezogen und gelöscht wurde.', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id })
  }
  const open = s?.items.filter((i) => i.audited === null) ?? []
  const write = (items: { id: number; audited: number | null; note?: string }[]) => save.mutate({ clientId: client.id, id, items })
  return (
    <Sheet open onClose={onClose} size="xl" title={s?.name ?? 'Stichprobe'} hint={s && `${sources[s.source]}${s.account ? ` ${s.account}` : ''}, gezogen am ${dayOf(s.createdAt)}`}
      footer={edit && s && <><Button look="danger" icon={Trash2} className="mr-auto" onClick={() => void drop()}>Löschen</Button>{open.length > 0 && <Button icon={Check} busy={save.isPending} onClick={() => write(open.map((i) => ({ id: i.id, audited: i.amount })))}>{open.length === s.items.length ? 'Alle stimmen' : `Übrige ${open.length} stimmen`}</Button>}</>}>
      {!s ? <Spinner /> : (
        <div className="grid gap-4">
          <div className="grid gap-x-8 gap-y-1.5 md:grid-cols-2 items-start">
            <Facts items={[['Grundgesamtheit', `${s.population.toLocaleString('de-DE')} Posten, ${formatEuro(s.total)}`], ['Auswahl', s.method === 'units' ? `nach Betrag, Schritt ${formatEuro(s.interval!)}` : s.layers ? <LayerList key="l" layers={s.layers} /> : 'zufällig'], ['Startzahl', s.seed], ['Sicherheit', s.method === 'units' ? `${s.confidence * 100} %` : null]]} />
            <Facts items={[['Zulässiger Fehler', formatEuro(s.tolerable)], ['Abweichung in der Stichprobe', formatEuro(s.known)], ['Hochgerechnet', s.accept === null ? 'nach der letzten Zeile' : formatEuro(s.likely)], [`Höchstens, mit ${s.confidence * 100} % Sicherheit`, s.accept === null || s.upper === null ? null : formatEuro(s.upper)]]} />
          </div>
          {s.moved && <Callout>Seit der Ziehung haben sich die Buchungen geändert. Die gezogenen Posten bleiben, neue Buchungen sind nicht in der Auswahl.</Callout>}
          {s.accept !== null && <Callout tone={s.accept ? 'good' : 'bad'} title={s.accept ? 'Im zulässigen Rahmen' : 'Der Fehler kann größer sein als zulässig'}>{s.accept ? 'Aus dieser Stichprobe folgt keine weitere Prüfung.' : 'Mehr Posten prüfen oder die Ursache klären und den ganzen Bestand berichtigen lassen.'}</Callout>}
          <div className="-mx-5 border-t border-line">
            <Table rows={s.items} rowKey={(i) => i.id} height={620} columns={[
              { key: 'date', label: 'Datum', type: 'date', width: 92, wide: true },
              { key: 'text', label: 'Posten', render: (i) => (
                <TwoLines top={<button type="button" className="text-left hover:underline disabled:no-underline" disabled={i.entryId === null} onClick={() => setEntry(i.entryId)}>{i.text || 'Ohne Text'}</button>}>{[i.account, i.doc, i.certain ? 'sicher in der Auswahl' : null].filter(Boolean).join(' · ')}</TwoLines>
              ) },
              { key: 'amount', label: 'Gebucht', type: 'money', width: 110 },
              { key: 'audited', label: 'Geprüft', width: 130, render: (i) => (edit ? <Late value={i.audited} onSave={(audited) => write([{ id: i.id, audited }])}>{(f) => <MoneyInput aria-label="Geprüfter Betrag" {...f} />}</Late> : i.audited === null ? <span className="text-faint">offen</span> : formatEuro(i.audited)) },
              { key: 'note', label: 'Vermerk', wide: true, width: 220, render: (i) => (edit ? <Saved aria-label="Vermerk" value={i.note ?? ''} onSave={(note) => write([{ id: i.id, audited: i.audited, note }])} /> : i.note) },
              { key: 'ok', label: '', width: 84, render: (i) => i.audited === null ? edit && <Button size="sm" icon={Check} aria-label="Stimmt" onClick={() => write([{ id: i.id, audited: i.amount }])} /> : <Badge tone={i.audited === i.amount ? 'good' : 'bad'}>{i.audited === i.amount ? 'Stimmt' : 'Fehler'}</Badge> },
            ]} />
          </div>
          {entry !== null && <EntrySheet id={entry} onClose={() => setEntry(null)} />}
        </div>
      )}
    </Sheet>
  )
}
