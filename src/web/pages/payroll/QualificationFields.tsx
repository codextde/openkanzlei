import { Plus, Trash2 } from 'lucide-react'
import { addDays, addMonths, today } from '~/core/dates.ts'
import { Button, Card, DateInput, Field, Fields, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import type { FormProps } from './recordFields.tsx'

/** Training with Qualifizierungsgeld (§ 82a SGB III): the figures of the approval, the payroll does the rest every month. */
export function QualificationFields({ r, set, disabled, from }: FormProps) {
  const q = r.qualification
  if (!q) {
    if (disabled || !['employee', 'trainee'].includes(r.kind) || r.contributionGroup[2] !== '1') return null
    const start = `${addMonths((from ?? today()).slice(0, 8).concat('01'), 1)}`
    return <div><Button icon={Plus} onClick={() => set({ qualification: { name: null, start, end: addDays(addMonths(start, 6), -1), customer: null, hours: null, target: r.payKind === 'salary' ? r.salary : 0, actual: 0, taxClass: r.taxClass } })}>Qualifizierungsgeld</Button></div>
  }
  const change = (patch: Partial<typeof q>) => set({ qualification: { ...q, ...patch } })
  return (
    <Card title="Weiterbildung mit Qualifizierungsgeld" actions={!disabled && <Button look="quiet" size="sm" icon={Trash2} onClick={() => set({ qualification: null })}>Entfernen</Button>}>
      <p className="mb-3 max-w-[720px] text-sm text-muted">Die Abrechnung kürzt den Lohn um die Stunden der Weiterbildung und zahlt das Geld der Agentur für Arbeit aus. Soll und Ist stehen im Bescheid, sie gelten für die ganze Weiterbildung.</p>
      <Fields columns={3}>
        <Field label="Weiterbildung"><TextInput value={q.name} onChange={(v) => change({ name: v || null })} disabled={disabled} /></Field>
        <Field label="Beginn"><DateInput value={q.start} onChange={(start) => start && change({ start })} disabled={disabled} /></Field>
        <Field label="Ende" hint="Letzter Tag"><DateInput value={q.end} onChange={(end) => end && change({ end })} disabled={disabled} /></Field>
        <Field label="Soll-Entgelt" hint="Im Referenzmonat, ohne Überstunden und Einmalzahlungen"><MoneyInput value={q.target} onChange={(v) => change({ target: v ?? 0 })} disabled={disabled} /></Field>
        <Field label="Ist-Entgelt" hint="Im Referenzmonat, mit dem durchschnittlichen Ausfall"><MoneyInput value={q.actual} onChange={(v) => change({ actual: v ?? 0 })} disabled={disabled} /></Field>
        <Field label="Steuerklasse im Referenzmonat"><Select value={String(q.taxClass ?? r.taxClass ?? 1)} onChange={(v) => change({ taxClass: Number(v) })} options={{ 1: 'I', 2: 'II', 3: 'III', 4: 'IV', 5: 'V', 6: 'VI' }} disabled={disabled} /></Field>
        <Field label="Stunden insgesamt" hint="Werden auf die Monate verteilt. Abweichende Stunden mit der Lohnart 6072"><NumberInput value={q.hours} onChange={(hours) => change({ hours })} disabled={disabled} /></Field>
        <Field label="Kundennummer der Agentur für Arbeit"><TextInput value={q.customer} onChange={(v) => change({ customer: v || null })} disabled={disabled} /></Field>
      </Fields>
    </Card>
  )
}
