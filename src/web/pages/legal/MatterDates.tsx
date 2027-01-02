import { useState } from 'react'
import { CalendarPlus, Check, Plus } from 'lucide-react'
import { formatDate, localDay, today } from '~/core/dates.ts'
import { type HearingKind, hearingKinds } from '~/core/legal/labels.ts'
import { states } from '~/core/advisory/calc/types.ts'
import { computePeriod, latestStart, periodGroups, periodRule } from '~/core/legal/periods.ts'
import { api, type ApiError } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Card, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Segmented, Select, Switch, Table, TextArea, TextInput } from '../../kit/index.ts'
import { Due, StaffSelect } from '../practice/parts.tsx'
import type { MatterData, TabProps } from './Matter.tsx'
import { time } from './Matters.tsx'

type Deadline = MatterData['deadlines'][number]
type Hearing = MatterData['hearings'][number]
const progress = { open: 'offen', check: 'zweite Prüfung', done: 'erledigt', void: 'gestrichen' } as Record<string, string>

export function MatterDates({ matter, mayWrite }: TabProps) {
  const [adding, setAdding] = useState(false)
  const [hearing, setHearing] = useState<Hearing | 'new' | null>(null)
  const [tasking, setTasking] = useState(false)
  const complete = api.practice.completeDeadlines.useMutation({ success: (r) => (r.waiting ? 'Erledigt. Eine zweite Person prüft noch.' : 'Erledigt') })
  const finish = api.practice.moveTask.useMutation({ success: 'Erledigt' })
  const short = (d: Deadline) => d.title.replace(`, ${matter.number} ${matter.title}`, '').replace(`, ${matter.number}`, '')
  return (
    <>
      <Card title="Fristen" flush actions={mayWrite && <Button size="sm" look="primary" icon={Plus} onClick={() => setAdding(true)}>Frist</Button>}>
        <Table<Deadline>
          rows={matter.deadlines} rowKey={(d) => d.id} rowClass={(d) => (d.status === 'void' || d.status === 'done' ? 'text-faint' : undefined)} empty={<Empty title="Keine Fristen" />}
          columns={[
            { key: 'due', label: 'Ablauf', width: 110, render: (d) => <Due date={d.due} done={d.status !== 'open'} /> }, { key: 'notice', label: 'Vorfrist', type: 'date', wide: true, width: 110 },
            { key: 'title', label: 'Frist', render: (d) => <span className="block min-w-0 py-1"><span className="font-medium">{short(d)}</span>{d.note && <span className="block text-sm text-muted">{d.note}</span>}</span> },
            { key: 'userName', label: 'Zuständig', wide: true }, { key: 'status', label: 'Stand', render: (d) => <Badge tone={d.status === 'check' ? 'warn' : 'plain'}>{progress[d.status]}</Badge> },
            { key: 'done', label: '', sortable: false, width: 120, render: (d) => (d.status === 'open' && mayWrite ? <Button size="sm" icon={Check} busy={complete.isPending} onClick={async () => (await confirm({ title: `${short(d)} erledigt?`, text: 'Erst bestätigen, wenn der Schriftsatz nachweislich raus ist. Danach sieht eine zweite Person darüber.', action: 'Erledigt' })) && complete.mutate({ ids: [d.id] })}>Erledigt</Button> : <Button size="sm" look="quiet" href={`/fristen?id=${d.id}`}>Öffnen</Button>) },
          ]}
        />
      </Card>
      <Card title="Termine" flush actions={mayWrite && <Button size="sm" icon={CalendarPlus} onClick={() => setHearing('new')}>Termin</Button>}>
        <Table<Hearing>
          rows={matter.hearings} rowKey={(h) => h.id} onRow={mayWrite ? setHearing : undefined} rowClass={(h) => (h.state === 'planned' ? undefined : 'text-faint')} empty={<Empty title="Keine Termine" />}
          columns={[
            { key: 'at', label: 'Wann', width: 190, render: (h) => time(h.at) }, { key: 'kind', label: 'Art', value: (h) => hearingKinds[h.kind as HearingKind], render: (h) => <span className="block py-1"><span className="font-medium">{hearingKinds[h.kind as HearingKind]}</span>{(h.result ?? h.note) && <span className="block text-sm text-muted">{h.result ?? h.note}</span>}</span> },
            { key: 'place', label: 'Ort', wide: true }, { key: 'userName', label: 'Wer', wide: true }, { key: 'state', label: 'Stand', render: (h) => <Badge>{{ planned: 'geplant', done: 'war', cancelled: 'aufgehoben' }[h.state]}</Badge> },
          ]}
        />
      </Card>
      <Card title="Aufgaben" flush actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setTasking(true)}>Aufgabe</Button>}>
        <Table<MatterData['tasks'][number]>
          rows={matter.tasks} rowKey={(t) => t.id} rowClass={(t) => (t.status === 'done' ? 'text-faint' : undefined)} empty={<Empty title="Keine Aufgaben" />}
          columns={[{ key: 'due', label: 'Bis', width: 110, render: (t) => <Due date={t.due} done={t.status === 'done'} /> }, { key: 'title', label: 'Aufgabe', value: (t) => t.title.replace(` (${matter.number})`, '') }, { key: 'userName', label: 'Zuständig', wide: true }, { key: 'done', label: '', width: 120, sortable: false, render: (t) => t.status !== 'done' && mayWrite && <Button size="sm" icon={Check} onClick={() => finish.mutate({ id: t.id, status: 'done' })}>Erledigt</Button> }]}
        />
      </Card>
      {adding && <PeriodDialog matter={matter} onClose={() => setAdding(false)} />}
      {hearing && <HearingDialog matter={matter} hearing={hearing === 'new' ? null : hearing} onClose={() => setHearing(null)} />}
      {tasking && <TaskDialog matter={matter} onClose={() => setTasking(false)} />}
    </>
  )
}

function PeriodDialog({ matter, onClose }: { matter: MatterData; onClose: () => void }) {
  const me = useMe()
  const [mode, setMode] = useState<'law' | 'set'>('law')
  const [key, setKey] = useState('berufung')
  const [event, setEvent] = useState<string | null>(today())
  const [linked, setLinked] = useState(true)
  const [userId, setUserId] = useState<number | null>(matter.userId ?? me.id)
  const [title, setTitle] = useState('')
  const [due, setDue] = useState<string | null>(null)
  const [strict, setStrict] = useState(true)
  const [error, setError] = useState<ApiError | null>(null)
  const done = { success: 'Frist steht im Fristenbuch', onSuccess: onClose, onError: (e: ApiError) => (setError(e), Boolean(e.field)) }
  const byLaw = api.legal.addPeriod.useMutation(done)
  const bySet = api.legal.addDate.useMutation(done)
  const rule = periodRule(key)!
  const other = rule.with ? periodRule(rule.with) : undefined
  const list = event ? [rule, ...(other && linked ? [other] : [])].map((r) => computePeriod(r, event, matter.state)) : []
  const save = () => (mode === 'law' ? event && byLaw.mutate({ matterId: matter.id, rule: key, event, linked, userId }) : due && bySet.mutate({ matterId: matter.id, title, due, strict, userId }))
  return (
    <Dialog open onClose={onClose} title="Frist eintragen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="period" busy={byLaw.isPending || bySet.isPending} disabled={mode === 'law' ? !event : !due || !title.trim()}>Eintragen</Button></>}>
      <Form id="period" onSubmit={save} className="grid gap-4">
        <Segmented label="Art der Frist" value={mode} onChange={setMode} items={[{ value: 'law', label: 'Nach Gesetz berechnen' }, { value: 'set', label: 'Vom Gericht gesetzt' }]} />
        {mode === 'law' ? (
          <>
            <Field label="Frist">
              <select aria-label="Frist" className="control" value={key} onChange={(e) => setKey(e.target.value)}>
                {Object.values(periodGroups).map((g) => <optgroup key={g.label} label={g.label}>{g.periods.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</optgroup>)}
              </select>
            </Field>
            <Fields><Field label={rule.start} hint="Tag aus dem Empfangsbekenntnis oder von der Zustellungsurkunde"><DateInput value={event} onChange={setEvent} /></Field><Field label="Zuständig"><StaffSelect value={userId} onChange={setUserId} /></Field></Fields>
            {other && <Switch checked={linked} onChange={setLinked} label={`Auch: ${other.label}`} />}
            {list.map((p) => (
              <div key={p.rule.key} className="rounded-md bg-sunken px-3.5 py-3">
                <p className="flex flex-wrap justify-between gap-x-4"><span className="font-medium">{p.rule.label}</span><span className="font-semibold">{formatDate(p.due)}</span></p>
                <p className="text-sm text-muted">{p.rule.law}{p.rule.strict && ', Notfrist'}. Vorfrist {formatDate(p.notice)}.{p.due !== p.statutory && ` Rechnerisch ${formatDate(p.statutory)}, das ist kein Werktag.`}{p.rule.note && ` ${p.rule.note}`}</p>
              </div>
            ))}
            {event && latestStart(rule, event) && <p className="text-sm text-muted">Fehlt die Zustellung, beginnt die Frist spätestens {rule.latest} Monate nach der Verkündung.</p>}
          </>
        ) : (
          <>
            <Field label="Was ist zu tun?" error={error?.field === 'title' ? error.message : undefined}><TextInput value={title} onChange={setTitle} placeholder="z. B. Stellungnahme zum Gutachten" /></Field>
            <Fields><Field label="Ablauf"><DateInput value={due} onChange={setDue} /></Field><Field label="Zuständig"><StaffSelect value={userId} onChange={setUserId} /></Field></Fields>
            <Switch checked={strict} onChange={setStrict} label="Mit zweiter Prüfung" hint="Eine andere Person bestätigt, dass die Frist gewahrt ist" />
          </>
        )}
        {mode === 'law' && <p className="text-sm text-muted">Gerechnet mit den Feiertagen in {states[matter.state]}. Rechtsmittelbelehrung und Verfügungen des Gerichts gehen vor.</p>}
      </Form>
    </Dialog>
  )
}

function HearingDialog({ matter, hearing, onClose }: { matter: MatterData; hearing: Hearing | null; onClose: () => void }) {
  const me = useMe()
  const [day, setDay] = useState<string | null>(localDay(hearing?.at) ?? null)
  const [clock, setClock] = useState(hearing?.at.slice(11, 16) ?? '09:00')
  const [form, setForm] = useState({ kind: (hearing?.kind ?? 'hearing') as HearingKind, place: hearing?.place ?? matter.court, userId: hearing ? hearing.userId : (matter.userId ?? me.id), note: hearing?.note ?? null, state: hearing?.state ?? ('planned' as const), result: hearing?.result ?? null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.legal.saveHearing.useMutation({ success: 'Termin gespeichert', onSuccess: onClose })
  const remove = api.legal.removeHearing.useMutation({ success: 'Termin gelöscht', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={hearing ? 'Termin' : 'Termin eintragen'} footer={<>{hearing && <Button look="danger" className="mr-auto" onClick={async () => (await confirm({ title: 'Termin löschen?', text: 'Ein aufgehobener Termin bleibt besser mit diesem Stand in der Akte.', action: 'Löschen', danger: true })) && remove.mutate({ id: hearing.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="hearing" busy={save.isPending} disabled={!day || !clock}>Speichern</Button></>}>
      <Form id="hearing" onSubmit={() => day && save.mutate({ id: hearing?.id, matterId: matter.id, at: `${day}T${clock}`, ...form })} className="grid gap-4">
        <Fields>
          <Field label="Tag"><DateInput value={day} onChange={setDay} /></Field>
          <Field label="Uhrzeit"><TextInput type="time" value={clock} onChange={setClock} /></Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind })} options={hearingKinds} /></Field>
          <Field label="Wer geht hin?"><StaffSelect value={form.userId} onChange={(userId) => set({ userId })} /></Field>
          <div className="sm:col-span-2"><Field label="Ort"><TextInput value={form.place} onChange={(v) => set({ place: v || null })} placeholder="Gericht, Saal" /></Field></div>
          <div className="sm:col-span-2"><Field label="Notiz"><TextArea rows={2} value={form.note} onChange={(v) => set({ note: v || null })} /></Field></div>
          {hearing && <Field label="Stand"><Select value={form.state} onChange={(state) => set({ state })} options={{ planned: 'geplant', done: 'hat stattgefunden', cancelled: 'aufgehoben' }} /></Field>}
          {hearing && form.state === 'done' && <div className="sm:col-span-2"><Field label="Ergebnis"><TextArea rows={3} value={form.result} onChange={(v) => set({ result: v || null })} /></Field></div>}
        </Fields>
      </Form>
    </Dialog>
  )
}

function TaskDialog({ matter, onClose }: { matter: MatterData; onClose: () => void }) {
  const me = useMe()
  const [title, setTitle] = useState('')
  const [due, setDue] = useState<string | null>(null)
  const [userId, setUserId] = useState<number | null>(matter.userId ?? me.id)
  const add = api.legal.addTask.useMutation({ success: 'Aufgabe angelegt', onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Aufgabe" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="task" busy={add.isPending} disabled={title.trim().length < 2}>Anlegen</Button></>}>
      <Form id="task" onSubmit={() => add.mutate({ matterId: matter.id, title, due, userId })} className="grid gap-4"><Field label="Was ist zu tun?"><TextInput value={title} onChange={setTitle} /></Field><Field label="Bis"><DateInput value={due} onChange={setDue} /></Field><Field label="Zuständig"><StaffSelect value={userId} onChange={setUserId} /></Field></Form>
    </Dialog>
  )
}
