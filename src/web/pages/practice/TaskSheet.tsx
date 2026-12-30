import { useState } from 'react'
import { ArrowUpRight, Pencil, Printer, SkipForward, Trash2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { repeats, roles, taskStates } from '~/server/modules/practice/kinds.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { Badge, Button, Callout, confirm, cx, DateInput, Dialog, Facts, Field, Fields, Form, Progress, Segmented, Select, Sheet, Spinner, Switch, TextArea, TextInput } from '../../kit/index.ts'
import { ClientInput, Due, EngagementSelect, Heading, History, StaffSelect, when } from './parts.tsx'

type Detail = Out<'practice', 'task'>
type Step = Detail['steps'][number]
const events: Record<string, string> = { created: 'Angelegt', done: 'Erledigt', reopened: 'Wieder geöffnet', state: 'Stand', assigned: 'Zugewiesen an', due: 'Termin', stepReopened: 'Schritt wieder offen' }

export function TaskSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const mayWrite = useCan('kanzlei:write')
  const { data, error } = api.practice.task.use({ id }, { keepPrevious: false })
  const [editing, setEditing] = useState(false)
  const [comment, setComment] = useState('')
  const [step, setStep] = useState('')
  const move = api.practice.moveTask.useMutation({ success: (o, i) => (o.nextId ? 'Erledigt. Die nächste Aufgabe ist angelegt.' : i.status === 'done' ? 'Aufgabe erledigt.' : '') || 'Gespeichert.', onSuccess: (_, i) => i.status === 'done' && onClose() })
  const remove = api.practice.removeTask.useMutation({ success: 'Aufgabe gelöscht.', onSuccess: onClose })
  const say = api.practice.comment.useMutation({ onSuccess: () => setComment('') })
  const addStep = api.practice.addStep.useMutation({ onSuccess: () => setStep('') })
  if (!data) return <Sheet open onClose={onClose} title="Aufgabe">{error ? error.message : <Spinner />}</Sheet>
  const { task: t, steps, log } = data
  const open = t.status !== 'done'
  const left = steps.filter((s) => s.required && !s.state).length
  return (
    <>
      <Sheet open onClose={onClose} size="lg" title={t.title} hint={t.clientName ?? 'Kanzlei'}
        footer={mayWrite && <>
          <Button look="quiet" icon={Trash2} aria-label="Aufgabe löschen" onClick={async () => (await confirm({ title: 'Aufgabe löschen?', text: t.title, action: 'Löschen', danger: true })) && remove.mutate({ id })} />
          <Button icon={Pencil} onClick={() => setEditing(true)}>Bearbeiten</Button>
          {open ? <Button look="primary" busy={move.isPending} disabled={left > 0} onClick={() => move.mutate({ id, status: 'done' })}>{left > 0 ? `Noch ${left} ${left === 1 ? 'Schritt' : 'Schritte'}` : 'Erledigt'}</Button> : <Button onClick={() => move.mutate({ id, status: 'doing' })}>Wieder öffnen</Button>}
        </>}>
        <div className="grid gap-4">
          {open && mayWrite && <div><Segmented label="Stand" value={t.status} onChange={(status) => move.mutate({ id, status })} items={(['open', 'doing', 'waiting'] as const).map((value) => ({ value, label: taskStates[value] }))} /></div>}
          <Facts columns={2} items={[['Bis', <Due key="d" date={t.due} done={!open} />], ['Zuständig', t.userName ?? 'niemand'], ['Wiederholung', t.repeat && repeats[t.repeat]], ['Erledigt', t.doneAt && formatDate(t.doneAt.slice(0, 10))], ['Ablauf', t.procedureKey && `Version ${t.procedureVersion}`]]} />
          {t.text && <p className="whitespace-pre-wrap">{t.text}</p>}
          {t.link && <div><Button size="sm" href={`~${t.link}`} icon={ArrowUpRight}>Seite öffnen</Button></div>}
        </div>
        <Heading actions={t.procedureKey && <Button size="sm" look="quiet" icon={Printer} href={fileUrl(`/practice/tasks/${id}/proof`)}>Nachweis drucken</Button>}>Schritte{steps.length > 0 && <span className="ml-2 font-normal text-muted">{steps.filter((s) => s.state).length} von {steps.length}</span>}</Heading>
        {steps.length > 0 && <div className="mb-2"><Progress value={steps.filter((s) => s.state).length / steps.length} /></div>}
        <ul>{steps.map((s) => <StepLine key={s.id} step={s} clientId={t.clientId} locked={!open || !mayWrite} own={!t.procedureKey} />)}</ul>
        {open && mayWrite && <Form className="flex gap-2 mt-2" onSubmit={() => step.trim() && addStep.mutate({ taskId: id, title: step })}><TextInput aria-label="Neuer Schritt" value={step} onChange={setStep} placeholder="Schritt ergänzen" />{step.trim() && <Button type="submit" busy={addStep.isPending}>Ergänzen</Button>}</Form>}
        <Heading>Kommentare und Verlauf</Heading>
        <History entries={log.map((l) => (l.action === 'comment' ? { ...l, text: <span className="whitespace-pre-wrap">{l.text}</span> } : { ...l, text: <span className="text-muted">{`${events[l.action] ?? l.action}${l.text ? `: ${l.text}` : ''}`}</span> }))} />
        {mayWrite && (
          <Form className="mt-3 grid gap-2" onSubmit={() => comment.trim() && say.mutate({ id, text: comment })}>
            <TextArea aria-label="Kommentar" rows={2} value={comment} onChange={setComment} placeholder="Kommentar schreiben" onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && comment.trim() && (e.preventDefault(), say.mutate({ id, text: comment }))} />
            {comment.trim() && <div className="flex justify-end"><Button type="submit" size="sm" busy={say.isPending}>Kommentieren</Button></div>}
          </Form>
        )}
      </Sheet>
      {editing && <TaskForm task={t} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
    </>
  )
}

function StepLine({ step: s, clientId, locked, own }: { step: Step; clientId: number | null; locked: boolean; own: boolean }) {
  const [, navigate] = useLocation()
  const [skipping, setSkipping] = useState(false)
  const [note, setNote] = useState('')
  const set = api.practice.setStep.useMutation({ onSuccess: () => setSkipping(false) })
  const remove = api.practice.removeStep.useMutation()
  const link = s.link && (!s.link.includes(':clientId') || clientId) ? s.link.replace(':clientId', String(clientId)) : null
  return (
    <li className="group border-b border-line last:border-0 py-2 flex gap-3">
      <input type="checkbox" aria-label={s.title} className="size-4 mt-0.5 shrink-0 accent-(--accent)" checked={s.state === 'done'} disabled={locked || set.isPending} onChange={(e) => set.mutate({ id: s.id, state: e.target.checked ? 'done' : null })} />
      <div className="min-w-0 flex-1">
        <div className={cx(s.state && 'text-muted', s.state === 'skipped' && 'line-through')}>{s.title}{!s.required && <span className="text-sm text-faint ml-2">falls nötig</span>}</div>
        {!s.state && s.hint && <div className="text-sm text-muted">{s.hint}</div>}
        {s.state && <div className="text-sm text-faint">{s.state === 'skipped' ? 'Entfällt' : 'Erledigt'}, {s.name}, {when(s.doneAt)}{s.note && <span className="block">{s.note}</span>}</div>}
        {skipping && <Form className="flex gap-2 mt-1.5" onSubmit={() => set.mutate({ id: s.id, state: 'skipped', note })}><TextInput autoFocus aria-label="Grund" value={note} onChange={setNote} placeholder="Warum entfällt der Schritt?" /><Button type="submit" busy={set.isPending}>Auslassen</Button></Form>}
      </div>
      <div className="flex items-start gap-1 shrink-0">
        {s.role && roles[s.role as keyof typeof roles] && !s.state && <span className="max-md:hidden"><Badge>{roles[s.role as keyof typeof roles]}</Badge></span>}
        {link && !s.state && <Button size="sm" look="quiet" icon={ArrowUpRight} aria-label="Seite dazu öffnen" onClick={() => navigate(`~${link}`)} />}
        {!s.state && !locked && !skipping && <Button size="sm" look="quiet" icon={SkipForward} aria-label="Schritt auslassen" onClick={() => (s.required ? setSkipping(true) : set.mutate({ id: s.id, state: 'skipped' }))} />}
        {own && !locked && !s.state && <Button size="sm" look="quiet" icon={Trash2} aria-label="Schritt entfernen" onClick={() => remove.mutate({ id: s.id })} />}
        {s.state === 'skipped' && !locked && <Button size="sm" look="quiet" onClick={() => set.mutate({ id: s.id, state: null })}>Zurück</Button>}
      </div>
    </li>
  )
}

export function TaskForm({ task, clientId = null, engagementId = null, onClose, onSaved }: { task?: Detail['task']; clientId?: number | null; engagementId?: number | null; onClose: () => void; onSaved: (id: number) => void }) {
  const me = useMe()
  const [form, setForm] = useState({ title: task?.title ?? '', text: task?.text ?? '', clientId: task ? task.clientId : clientId, engagementId: task ? task.engagementId : engagementId, userId: task ? task.userId : (me.id as number | null), due: task?.due ?? null, important: Boolean(task?.important), repeat: task?.repeat ?? null, link: task?.link ?? null })
  const [steps, setSteps] = useState('')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveTask.useMutation({ success: task ? 'Aufgabe geändert.' : 'Aufgabe angelegt.', onSuccess: (o) => onSaved(o.id), onError: (e) => (setError(e), true) })
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Dialog open onClose={onClose} title={task ? 'Aufgabe bearbeiten' : 'Neue Aufgabe'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="task" look="primary" busy={save.isPending}>{task ? 'Speichern' : 'Anlegen'}</Button></>}>
      <Form id="task" className="grid gap-3.5" onSubmit={() => save.mutate({ ...form, id: task?.id, text: form.text || null, steps: task ? undefined : steps.split('\n').map((s) => s.replace(/^[-•]\s*/, '').trim()).filter(Boolean) })}>
        {error && !['title', 'due', 'engagementId'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Was ist zu tun?" error={wrong('title')}><TextInput autoFocus value={form.title} onChange={(title) => set({ title })} /></Field>
        <Fields>
          <Field label="Mandant"><ClientInput value={form.clientId} onChange={(id) => set({ clientId: id, engagementId: null })} none="Kanzlei" /></Field>
          <Field label="Auftrag" error={wrong('engagementId')}><EngagementSelect clientId={form.clientId} value={form.engagementId} onChange={(id) => set({ engagementId: id })} /></Field>
          <Field label="Zuständig"><StaffSelect value={form.userId} onChange={(userId) => set({ userId })} /></Field>
          <Field label="Bis" error={wrong('due')}><DateInput value={form.due} onChange={(due) => set({ due })} /></Field>
          <Field label="Wiederholung"><Select value={form.repeat ?? undefined} empty="Einmalig" onChange={(repeat) => set({ repeat: repeat || null })} options={Object.entries(repeats).map(([value, label]) => ({ value: value as keyof typeof repeats, label }))} /></Field>
        </Fields>
        <Switch checked={form.important} onChange={(important) => set({ important })} label="Wichtig" />
        <Field label="Notiz"><TextArea rows={2} value={form.text} onChange={(text) => set({ text })} /></Field>
        {!task && <Field label="Schritte" hint="Eine Zeile je Schritt."><TextArea rows={3} value={steps} onChange={setSteps} /></Field>}
      </Form>
    </Dialog>
  )
}
