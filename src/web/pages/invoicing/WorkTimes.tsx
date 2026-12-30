import { useEffect, useRef, useState } from 'react'
import { Clock, Play, Square, Trash2 } from 'lucide-react'
import { today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { formatMinutes, parseMinutes } from '~/core/practice/schedule.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Money, Select, Spacer, Stat, Stats, Switch, Table, TextInput, toast, Toolbar } from '../../kit/index.ts'
import { ActivitySelect, BilledBadge, dayText, DurationInput, type Project, ProjectInput, useActivities, WorkerInput, type WorkTime } from './projectParts.tsx'

/** Hours of the period: a timer or one line to type, and what is there already. */
export function WorkTimes({ projects }: { projects: Project[] }) {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('auftrag:write')
  const [projectId, setProjectId] = useState(0)
  const [editing, setEditing] = useState<WorkTime | null>(null)
  const { data } = api.invoicing.workTimes.use({ clientId: client.id, from: period.from, to: period.to })
  const timer = api.invoicing.workTimer.use({ clientId: client.id }, { refetchInterval: 60_000 })
  const rows = data?.filter((t) => !projectId || t.projectId === projectId)
  const total = (list: WorkTime[] | undefined) => formatMinutes(sum((list ?? []).map((t) => t.minutes)))
  const used = projects.filter((p) => data?.some((t) => t.projectId === p.id))
  return (
    <>
      {timer.data && <Running timer={timer.data} />}
      {mayWrite && <Entry projects={projects.filter((p) => !p.closed)} last={data?.[0]} running={Boolean(timer.data)} />}
      <Stats>
        <Stat label="Heute" value={total(data?.filter((t) => t.date === today()))} />
        <Stat label={period.label} value={total(rows)} delta={`davon ${total(rows?.filter((t) => t.billable))} abrechenbar`} />
        <Stat label="Wert" value={formatEuro(sum((rows ?? []).map((t) => t.value)))} delta={`${formatEuro(sum((rows ?? []).filter((t) => !t.docId).map((t) => t.value)))} noch offen`} />
      </Stats>
      {used.length > 1 && <Toolbar><Select aria-label="Projekt" className="w-72!" value={projectId} options={[{ value: 0, label: 'Alle Projekte' }, ...used.map((p) => ({ value: p.id, label: p.name }))]} onChange={setProjectId} /><Spacer /></Toolbar>}
      <Card flush>
        <Table rows={rows} rowKey={(t) => t.id} height="max(360px, calc(100dvh - 500px))" onRow={mayWrite ? (t) => (t.docId ? toast(t.invoice ? `Steht auf der Rechnung ${t.invoice}.` : 'Steht schon auf einem Rechnungsentwurf.') : setEditing(t)) : undefined}
          empty={<Empty icon={Clock} title={`Keine Zeiten in ${period.label}`}>{mayWrite ? 'Tragen Sie oben Dauer und Projekt ein, oder starten Sie die Uhr.' : 'Andere Monate wählen Sie oben in der Leiste.'}</Empty>} columns={[
            { key: 'date', label: 'Tag', type: 'date', width: 130, render: (t) => dayText(t.date) },
            { key: 'project', label: 'Projekt', className: 'md:whitespace-nowrap', render: (t) => <>{t.project}<span className="block md:hidden text-sm text-muted">{t.worker}{t.text && `, ${t.text}`}</span></> },
            { key: 'worker', label: 'Person', width: 150, wide: true },
            { key: 'activity', label: 'Leistung', wide: true, value: (t) => [t.activity ?? 'Arbeitszeit', t.text].filter(Boolean).join(': '), render: (t) => <span className="block max-w-[320px] truncate">{t.activity ?? 'Arbeitszeit'}{t.text && <span className="text-muted">: {t.text}</span>}</span> },
            { key: 'invoice', label: 'Rechnung', width: 130, wide: true, render: (t) => <BilledBadge row={t} /> },
            { key: 'minutes', label: 'Zeit', type: 'number', width: 80, render: (t) => formatMinutes(t.minutes), total: total(rows) },
            { key: 'value', label: 'Wert', type: 'money', width: 120, wide: true, total: true, render: (t) => (t.billable && t.rate === null ? <Badge tone="warn">Satz fehlt</Badge> : t.billable ? <Money cents={t.value} /> : null) },
          ]} />
      </Card>
      {editing && <TimeDialog time={editing} projects={projects} onClose={() => setEditing(null)} />}
    </>
  )
}

function Running({ timer }: { timer: NonNullable<Out<'invoicing', 'workTimer'>> }) {
  const client = useClient()
  const [, tick] = useState(0)
  useEffect(() => {
    const beat = setInterval(() => tick((n) => n + 1), 10_000)
    return () => clearInterval(beat)
  }, [])
  const stop = api.invoicing.stopWorkTimer.useMutation({ success: (r, i) => (i.discard ? 'Verworfen' : r.id ? 'Zeit eingetragen' : 'Unter einer Minute, nichts eingetragen') })
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-2xl font-semibold tabular-nums">{formatMinutes(Math.max(0, Math.floor((Date.now() - Date.parse(timer.startedAt)) / 60_000)))}</span>
        <span className="min-w-0 flex-1"><span className="block truncate">{timer.project}</span><span className="block text-sm text-muted truncate">{[timer.worker, timer.activity ?? 'Arbeitszeit', timer.text].filter(Boolean).join(', ')}</span></span>
        <Button look="quiet" icon={Trash2} aria-label="Laufende Zeit verwerfen" onClick={() => stop.mutate({ clientId: client.id, discard: true })} />
        <Button look="primary" icon={Square} busy={stop.isPending} onClick={() => stop.mutate({ clientId: client.id })}>Stoppen und eintragen</Button>
      </div>
    </Card>
  )
}

/** One line, all by keyboard: day, duration, project, person, activity, text, Enter. Project and person stay for the next one. */
function Entry({ projects, last, running }: { projects: Project[]; last?: WorkTime; running: boolean }) {
  const client = useClient()
  const activities = useActivities()
  const workers = api.invoicing.workers.use({ clientId: client.id }).data ?? []
  const first = useRef<HTMLInputElement>(null)
  const [form, setForm] = useState<{ date: string; projectId: number | null; workerId: number | null; articleId: number | null; text: string }>({ date: today(), projectId: null, workerId: null, articleId: null, text: '' })
  const [duration, setDuration] = useState('')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const active = workers.filter((w) => w.active)
  const values = { ...form, projectId: form.projectId ?? (projects.length === 1 ? projects[0]!.id : null), workerId: form.workerId ?? last?.workerId ?? (active.length === 1 ? active[0]!.id : null) }
  const options = { onError: (e: { field?: string; message: string }) => (setError(e), true) }
  const save = api.invoicing.saveWorkTime.useMutation({ ...options, success: (r) => (r.unpriced ? 'Eingetragen. Für die Rechnung fehlt noch ein Stundensatz.' : 'Zeit eingetragen'), onSuccess: () => (setDuration(''), setForm({ ...form, ...values, text: '' }), first.current?.focus()) })
  const start = api.invoicing.startWorkTimer.useMutation({ ...options, success: (r) => (r.saved ? 'Vorige Zeit eingetragen, die neue läuft' : 'Die Uhr läuft'), onSuccess: () => setForm({ ...form, ...values, text: '' }) })
  const submit = (timer: boolean) => {
    const { projectId, workerId, date, ...rest } = values
    if (!projectId) return setError({ field: 'projectId', message: 'Bitte ein Projekt wählen' })
    if (!workerId) return setError({ field: 'workerId', message: 'Bitte eine Person wählen' })
    const entry = { clientId: client.id, projectId, workerId, ...rest, text: rest.text || null }
    if (timer) return start.mutate(entry)
    const minutes = parseMinutes(duration)
    if (minutes === null) return setError({ field: 'minutes', message: 'Dauer als 1:30, 1,5 oder 90m' })
    save.mutate({ ...entry, date, minutes })
  }
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Card>
      <Form onSubmit={() => submit(false)} className="grid gap-3 grid-cols-2 lg:grid-cols-[108px_84px_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)_auto] items-start">
        <Field label="Tag" error={wrong('date')}><DateInput value={form.date} onChange={(date) => date && set({ date })} /></Field>
        <Field label="Dauer" error={wrong('minutes')}><DurationInput inputRef={first} value={duration} onChange={(v) => (setDuration(v), setError(null))} /></Field>
        <Field label="Projekt" error={wrong('projectId')}><ProjectInput value={values.projectId} projects={projects} onChange={(projectId) => set({ projectId })} /></Field>
        <Field label="Person" error={wrong('workerId')}><WorkerInput value={values.workerId} workers={workers} onChange={(workerId) => set({ workerId })} /></Field>
        <Field label="Leistung" error={wrong('articleId')}><ActivitySelect value={form.articleId} activities={activities} onChange={(articleId) => set({ articleId })} /></Field>
        <Field label="Was" error={error && !error.field ? error.message : undefined}><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
        <div className="flex gap-2 max-lg:col-span-2 lg:pt-6">
          <Button type="submit" look="primary" busy={save.isPending}>Eintragen</Button>
          <Button icon={Play} busy={start.isPending} title={running ? 'Trägt die laufende Zeit ein und beginnt eine neue' : 'Zeit ab jetzt messen'} onClick={() => submit(true)}>Start</Button>
        </div>
      </Form>
    </Card>
  )
}

function TimeDialog({ time, projects, onClose }: { time: WorkTime; projects: Project[]; onClose: () => void }) {
  const client = useClient()
  const activities = useActivities()
  const workers = api.invoicing.workers.use({ clientId: client.id }).data ?? []
  const [form, setForm] = useState({ date: time.date, projectId: time.projectId as number | null, workerId: time.workerId as number | null, articleId: time.articleId, text: time.text ?? '', billable: Boolean(time.billable) })
  const [duration, setDuration] = useState(formatMinutes(time.minutes))
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.invoicing.saveWorkTime.useMutation({ success: 'Zeit geändert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.invoicing.removeWorkTime.useMutation({ success: 'Zeit gelöscht', onSuccess: onClose })
  const submit = () => {
    const minutes = parseMinutes(duration)
    if (minutes === null) return setError({ field: 'minutes', message: 'Dauer als 1:30, 1,5 oder 90m' })
    if (!form.projectId || !form.workerId) return setError({ message: 'Projekt und Person fehlen.' })
    save.mutate({ clientId: client.id, id: time.id, ...form, projectId: form.projectId, workerId: form.workerId, text: form.text || null, minutes })
  }
  return (
    <Dialog open title="Zeit ändern" onClose={onClose} footer={<>
      <Button look="danger" icon={Trash2} aria-label="Zeit löschen" className="mr-auto" onClick={async () => { if (await confirm({ title: 'Zeit löschen?', action: 'Löschen', danger: true })) remove.mutate({ clientId: client.id, id: time.id }) }} />
      <Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="worktime" busy={save.isPending}>Speichern</Button>
    </>}>
      <Form id="worktime" onSubmit={submit} className="grid gap-4">
        <Fields>
          <Field label="Tag"><DateInput value={form.date} onChange={(date) => date && set({ date })} /></Field>
          <Field label="Dauer" error={error?.field === 'minutes' && error.message}><DurationInput value={duration} onChange={(v) => (setDuration(v), setError(null))} /></Field>
          <Field label="Projekt" error={error?.field === 'projectId' && error.message}><ProjectInput value={form.projectId} projects={projects.filter((p) => !p.closed || p.id === time.projectId)} onChange={(projectId) => set({ projectId })} /></Field>
          <Field label="Person"><WorkerInput value={form.workerId} workers={workers} onChange={(workerId) => set({ workerId })} /></Field>
        </Fields>
        <Field label="Leistung"><ActivitySelect value={form.articleId} activities={activities} onChange={(articleId) => set({ articleId })} /></Field>
        <Field label="Was" error={error && !['minutes', 'projectId'].includes(error.field ?? '') && error.message}><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
        <Switch label="Kommt auf die Rechnung" checked={form.billable} onChange={(billable) => set({ billable })} />
      </Form>
    </Dialog>
  )
}
