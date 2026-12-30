import { useState } from 'react'
import { ClipboardCheck, FileText, Plus, Trash2 } from 'lucide-react'
import { addDays, formatDate, today } from '~/core/dates.ts'
import { findingLevels } from '~/server/modules/practice/kinds.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Dialog, Empty, Field, Fields, Form, NumberInput, Progress, Segmented, Select, Sheet, Spinner, Table, TextArea, TextInput } from '../../kit/index.ts'
import { Actions, Due, Heading, StaffSelect, useParam } from './parts.tsx'
import { QualityRisks } from './QualityRisks.tsx'

type List = Out<'practice', 'inspections'>
type Data = Out<'practice', 'inspection'>
type Check = Data['checks'][number]
type Finding = Data['findings'][number]
type Measure = List['measures'][number]
type Problem = { field?: string; message: string } | null
const tone = { hint: 'plain', flaw: 'warn', severe: 'bad' } as const

/** Once a year: does the firm work the way the manual says? */
export function Inspections() {
  const me = useMe()
  const { data } = api.practice.inspections.use()
  const [open, setOpen] = useParam('nachschau')
  const [starting, setStarting] = useState(false)
  const [judging, setJudging] = useState<Measure | null>(null)
  if (!data) return <Spinner />
  const running = data.rows.find((r) => r.status === 'open')
  return (
    <>
      <Card flush title="Nachschau" actions={me.chief && !running && data.rows.length > 0 && <Button size="sm" icon={Plus} onClick={() => setStarting(true)}>Neue Nachschau</Button>}>
        <Table rows={data.rows} rowKey={(r) => r.id} onRow={(r) => r.mine && setOpen(String(r.id))}
          empty={<Empty icon={ClipboardCheck} title="Noch keine Nachschau" action={me.chief && <Button look="primary" onClick={() => setStarting(true)}>Erste Nachschau beginnen</Button>}>Einmal im Jahr sieht sich eine unbeteiligte Person an, ob die Kanzlei nach dem Handbuch arbeitet: mit Prüfpunkten, einer gezogenen Stichprobe, Feststellungen und Maßnahmen.</Empty>}
          columns={[
            { key: 'year', label: 'Jahr', width: 80 }, { key: 'inspector', label: 'Wer', className: 'whitespace-nowrap' }, { key: 'audit', label: 'Umfang', wide: true, className: 'text-muted', value: (r) => (r.audit ? 'Kanzlei und Abschlussprüfungen' : 'Kanzlei') },
            { key: 'findings', label: 'Feststellungen', type: 'number', wide: true, width: 130 }, { key: 'status', label: 'Stand', width: 230, render: (r) => (r.status === 'done' ? <span className="text-muted whitespace-nowrap">abgeschlossen am {formatDate(r.finishedAt?.slice(0, 10))}</span> : <span className="flex items-center gap-2"><span className="w-20"><Progress value={r.answered / Math.max(1, r.checks)} /></span><span className="text-sm text-muted">{r.answered} von {r.checks}</span></span>) },
          ]} />
      </Card>
      {data.measures.length > 0 && (
        <Card flush title={me.chief ? 'Maßnahmen' : 'Ihre Maßnahmen'}>
          <Table rows={data.measures} rowKey={(m) => m.id} columns={[
            { key: 'title', label: 'Feststellung', sortable: false, render: (m) => <span className="block py-1 whitespace-normal">{m.title}<span className="block text-sm text-muted whitespace-pre-wrap">{m.measure}</span></span> },
            { key: 'level', label: 'Gewicht', wide: true, width: 140, render: (m) => <Badge tone={tone[m.level]}>{findingLevels[m.level]}</Badge> }, { key: 'userName', label: 'Wer', wide: true, className: 'whitespace-nowrap' }, { key: 'due', label: 'Bis', wide: true, width: 110, render: (m) => <Due date={m.due} done={m.taskStatus === 'done'} /> },
            { key: 'state', label: '', width: 170, sortable: false, render: (m) => (m.taskStatus !== 'done' ? <Button size="sm" href={`/aufgaben?id=${m.taskId}`}>Zur Aufgabe</Button> : me.chief ? <Button size="sm" onClick={() => setJudging(m)}>Wirkung prüfen</Button> : <span className="text-muted">erledigt</span>) },
          ]} />
        </Card>
      )}
      {data.settings.audit && <QualityRisks />}
      {open && <InspectionSheet key={open} id={Number(open)} onClose={() => setOpen(null)} />}
      {starting && <StartDialog audit={data.settings.audit} onClose={() => setStarting(false)} onStarted={(id) => (setStarting(false), setOpen(String(id)))} />}
      {judging && <JudgeDialog measure={judging} onClose={() => setJudging(null)} />}
    </>
  )
}

function StartDialog({ audit, onClose, onStarted }: { audit: boolean; onClose: () => void; onStarted: (id: number) => void }) {
  const [form, setForm] = useState({ year: Number(today().slice(0, 4)), audit, inspectorId: null as number | null, size: 5 })
  const [error, setError] = useState('')
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(''))
  const start = api.practice.startInspection.useMutation({ success: (o) => `Begonnen, ${o.orders === 1 ? 'ein Auftrag' : `${o.orders} Aufträge`} gezogen.`, onSuccess: (o) => onStarted(o.id), onError: (e) => (setError(e.message), true) })
  return (
    <Dialog open onClose={onClose} title="Nachschau beginnen" hint="Die Software zieht die Stichprobe zufällig. Aufträge, an denen die prüfende Person gearbeitet hat, bleiben draußen." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="inspection" look="primary" busy={start.isPending}>Beginnen</Button></>}>
      <Form id="inspection" className="grid gap-3.5" onSubmit={() => (form.inspectorId ? start.mutate({ ...form, inspectorId: form.inspectorId }) : setError('Wer führt die Nachschau durch?'))}>
        {error && <Callout tone="bad">{error}</Callout>}
        <Fields columns={3}>
          <Field label="Wer prüft?"><StaffSelect value={form.inspectorId} onChange={(inspectorId) => set({ inspectorId })} empty="Bitte wählen" /></Field>
          <Field label="Jahr"><NumberInput digits={0} value={form.year} onChange={(y) => set({ year: y ?? form.year })} /></Field>
          <Field label="Aufträge in der Stichprobe"><NumberInput digits={0} value={form.size} onChange={(n) => set({ size: n ?? 5 })} /></Field>
        </Fields>
        <Checkbox checked={form.audit} onChange={(on) => set({ audit: on })} label="Mit gesetzlichen Abschlussprüfungen (§ 55b Abs. 3 WPO)" />
      </Form>
    </Dialog>
  )
}

const answers = [{ value: 'ok', label: 'Erfüllt' }, { value: 'finding', label: 'Feststellung' }, { value: 'na', label: 'Entfällt' }] as const
function InspectionSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const me = useMe()
  const { data, error } = api.practice.inspection.use({ id }, { keepPrevious: false })
  const [finding, setFinding] = useState<{ check: Check | null; finding?: Finding } | null>(null)
  const [closing, setClosing] = useState(false)
  const check = api.practice.saveCheck.useMutation()
  const redraw = api.practice.redrawSample.useMutation({ success: 'Neu gezogen.' })
  const remove = api.practice.removeInspection.useMutation({ success: 'Nachschau gelöscht.', onSuccess: onClose })
  if (!data) return <Sheet open size="lg" onClose={onClose} title="Nachschau">{error ? error.message : <Spinner />}</Sheet>
  const done = data.status === 'done'
  const other = data.findings.filter((f) => f.checkId === null)
  const groups = [...Map.groupBy(data.checks, (k) => k.chapterTitle)]
  const answer = (k: Check, result: Check['result']) => (result === 'finding' && !data.findings.some((f) => f.checkId === k.id) ? setFinding({ check: k }) : check.mutate({ id: k.id, result, note: k.note }))
  return (
    <>
      <Sheet open size="lg" onClose={onClose} title={`Nachschau ${data.year}`} hint={`${data.inspector}, ${done ? `abgeschlossen am ${formatDate(data.finishedAt?.slice(0, 10))}` : `${data.checks.filter((k) => k.result).length} von ${data.checks.length} Punkten geprüft`}`} footer={<Actions>
        {!done && me.chief && <Button look="quiet" icon={Trash2} aria-label="Nachschau löschen" onClick={async () => (await confirm({ title: 'Nachschau löschen?', text: 'Ergebnisse und Maßnahmen gehen verloren.', action: 'Löschen', danger: true })) && remove.mutate({ id })} />}
        <Button icon={FileText} href={fileUrl(`/practice/inspections/${id}`)}>Bericht</Button>
        {!done && <Button look="primary" onClick={() => setClosing(true)}>Abschließen</Button>}
      </Actions>}>
        {done && <p className="whitespace-pre-wrap">{data.summary}</p>}
        <Heading actions={!done && <Button size="sm" look="quiet" busy={redraw.isPending} onClick={async () => (await confirm({ title: 'Stichprobe neu ziehen?', action: 'Neu ziehen' })) && redraw.mutate({ id, size: Math.max(1, data.orders.length || 5) })}>Neu ziehen</Button>}>Stichprobe</Heading>
        {data.orders.length === 0 ? <p className="text-muted">Es gibt keinen abgeschlossenen Auftrag, an dem {data.inspector} nicht beteiligt war.</p> : <ul>{data.orders.map((o) => <li key={o.id}><a className="flex justify-between gap-3 py-1.5 border-b border-line hover:text-accent" href={`/auftraege?id=${o.id}`} target="_blank" rel="noreferrer"><span className="truncate">{o.clientName}: {o.title}</span><span className="text-muted whitespace-nowrap">{o.userName}</span></a></li>)}</ul>}
        {groups.map(([title, checks]) => (
          <section key={title}>
            <Heading>{title}</Heading>
            {checks.map((k) => (
              <div key={k.id} className="py-2.5 border-t border-line grid gap-2">
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2"><span className="min-w-0 flex-1 basis-60">{k.title}{Boolean(k.sample) && <span className="block text-sm text-muted">An der Stichprobe prüfen</span>}</span>
                  {done ? <Badge tone={k.result === 'finding' ? 'warn' : k.result === 'ok' ? 'good' : 'plain'}>{answers.find((a) => a.value === k.result)?.label}</Badge> : <Segmented label={k.title} value={k.result ?? ''} onChange={(v) => answer(k, v as Check['result'])} items={answers.map((a) => ({ ...a }))} />}
                </div>
                {data.findings.filter((f) => f.checkId === k.id).map((f) => <FindingRow key={f.id} finding={f} onOpen={done ? undefined : () => setFinding({ check: k, finding: f })} />)}
                {done ? k.note && <p className="text-sm text-muted">{k.note}</p> : <Note check={k} />}
              </div>
            ))}
          </section>
        ))}
        {(!done || other.length > 0) && <section><Heading actions={!done && <Button size="sm" icon={Plus} onClick={() => setFinding({ check: null })}>Feststellung</Button>}>Was sonst auffiel</Heading><div className="grid gap-2">{other.map((f) => <FindingRow key={f.id} finding={f} onOpen={done ? undefined : () => setFinding({ check: null, finding: f })} />)}</div></section>}
      </Sheet>
      {finding && <FindingDialog inspectionId={id} {...finding} onClose={() => setFinding(null)} />}
      {closing && <CloseDialog data={data} onClose={() => setClosing(false)} />}
    </>
  )
}

const FindingRow = ({ finding: f, onOpen }: { finding: Finding; onOpen?: () => void }) => (
  <button type="button" disabled={!onOpen} onClick={onOpen} className="text-left rounded-md bg-sunken px-3 py-2"><span className="flex items-center gap-2"><Badge tone={tone[f.level]}>{findingLevels[f.level]}</Badge><span className="truncate">{f.title}</span></span><span className="block text-sm text-muted mt-1">{f.measure}, bis {formatDate(f.due)}{f.userName && `, ${f.userName}`}</span></button>
)

function Note({ check: k }: { check: Check }) {
  const [note, setNote] = useState(k.note)
  const save = api.practice.saveCheck.useMutation()
  return <div onBlur={() => note.trim() !== k.note && save.mutate({ id: k.id, result: k.result, note })}><TextInput aria-label={`Bemerkung zu: ${k.title}`} value={note} onChange={setNote} placeholder="Was haben Sie gesehen?" /></div>
}

function FindingDialog({ inspectionId, check, finding: f, onClose }: { inspectionId: number; check: Check | null; finding?: Finding; onClose: () => void }) {
  const [form, setForm] = useState({ level: f?.level ?? ('flaw' as keyof typeof findingLevels), title: f?.title ?? '', cause: f?.cause ?? '', measure: f?.measure ?? '', due: (f?.due ?? addDays(today(), 60)) as string | null, userId: f?.userId ?? null })
  const [error, setError] = useState<Problem>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveFinding.useMutation({ success: 'Gespeichert. Die Maßnahme steht bei den Aufgaben.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.practice.removeFinding.useMutation({ success: 'Feststellung gelöscht.', onSuccess: onClose })
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Dialog open size="lg" onClose={onClose} title="Feststellung" hint={check?.title} footer={<>{f && <Button look="quiet" className="mr-auto" icon={Trash2} aria-label="Feststellung löschen" onClick={() => remove.mutate({ id: f.id })} />}<Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="finding" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="finding" className="grid gap-3.5" onSubmit={() => (form.due ? save.mutate({ id: f?.id, inspectionId, checkId: check?.id ?? null, ...form, due: form.due }) : setError({ field: 'due', message: 'Bis wann?' }))}>
        {error && !['title', 'measure', 'due'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Was wurde festgestellt?" error={wrong('title')}><TextInput autoFocus value={form.title} onChange={(title) => set({ title })} /></Field>
        <Field label="Gewicht"><Segmented label="Gewicht" value={form.level} onChange={(level) => set({ level })} items={(Object.keys(findingLevels) as (keyof typeof findingLevels)[]).map((value) => ({ value, label: findingLevels[value] }))} /></Field>
        <Field label="Woran lag es?"><TextArea rows={2} value={form.cause} onChange={(cause) => set({ cause })} /></Field>
        <Field label="Maßnahme" error={wrong('measure')}><TextArea rows={2} value={form.measure} onChange={(measure) => set({ measure })} /></Field>
        <Fields><Field label="Wer"><StaffSelect value={form.userId} onChange={(userId) => set({ userId })} /></Field><Field label="Bis" error={wrong('due')}><DateInput value={form.due} onChange={(due) => set({ due })} /></Field></Fields>
      </Form>
    </Dialog>
  )
}

function CloseDialog({ data, onClose }: { data: Data; onClose: () => void }) {
  const [form, setForm] = useState({ summary: data.summary, violations: data.violations, consequences: data.consequences })
  const [error, setError] = useState<Problem>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveInspection.useMutation({ success: (_, i) => (i.finish ? 'Abgeschlossen. Die nächste steht im Fristenbuch.' : 'Gespeichert.'), onSuccess: onClose, onError: (e) => (setError(e), true) })
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Dialog open size="lg" onClose={onClose} title="Nachschau abschließen" hint="Danach lässt sie sich nicht mehr ändern. Die Maßnahmen laufen weiter." footer={<><Button busy={save.isPending} onClick={() => save.mutate({ id: data.id, ...form, finish: false })}>Entwurf speichern</Button><Button type="submit" form="close" look="primary" busy={save.isPending}>Abschließen</Button></>}>
      <Form id="close" className="grid gap-3.5" onSubmit={() => save.mutate({ id: data.id, ...form, finish: true })}>
        {error && !['summary', 'violations'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Ergebnis" error={wrong('summary')}><TextArea rows={4} value={form.summary} onChange={(summary) => set({ summary })} /></Field>
        {Boolean(data.audit) && <><Field label="Verstöße gegen Berufspflichten" error={wrong('violations')} hint="Nicht nur geringfügige. Gab es keine, schreiben Sie das (§ 55b Abs. 3 Satz 3 Nr. 3 WPO)."><TextArea rows={2} value={form.violations} onChange={(violations) => set({ violations })} /></Field><Field label="Folgen und Maßnahmen dazu"><TextArea rows={2} value={form.consequences} onChange={(consequences) => set({ consequences })} /></Field></>}
      </Form>
    </Dialog>
  )
}

function JudgeDialog({ measure: m, onClose }: { measure: Measure; onClose: () => void }) {
  const [form, setForm] = useState({ effective: 'yes' as 'yes' | 'no', note: '', measure: '', due: addDays(today(), 30) as string | null, userId: m.userId })
  const [error, setError] = useState<Problem>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.judgeFinding.useMutation({ success: 'Eingetragen.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const wrong = (field: string) => error?.field === field && error.message
  const no = form.effective === 'no'
  return (
    <Dialog open onClose={onClose} title="Hat die Maßnahme gewirkt?" hint={m.title} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="judge" look="primary" busy={save.isPending}>Eintragen</Button></>}>
      <Form id="judge" className="grid gap-3.5" onSubmit={() => save.mutate({ id: m.id, effective: !no, note: form.note, ...(no ? { measure: form.measure, due: form.due ?? undefined, userId: form.userId } : {}) })}>
        <Field label="Ergebnis"><Select value={form.effective} onChange={(effective) => set({ effective })} options={{ yes: 'Ja, erledigt', no: 'Nein, weitere Maßnahme' }} /></Field>
        <Field label="Woran sehen Sie das?" error={wrong('note')}><TextArea rows={2} value={form.note} onChange={(note) => set({ note })} /></Field>
        {no && <><Field label="Neue Maßnahme" error={wrong('measure')}><TextArea rows={2} value={form.measure} onChange={(measure) => set({ measure })} /></Field><Fields><Field label="Wer"><StaffSelect value={form.userId} onChange={(userId) => set({ userId })} /></Field><Field label="Bis"><DateInput value={form.due} onChange={(due) => set({ due })} /></Field></Fields></>}
      </Form>
    </Dialog>
  )
}
