import { useState } from 'react'
import { Plus } from 'lucide-react'
import { makeDate, today, year } from '~/core/dates.ts'
import { periodLabel, periodsOf } from '~/core/vat/periods.ts'
import { dueTitle, taxNames } from '~/server/modules/taxes/states.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import type { Due } from './Account.tsx'

type Kind = 'assessment' | 'interest' | 'fee'
const kinds = { assessment: 'Steuer', interest: 'Zinsen', fee: 'Säumnis- oder Verspätungszuschlag' } as const
const firstTax = (client: ReturnType<typeof useClient>): Due['tax'] => (client.corporation ? 'kst' : client.legalForm === 'privat' ? 'est' : 'gewst')

/** Months, quarters and the special prepayment of a year; '' is the whole year. */
const periods = (inYear: number, tax: Due['tax']) => [
  { value: '', label: 'Ganzes Jahr' },
  ...(tax === 'ust' ? [{ value: `${inYear}-S`, label: 'Sondervorauszahlung' }] : []),
  ...[...periodsOf(inYear, 'quarter'), ...(tax === 'ust' || tax === 'lsta' ? periodsOf(inYear, 'month') : [])].map((p) => ({ value: p, label: periodLabel(p) })),
]

/** `charge`: the row a late payment penalty is entered for. */
export function DueDialog({ charge, onClose }: { charge?: Due; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState({
    tax: charge?.tax ?? firstTax(client), kind: (charge ? 'fee' : 'assessment') as Kind, year: charge?.year ?? year(today()) - 1, period: charge ? (charge.period ?? (charge.quarter ? `${charge.year}-Q${charge.quarter}` : '')) : '',
    due: (charge ? today() : makeDate(year(today()), 12, 31)) as string | null, main: charge?.charge ?? (null as number | null), note: '',
  })
  const save = api.taxes.saveDue.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title={charge ? 'Säumniszuschlag eintragen' : 'Einzelnen Betrag erfassen'} hint={charge ? `${charge.title}. Vorgeschlagen ist der errechnete Betrag, es zählt der des Finanzamts.` : 'Für Beträge ohne Bescheid und Anmeldung in diesem Programm'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="due" busy={save.isPending}>Speichern</Button></>}>
      <Form id="due" className="grid gap-4" onSubmit={() => form.due && save.mutate({ clientId: client.id, ...form, period: form.period || null, due: form.due, main: form.main ?? 0, note: form.note || null })}>
        <Fields>
          <Field label="Steuer"><Select value={form.tax} onChange={(tax) => setForm({ ...form, tax, period: '' })} options={taxNames} /></Field>
          <Field label="Art"><Select value={form.kind} onChange={(kind) => setForm({ ...form, kind })} options={kinds} /></Field>
          <Field label="Jahr"><NumberInput digits={0} value={form.year} onChange={(y) => y && setForm({ ...form, year: y, period: '' })} /></Field>
          <Field label="Zeitraum"><Select value={form.period} onChange={(period) => setForm({ ...form, period })} options={periods(form.year, form.tax)} /></Field>
          <Field label="Fällig am"><DateInput value={form.due} onChange={(due) => setForm({ ...form, due })} /></Field>
          <Field label="Betrag" hint="Erstattung mit Minus"><MoneyInput value={form.main} onChange={(main) => setForm({ ...form, main })} /></Field>
          <Field label="Notiz"><TextInput value={form.note} onChange={(note) => setForm({ ...form, note })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

interface Line {
  tax: Due['tax']
  kind: Kind
  year: number
  period: string
  due: string | null
  amount: number | null
  paid: number | null
  paidOn: string | null
}

/** The statement of the tax office, typed in line by line and laid beside what is known here. */
export function StatementDialog({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const empty = (before?: Line): Line => ({ tax: before?.tax ?? (client.vatPeriod === 'none' ? firstTax(client) : 'ust'), kind: 'assessment', year: before?.year ?? year(today()), period: '', due: null, amount: null, paid: null, paidOn: null })
  const [date, setDate] = useState<string | null>(today())
  const [lines, setLines] = useState([empty()])
  const change = (n: number, part: Partial<Line>) => setLines(lines.map((l, i) => (i === n ? { ...l, ...part } : l)))
  const save = api.taxes.saveStatement.useMutation({
    success: (r) => [r.added && `${r.added} neu`, r.changed && `${r.changed} abweichend`, r.same && `${r.same} stimmen überein`, r.payments && `${r.payments} Zahlungen`].filter(Boolean).join(', ') || 'Gespeichert', onSuccess: onClose,
  })
  const ready = lines.filter((l): l is Line & { due: string; amount: number } => l.due !== null && l.amount !== null)
  const send = () => date && save.mutate({ clientId: client.id, date, lines: ready.map(({ year: y, period, paid, ...l }) => ({ ...l, period: period || String(y), paid: paid ?? 0 })) })
  return (
    <Dialog open size="lg" onClose={onClose} title="Kontoauszug des Finanzamts eintragen" hint="Jede Zeile des Auszugs einmal. Was hier fehlt, kommt dazu. Ein anderer Betrag wird als Abweichung eingetragen."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="statement" disabled={!ready.length} busy={save.isPending}>{ready.length ? `${ready.length} ${ready.length === 1 ? 'Zeile' : 'Zeilen'} speichern` : 'Speichern'}</Button></>}>
      <Form id="statement" className="grid gap-4" onSubmit={send}>
        <Field label="Stand des Auszugs" className="max-w-40"><DateInput value={date} onChange={setDate} /></Field>
        {lines.map((l, n) => (
          <fieldset key={n} className="grid grid-cols-2 md:grid-cols-4 gap-3 border-t border-line pt-3">
            <legend className="sr-only">{`Zeile ${n + 1}: ${dueTitle({ ...l, quarter: null, period: l.period || null })}`}</legend>
            <Field label="Steuer"><Select value={l.tax} onChange={(tax) => change(n, { tax, period: '' })} options={taxNames} /></Field>
            <Field label="Art"><Select value={l.kind} onChange={(kind) => change(n, { kind })} options={kinds} /></Field>
            <Field label="Jahr"><NumberInput digits={0} value={l.year} onChange={(y) => y && y > 2014 && y < 2100 && change(n, { year: y, period: '' })} /></Field>
            <Field label="Zeitraum"><Select value={l.period} onChange={(period) => change(n, { period })} options={periods(l.year, l.tax)} /></Field>
            <Field label="Fällig am"><DateInput value={l.due} onChange={(due) => change(n, { due })} /></Field>
            <Field label="Betrag"><MoneyInput value={l.amount} onChange={(amount) => change(n, { amount })} /></Field>
            <Field label="Davon gezahlt"><MoneyInput value={l.paid} onChange={(paid) => change(n, { paid })} /></Field>
            <Field label="Gezahlt am"><DateInput value={l.paidOn} onChange={(paidOn) => change(n, { paidOn })} /></Field>
          </fieldset>
        ))}
        <div><Button icon={Plus} onClick={() => setLines([...lines, empty(lines.at(-1))])}>Zeile</Button></div>
      </Form>
    </Dialog>
  )
}
