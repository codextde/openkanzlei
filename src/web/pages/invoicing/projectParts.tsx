import { type Ref, useState } from 'react'
import { formatDate, weekday } from '~/core/dates.ts'
import { formatMinutes, parseMinutes } from '~/core/practice/schedule.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Combobox, Select, TextInput, toast } from '../../kit/index.ts'

export type Project = Out<'invoicing', 'projects'>[number]
export type Worker = Out<'invoicing', 'workers'>[number]
export type WorkTime = Out<'invoicing', 'workTimes'>[number]
export type ProjectExpense = Out<'invoicing', 'projectExpenses'>[number]

const days = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
export const dayText = (date: string) => `${days[weekday(date) - 1]} ${formatDate(date)}`

/** Services sold by the hour. */
export const useActivities = () => {
  const list = api.invoicing.articles.use({ clientId: useClient().id }).data ?? []
  return list.filter((a) => a.kind === 'service' && a.unit === 'HUR')
}
export const ActivitySelect = ({ value, activities, onChange, empty = 'Arbeitszeit' }: { value: number | null; activities: { id: number; name: string }[]; onChange: (id: number | null) => void; empty?: string }) => (
  <Select value={value ?? 0} options={[{ value: 0, label: empty }, ...activities.map((a) => ({ value: a.id, label: a.name }))]} onChange={(id) => onChange(id || null)} />
)

/** Projects by name; the customer stands behind it, and in the name when two are called the same. */
export function ProjectInput({ value, projects, onChange }: { value: number | null; projects: { id: number; name: string; customer: string }[]; onChange: (id: number | null) => void }) {
  const names = projects.map((p) => p.name)
  const label = (p: { name: string; customer: string }) => (names.indexOf(p.name) === names.lastIndexOf(p.name) ? p.name : `${p.name} (${p.customer})`)
  const current = projects.find((p) => p.id === value)
  return <Combobox value={current ? label(current) : ''} placeholder="Projekt suchen" options={projects.map((p) => ({ value: label(p), label: label(p), note: p.customer }))} onChange={(text) => onChange(projects.find((p) => label(p) === text)?.id ?? null)} />
}

/** Everybody who works on projects; a name nobody has yet is added. */
export function WorkerInput({ value, workers, onChange }: { value: number | null; workers: Worker[]; onChange: (id: number | null) => void }) {
  const client = useClient()
  const [added, setAdded] = useState<{ id: number; name: string } | null>(null)
  const save = api.invoicing.saveWorker.useMutation({ onSuccess: ({ id }, i) => (setAdded({ id, name: i.name }), onChange(id), toast(`${i.name} aufgenommen`)) })
  const known = workers.filter((w) => w.active || w.id === value)
  const current = known.find((w) => w.id === value) ?? (added?.id === value ? added : null)
  return <Combobox value={current?.name ?? ''} placeholder="Name" free={(text) => !known.some((w) => w.name.toLowerCase().includes(text.toLowerCase()))} options={known.map((w) => ({ value: w.name, label: w.name }))}
    onChange={(name) => { const found = known.find((w) => w.name === name); if (found || !name) onChange(found?.id ?? null); else save.mutate({ clientId: client.id, name }) }} />
}

/** "1:30", "1,5" or "90m". */
export function DurationInput({ value, onChange, inputRef }: { value: string; onChange: (text: string) => void; inputRef?: Ref<HTMLInputElement> }) {
  return <TextInput ref={inputRef} className="text-right" placeholder="1:30" value={value} aria-invalid={value !== '' && parseMinutes(value) === null ? true : undefined} onChange={onChange}
    onBlur={() => { const minutes = parseMinutes(value); if (minutes) onChange(formatMinutes(minutes)) }} />
}

export const BilledBadge = ({ row }: { row: { docId: number | null; invoice: string | null; billable: number } }) =>
  row.docId ? <Badge tone={row.invoice ? 'good' : 'accent'}>{row.invoice ?? 'im Entwurf'}</Badge> : row.billable ? null : <Badge>ohne Rechnung</Badge>
