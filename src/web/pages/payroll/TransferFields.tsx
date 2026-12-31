import { Plus, Trash2 } from 'lucide-react'
import { addMonths, today } from '~/core/dates.ts'
import { lastDay } from '~/core/payroll/transfer.ts'
import { Button, Card, DateInput, Field, Fields, Select } from '../../kit/index.ts'
import type { FormProps } from './recordFields.tsx'

/** Time in a transfer company (§ 111 SGB III): the payroll takes all hours of these days as lost. */
export function TransferFields({ r, set, disabled, from }: FormProps) {
  const t = r.transfer
  if (!t) {
    if (disabled || r.kind !== 'employee' || r.contributionGroup[2] !== '1') return null
    const next = addMonths((from ?? today()).slice(0, 8).concat('01'), 1)
    const start = r.start > next ? r.start : next
    return <div><Button icon={Plus} onClick={() => set({ transfer: { start, end: lastDay(start), registered: null, profiled: null, holidays: 'full' } })}>Transfergesellschaft</Button></div>
  }
  const change = (patch: Partial<typeof t>) => set({ transfer: { ...t, ...patch } })
  return (
    <Card title="Transfergesellschaft" actions={!disabled && <Button look="quiet" size="sm" icon={Trash2} onClick={() => set({ transfer: null })}>Entfernen</Button>}>
      <p className="mb-3 max-w-[720px] text-sm text-muted">In dieser Zeit fallen alle Stunden aus. Die Abrechnung zahlt dafür jeden Monat das Transfer-Kurzarbeitergeld, Urlaub und Feiertage zahlt der Arbeitgeber. Wird einmal gearbeitet, erfassen Sie die Ausfallstunden des Monats mit der Lohnart 6006.</p>
      <Fields columns={3}>
        <Field label="Beginn"><DateInput value={t.start} onChange={(start) => start && change({ start })} disabled={disabled} /></Field>
        <Field label="Ende" hint="Letzter Tag, höchstens nach zwölf Monaten"><DateInput value={t.end} onChange={(end) => end && change({ end })} disabled={disabled} /></Field>
        <Field label="Lohn an Feiertagen" hint="Nach dem Gesetz nur in Höhe des Kurzarbeitergelds, viele Verträge sagen mehr zu"><Select value={t.holidays} onChange={(holidays) => change({ holidays })} options={{ full: 'Voller Lohn', benefit: 'In Höhe des Kurzarbeitergelds' }} disabled={disabled} /></Field>
        <Field label="Arbeitsuchend gemeldet am" hint="Vor dem Beginn, bei der Agentur für Arbeit"><DateInput value={t.registered} onChange={(registered) => change({ registered })} disabled={disabled} /></Field>
        <Field label="Profiling am" hint="Vor dem Beginn, ausnahmsweise bis einen Monat danach"><DateInput value={t.profiled} onChange={(profiled) => change({ profiled })} disabled={disabled} /></Field>
      </Fields>
    </Card>
  )
}
