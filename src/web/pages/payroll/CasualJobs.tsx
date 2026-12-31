import { useRef, useState } from 'react'
import { Pencil, Plus, Trash2, X } from 'lucide-react'
import { diffDays, formatDate } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, CostInput, DateInput, Field, Form, MoneyInput, NumberInput, Select, Table, TextInput } from '../../kit/index.ts'
import { plural } from './parts.tsx'
import type { FormProps } from './recordFields.tsx'

interface Draft {
  id?: number | undefined
  employeeId: number
  from: string | null
  to: string | null
  hours: number | null
  pay: number | null
  cost: string | null
  text: string | null
}
const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 2 })

/** Jobs of less than a week, one line for each: who, which days, hours and pay. Shows only for clients with such people. */
export function CasualJobs({ month, mayWrite }: { month: string; mayWrite: boolean }) {
  const client = useClient()
  const { data } = api.payroll.casualMonth.use({ clientId: client.id, month })
  const first = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const save = api.payroll.saveCasualJob.useMutation({ success: (r) => (r.parts > 1 ? 'Gespeichert, auf zwei Monate verteilt' : 'Gespeichert') })
  const remove = api.payroll.removeMovement.useMutation({ success: 'Einsatz gelöscht' })
  if (!data?.people.length) return null
  const people = new Map(data.people.map((p) => [p.id, p]))
  const v = draft ?? { employeeId: data.people[0]!.id, from: null, to: null, hours: null, pay: null, cost: null, text: null }
  const set = (patch: Partial<Draft>) => setDraft({ ...v, ...patch })
  const rate = people.get(v.employeeId)?.rate ?? 0
  const submit = () => save.mutate({ clientId: client.id, month, id: v.id, job: { employeeId: v.employeeId, from: v.from ?? '', to: v.to ?? v.from ?? '', hours: v.hours ?? 0, pay: v.pay, cost: v.cost, text: v.text } }, { onSuccess: () => {
    // The next line is mostly for the same person.
    setDraft({ employeeId: v.employeeId, from: null, to: null, hours: null, pay: null, cost: v.cost, text: null })
    first.current?.querySelector('input')?.focus()
  } })
  const sum = data.jobs.reduce((n, j) => ({ hours: n.hours + j.hours, pay: n.pay + payOf(j.pay, j.hours, people.get(j.employeeId)?.rate) }), { hours: 0, pay: 0 })
  return (
    <Card title="Einsätze" flush>
      <p className="px-4 pb-3 text-sm text-muted">Unständig Beschäftigte: ein Tag oder mehrere am Stück, weniger als eine Woche. Tage hintereinander zählen als ein Einsatz.</p>
      {mayWrite && (
        <Form onSubmit={submit} className="px-4 pb-4">
          <div className="grid grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_.7fr_1fr_.8fr_1.1fr_auto] gap-x-3 gap-y-2 items-start">
            <Field label="Mitarbeiter" className="col-span-2 lg:col-span-1"><Select value={v.employeeId} disabled={v.id !== undefined} onChange={(employeeId) => set({ employeeId })} options={data.people.map((p) => ({ value: p.id, label: p.name }))} /></Field>
            <div ref={first}><Field label="Erster Tag"><DateInput value={v.from} reference={`${month}-01`} onChange={(from) => set({ from })} /></Field></div>
            <Field label="Letzter Tag"><DateInput value={v.to} reference={`${month}-01`} placeholder={v.from ? formatDate(v.from) : 'derselbe'} onChange={(to) => set({ to })} /></Field>
            <Field label="Stunden"><NumberInput value={v.hours} onChange={(hours) => set({ hours })} /></Field>
            <Field label="Lohn" hint={rate ? `Leer: ${formatEuro(rate)} je Stunde` : undefined}><MoneyInput value={v.pay} placeholder={rate && v.hours ? formatCents(Math.round(rate * v.hours)) : ''} onChange={(pay) => set({ pay })} /></Field>
            <Field label="Kostenstelle"><CostInput dimension={1} value={v.cost} onChange={(cost) => set({ cost: cost || null })} /></Field>
            <Field label="Text"><TextInput value={v.text} maxLength={80} placeholder="Zum Beispiel Messeaufbau" onChange={(text) => set({ text: text || null })} /></Field>
            <div className="flex gap-1 lg:pt-6">
              <Button type="submit" look="primary" icon={v.id ? undefined : Plus} busy={save.isPending} disabled={!v.from || !v.hours}>{v.id ? 'Ändern' : 'Erfassen'}</Button>
              {v.id && <Button look="quiet" icon={X} aria-label="Nicht ändern" onClick={() => setDraft(null)} />}
            </div>
          </div>
        </Form>
      )}
      <Table rows={data.jobs} rowKey={(j) => j.id} empty={<p className="px-4 pb-4 text-muted">In diesem Monat noch kein Einsatz. Ohne Einsatz gibt es für diese Personen keine Abrechnung.</p>} columns={[
        { key: 'from', label: 'Tage', width: 210, render: (j) => <><div>{j.from === j.to ? formatDate(j.from) : `${formatDate(j.from)} bis ${formatDate(j.to)}`}</div>{j.from !== j.to && <div className="text-sm text-muted">{plural(diffDays(j.from, j.to) + 1, 'Tag', 'Tage')}</div>}</> },
        { key: 'employeeId', label: 'Mitarbeiter', value: (j) => people.get(j.employeeId)?.name ?? '', render: (j) => <><div>{people.get(j.employeeId)?.name}</div>{j.text && <div className="text-sm text-muted">{j.text}</div>}</> },
        { key: 'hours', label: 'Stunden', type: 'number', width: 90 },
        { key: 'pay', label: 'Lohn', type: 'money', width: 120, value: (j) => payOf(j.pay, j.hours, people.get(j.employeeId)?.rate) },
        { key: 'x', label: '', width: 84, render: (j) => mayWrite && (
          <div className="flex justify-end">
            <Button size="sm" look="quiet" icon={Pencil} aria-label="Ändern" onClick={() => setDraft(j)} />
            <Button size="sm" look="quiet" icon={Trash2} aria-label="Löschen" onClick={() => remove.mutate({ clientId: client.id, id: j.id }, { onSuccess: () => v.id === j.id && setDraft(null) })} />
          </div>
        ) },
      ]} />
      {data.jobs.length > 1 && <p className="px-4 py-3 text-sm text-muted">{plural(data.jobs.length, 'Einsatz', 'Einsätze')}, {number(sum.hours)} Stunden, {formatEuro(sum.pay)}</p>}
    </Card>
  )
}
const payOf = (pay: number | null, hours: number, rate = 0) => pay ?? Math.round(hours * rate)

const groups = { '118': '118, berufsmäßig', '117': '117, nicht berufsmäßig', '110': '110, kurzfristig: Lohn im Monat bis zur Minijob-Grenze' }
/** Which rules hold for somebody who works by the job; the contribution groups follow. */
export function CasualGroup({ r, set, disabled }: FormProps) {
  return (
    <Field label="Personengruppe" hint="Jeden Kalendermonat neu prüfen">
      <Select value={r.personGroup} disabled={disabled} options={groups} onChange={(personGroup) => {
        const [kv, rv, , pv] = r.contributionGroup === '0000' ? '3101' : r.contributionGroup
        set({ personGroup, contributionGroup: personGroup === '110' ? '0000' : `${kv}${rv}${personGroup === '118' ? 0 : 1}${pv}` })
      }} />
    </Field>
  )
}
