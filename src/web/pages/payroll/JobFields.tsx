import { Plus, Trash2 } from 'lucide-react'
import { today } from '~/core/dates.ts'
import { jobGroups } from '~/core/payroll/kinds.ts'
import type { EmployeeRecord } from '~/core/payroll/record.ts'
import { Button, DateInput, Field, MoneyInput, Select, TextInput } from '../../kit/index.ts'
import type { FormProps } from './recordFields.tsx'

/** Jobs with other employers, as the employee states them. */
export function JobFields({ r, set, disabled }: FormProps) {
  const jobs = r.jobs ?? []
  const change = (i: number, patch: Partial<EmployeeRecord['jobs'][number]>) => set({ jobs: jobs.map((j, n) => (n === i ? { ...j, ...patch } : j)) })
  return (
    <div className="flex flex-col gap-3">
      {jobs.map((j, i) => (
        <div key={i} className={`grid grid-cols-2 ${r.sex === 'm' ? 'lg:grid-cols-[1.3fr_1.3fr_.8fr_.8fr_.8fr_auto]' : 'lg:grid-cols-[1.2fr_1.2fr_.8fr_.8fr_.8fr_.8fr_auto]'} gap-x-3 gap-y-2 items-end border-b border-line pb-3 lg:border-0 lg:pb-0`}>
          <Field label="Arbeitgeber" className="col-span-2 lg:col-span-1"><TextInput value={j.employer} disabled={disabled} onChange={(employer) => change(i, { employer })} /></Field>
          <Field label="Versicherung" className="col-span-2 lg:col-span-1"><Select value={j.contributionGroup} disabled={disabled} onChange={(contributionGroup) => change(i, { contributionGroup })} options={{ ...jobGroups, ...(j.contributionGroup in jobGroups ? {} : { [j.contributionGroup]: j.contributionGroup }) }} /></Field>
          <Field label="Entgelt im Monat"><MoneyInput value={j.pay} disabled={disabled} onChange={(v) => change(i, { pay: v ?? 0 })} /></Field>
          {r.sex !== 'm' && <Field label="Netto im Monat"><MoneyInput value={j.net ?? null} disabled={disabled} onChange={(net) => change(i, { net })} /></Field>}
          <Field label="Seit"><DateInput value={j.start} disabled={disabled} onChange={(start) => start && change(i, { start })} /></Field>
          <Field label="Bis"><DateInput value={j.end} disabled={disabled} onChange={(end) => change(i, { end })} /></Field>
          {!disabled && <Button look="quiet" icon={Trash2} aria-label="Beschäftigung entfernen" onClick={() => set({ jobs: jobs.filter((_, n) => n !== i) })} />}
        </div>
      ))}
      {!disabled && jobs.length < 10 && <div><Button size="sm" look="quiet" icon={Plus} onClick={() => set({ jobs: [...jobs, { employer: '', pay: 0, start: r.start > today() ? r.start : today().slice(0, 8) + '01', end: null, contributionGroup: '1111' }] })}>Beschäftigung</Button></div>}
      {jobs.length > 0 && <p className="text-sm text-muted">Liegen alle zusammen über der Beitragsbemessungsgrenze, zählt jede Beschäftigung nur mit ihrem Anteil. Meldet die Krankenkasse andere Summen zurück, tragen Sie diese unter „Meldungen“, „Bescheinigungen“ ein.{r.sex !== 'm' && ' Das Netto braucht nur der Zuschuss zum Mutterschaftsgeld, bei Minijobs rechnet es das Programm.'}</p>}
    </div>
  )
}
