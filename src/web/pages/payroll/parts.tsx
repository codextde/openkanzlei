import { type ReactNode, useState } from 'react'
import { addMonths, formatDate, today } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Button, Combobox, DateInput, Dialog, Field, Fields, Form, TextInput } from '../../kit/index.ts'

export type Person = Out<'payroll', 'person'>
export type Row = Out<'payroll', 'month'>['rows'][number]
export type WageType = Out<'payroll', 'wageTypes'>[number]

/** Options by their name; keys that look like numbers would stand in their own order. */
export const byLabel = (options: Record<string, string>) => Object.entries(options).map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'de'))
export const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('de-DE')} ${n === 1 ? one : many}`
/** Why a last day is later than the law says. */
export const movedFrom = (day: string | null): string | undefined => (day ? `verschoben vom ${new Date(day).toLocaleDateString('de-DE', { weekday: 'long', timeZone: 'UTC' })}, ${formatDate(day)}` : undefined)
export const nextMonth = (month: string, step = 1) => addMonths(`${month}-01`, step).slice(0, 7)
export const file = (clientId: number, path: string) => fileUrl(`payroll/${clientId}/${path}`)

/** The month in the bar on top. With the whole year in view: the one to be calculated next. */
export function useMonth(): string {
  const client = useClient()
  const { month, months, year } = usePeriod()
  const { data } = api.payroll.runs.use(month ? false : { clientId: client.id, year: Number(year.start.slice(0, 4)) })
  if (month) return month
  const now = today().slice(0, 7)
  const next = data?.next
  return next && months.includes(next) ? next : months.includes(now) ? now : months.at(-1)!
}

export const difference = (now: number, before: number) => `${now < before ? '−' : '+'}${formatCents(Math.abs(now - before))}`
/** Amount with its change to the month before, when there is one. */
export const Delta = ({ now, before }: { now: number; before: number | null | undefined }) =>
  before === null || before === undefined || now === before ? null : <span className="text-sm text-muted">{difference(now, before)}</span>

export function WageTypeInput({ value, onChange, placeholder = 'Lohnart', only, ...rest }: { value: string | null; onChange: (nr: string) => void; placeholder?: string; only?: (w: WageType) => boolean; onDone?: () => void }) {
  const client = useClient()
  const { data } = api.payroll.wageTypes.use({ clientId: client.id })
  const options = (data ?? []).filter((w) => !w.calculated && !w.hidden && (!only || only(w))).map((w) => ({ value: w.nr, label: w.name }))
  return <Combobox value={value} onChange={onChange} options={options} placeholder={placeholder} {...rest} />
}

export function InsurerInput({ value, onChange }: { value: string | null | undefined; onChange: (id: string | null) => void }) {
  const client = useClient()
  const { data } = api.payroll.insurers.use({ clientId: client.id })
  return <Combobox value={value} onChange={(v) => onChange(v || null)} options={(data ?? []).map((k) => ({ value: k.id, label: k.name }))} placeholder="Name oder Betriebsnummer" />
}

/** Where payments go: the payment list, or the cash office of a municipality, which alone may pay. */
export const usePayPlace = () => (useClient().legalForm === 'kommune' ? { cash: true, button: 'An die Gemeindekasse', handed: 'bei der Gemeindekasse' } : { cash: false, button: 'In die Zahlungsliste', handed: 'in der Zahlungsliste' })

/** Ticks off what was entered by hand in a portal. */
export function SubmittedDialog({ title, text, busy, onClose, onSave }: { title: string; text: ReactNode; busy: boolean; onClose: () => void; onSave: (v: { date: string; ticket: string | null }) => void }) {
  const [date, setDate] = useState<string | null>(today())
  const [ticket, setTicket] = useState('')
  return (
    <Dialog open onClose={onClose} title={title} size="sm" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="submitted" busy={busy} disabled={!date}>Als abgegeben vermerken</Button></>}>
      <Form id="submitted" onSubmit={() => date && onSave({ date, ticket: ticket.trim() || null })} className="flex flex-col gap-4">
        <p className="text-muted">{text}</p>
        <Fields>
          <Field label="Abgegeben am"><DateInput value={date} onChange={setDate} /></Field>
          <Field label="Ticket oder Bestätigung"><TextInput value={ticket} onChange={setTicket} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

/** Payments the client makes in the own online banking. */
export function PaidButton({ month, runId, refs, size }: { month: string; runId: number | null; refs: string[]; size?: 'sm' }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(null)
  const mark = api.payroll.markPaid.useMutation({ success: 'Als bezahlt vermerkt', onSuccess: () => setDate(null) })
  if (usePayPlace().cash) return null
  return (
    <>
      <Button size={size} disabled={refs.length === 0} onClick={() => setDate(today())}>Schon bezahlt</Button>
      {date !== null && (
        <Dialog open onClose={() => setDate(null)} title={plural(refs.length, 'Zahlung', 'Zahlungen')} size="sm" footer={<><Button onClick={() => setDate(null)}>Abbrechen</Button><Button look="primary" type="submit" form="paid" busy={mark.isPending} disabled={!date}>Als bezahlt vermerken</Button></>}>
          <Form id="paid" onSubmit={() => date && mark.mutate({ clientId: client.id, month, runId, refs, date })} className="flex flex-col gap-4">
            <p className="text-muted">Für Zahlungen, die der Mandant selbst bei seiner Bank macht. Sie kommen nicht mehr in die Zahlungsliste.</p>
            <Field label="Bezahlt am"><DateInput value={date || null} onChange={(d) => setDate(d ?? '')} /></Field>
          </Form>
        </Dialog>
      )}
    </>
  )
}

export const span = (from: string, to: string | null) => (to ? `${formatDate(from)} bis ${formatDate(to)}` : `ab ${formatDate(from)}`)
export const percent = (n: number) => `${n.toLocaleString('de-DE', { maximumFractionDigits: 3 })} %`
