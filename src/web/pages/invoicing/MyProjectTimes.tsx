import { useState } from 'react'
import { ChevronLeft, ChevronRight, Clock, Trash2 } from 'lucide-react'
import { addMonths, endOfMonth, formatMonth, today } from '~/core/dates.ts'
import { sum } from '~/core/money.ts'
import { formatMinutes, parseMinutes } from '~/core/practice/schedule.ts'
import { api } from '../../api.ts'
import { Badge, Button, Card, DateInput, Empty, Field, Form, Spinner, TextInput } from '../../kit/index.ts'
import { SelfPage, useJob } from '../hr/self/frame.tsx'
import { ActivitySelect, dayText, DurationInput, ProjectInput } from './projectParts.tsx'

/** Employee area: own hours on projects of the employer. */
export default function MyProjectTimes() {
  const jobs = useJob()
  const { job } = jobs
  const now = today().slice(0, 7)
  const [month, setMonth] = useState(now)
  const { data } = api.invoicing.myProjects.use({ job, from: `${month}-01`, to: endOfMonth(`${month}-01`) })
  const [form, setForm] = useState<{ id?: number; date: string; projectId: number | null; articleId: number | null; text: string }>({ date: today(), projectId: null, articleId: null, text: '' })
  const [duration, setDuration] = useState('')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const clear = () => (setForm({ ...form, id: undefined, text: '' }), setDuration(''), setError(null))
  const save = api.invoicing.mySaveProjectTime.useMutation({ success: 'Gespeichert', onSuccess: clear, onError: (e) => (setError(e), true) })
  const remove = api.invoicing.myRemoveProjectTime.useMutation({ success: 'Gelöscht', onSuccess: clear })
  if (data === undefined) return <Spinner />
  if (data === null) return <SelfPage jobs={jobs} title="Projektzeiten"><Card><Empty icon={Clock} title="Für Sie werden keine Projektzeiten erfasst.">Wenn sich das ändern soll, sprechen Sie Ihren Arbeitgeber an.</Empty></Card></SelfPage>
  const projectId = form.projectId ?? (data.projects.length === 1 ? data.projects[0]!.id : null)
  const submit = () => {
    const minutes = parseMinutes(duration)
    if (minutes === null) return setError({ field: 'minutes', message: 'Dauer als 1:30, 1,5 oder 90m' })
    if (!projectId) return setError({ field: 'projectId', message: 'Bitte ein Projekt wählen' })
    save.mutate({ job, ...form, projectId, minutes, text: form.text || null })
  }
  const go = (step: number) => setMonth(addMonths(`${month}-01`, step).slice(0, 7))
  const at = (field: string) => error?.field === field && error.message
  return (
    <SelfPage jobs={jobs} title="Projektzeiten" actions={<>
      <Button icon={ChevronLeft} aria-label="Monat zurück" onClick={() => go(-1)} /><span className="w-32 text-center font-medium">{formatMonth(month)}</span><Button icon={ChevronRight} aria-label="Monat vor" disabled={month >= now} onClick={() => go(1)} />
    </>}>
      <Card title={form.id ? 'Zeit ändern' : undefined}>
        <Form onSubmit={submit} className="grid gap-3 grid-cols-2 sm:grid-cols-4 items-start pt-1">
          <Field label="Tag"><DateInput value={form.date} onChange={(date) => date && set({ date })} /></Field>
          <Field label="Dauer" error={at('minutes')}><DurationInput value={duration} onChange={(v) => (setDuration(v), setError(null))} /></Field>
          <Field label="Projekt" className="col-span-2" error={at('projectId')}><ProjectInput value={projectId} projects={data.projects} onChange={(id) => set({ projectId: id })} /></Field>
          <Field label="Leistung" className="col-span-2"><ActivitySelect value={form.articleId} activities={data.activities} onChange={(articleId) => set({ articleId })} /></Field>
          <Field label="Was" className="col-span-2" error={error && !['minutes', 'projectId'].includes(error.field ?? '') && error.message}><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
          <div className="flex gap-2 col-span-full">
            <Button type="submit" look="primary" busy={save.isPending}>{form.id ? 'Speichern' : 'Eintragen'}</Button>
            {form.id && <><Button onClick={clear}>Abbrechen</Button><Button look="quiet" icon={Trash2} aria-label="Zeit löschen" onClick={() => remove.mutate({ job, id: form.id! })} /></>}
          </div>
        </Form>
      </Card>
      <Card title={`${formatMinutes(sum(data.times.map((t) => t.minutes)))} Stunden im ${formatMonth(month)}`}>
        {data.times.length === 0 ? <p className="text-muted">In diesem Monat steht noch nichts.</p> : (
          <ul className="divide-y divide-line -my-2">
            {data.times.map((t) => (
              <li key={t.id}>
                <button type="button" disabled={t.billed} className="w-full flex items-baseline gap-3 py-2 text-left enabled:hover:text-accent" onClick={() => (setForm({ id: t.id, date: t.date, projectId: t.projectId, articleId: t.articleId, text: t.text ?? '' }), setDuration(formatMinutes(t.minutes)))}>
                  <span className="w-20 shrink-0 text-muted">{dayText(t.date).slice(0, 9)}</span>
                  <span className="flex-1 min-w-0"><span className="block truncate">{t.project}</span><span className="block text-sm text-muted truncate">{[t.activity ?? 'Arbeitszeit', t.text].filter(Boolean).join(': ')}</span></span>
                  {t.billed && <Badge>abgerechnet</Badge>}<span className="tabular-nums">{formatMinutes(t.minutes)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </SelfPage>
  )
}
