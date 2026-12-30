import { type ComponentProps, useState } from 'react'
import { addMonths, formatDate, today, weekday } from '~/core/dates.ts'
import type { Out } from '../../api.ts'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Button, Dialog, Field, Form, NumberInput, ParsedInput, Select, TextArea, TextInput } from '../../kit/index.ts'

export type Absence = Out<'hr', 'absences'>['entries'][number]
export type LeaveKind = Absence['kind']
export type Trip = Out<'hr', 'trip'>
export type Settings = Out<'hr', 'hrSettings'>

export const dayNames = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
/** "Mo 03.08.2026" */
export const dayText = (date: string): string => `${dayNames[weekday(date) - 1]} ${formatDate(date)}`
/** "03.08. bis 14.08.2026", one day alone as "03.08.2026". */
export const spanText = (start: string, end: string): string => (start === end ? formatDate(start) : `${formatDate(start).slice(0, start.slice(0, 4) === end.slice(0, 4) ? 6 : 10)} bis ${formatDate(end)}`)
export const daysText = (n: number): string => `${n.toLocaleString('de-DE')} ${Math.abs(n) === 1 ? 'Tag' : 'Tage'}`
/** "29.12.2026, 08:14" */
export const moment = (iso: string): string => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
/** Minutes as "7:30". */
export const clock = (minutes: number, sign = false): string => `${minutes < 0 ? '−' : sign && minutes > 0 ? '+' : ''}${Math.floor(Math.abs(minutes) / 60)}:${String(Math.round(Math.abs(minutes)) % 60).padStart(2, '0')}`
/** "07:12" of a local time, with "+1" when it is the day after. */
export const hour = (local: string | null | undefined, day?: string): string => (local ? `${local.slice(11, 16)}${day && local.slice(0, 10) > day ? ' +1' : ''}` : '')
export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

export const statusText = { requested: 'offen', approved: 'genehmigt', rejected: 'abgelehnt', cancelled: 'storniert' } as const
export const statusTone = { requested: 'accent', approved: 'good', rejected: 'bad', cancelled: 'plain' } as const
export const tripStatus = { draft: 'Entwurf', submitted: 'eingereicht', approved: 'genehmigt', rejected: 'zurückgegeben' } as const
export const tripTone = { draft: 'plain', submitted: 'accent', approved: 'good', rejected: 'bad' } as const

/** The month in the bar on top; with the whole year in view the current one, or the last of an older year. */
export function useMonth(): string {
  const { month, months } = usePeriod()
  const now = today().slice(0, 7)
  return month ?? (months.includes(now) ? now : (months.at(-1) ?? now))
}
export const lastMonth = () => addMonths(`${today().slice(0, 7)}-01`, -1).slice(0, 7)

/** Understands "7", "730", "7:30", "7.30". */
export function parseTime(text: string): string | null {
  const m = text.trim().match(/^(\d{1,2})(?:[:.,]?(\d{2}))?$/)
  const [h, min] = [Number(m?.[1]), Number(m?.[2] ?? 0)]
  return m && h < 24 && min < 60 ? `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` : null
}
export const TimeInput = ({ value, onChange, ...rest }: Omit<ComponentProps<typeof TextInput>, 'value' | 'onChange'> & { value: string; onChange: (time: string) => void }) => (
  <ParsedInput<string> inputMode="numeric" placeholder="00:00" {...rest} value={value || null} onChange={(time) => onChange(time ?? '')} format={(time) => time} missing="Bitte eine Uhrzeit eingeben."
    read={(text) => { const time = parseTime(text); return time ? { value: time } : { problem: `„${text.trim()}“ ist keine Uhrzeit.` } }} />
)

export function StaffSelect({ value, onChange, ...rest }: { value: number | null; onChange: (id: number) => void; autoFocus?: boolean; empty?: string; disabled?: boolean }) {
  const client = useClient()
  const { data } = api.hr.staff.use({ clientId: client.id })
  return <Select value={value} onChange={onChange} options={(data ?? []).map((e) => ({ value: e.id, label: e.name }))} {...rest} />
}

/** Hours of a normal week, Monday to Sunday. */
export const WeekInput = ({ value, onChange }: { value: number[]; onChange: (week: number[]) => void }) => (
  <div className="grid grid-cols-7 gap-1.5">
    {dayNames.map((name, i) => (
      <label key={name} className="text-center text-xs text-muted">
        {name}
        <NumberInput aria-label={`Stunden ${name}`} className="text-center! px-1!" value={value[i]} onChange={(n) => onChange(value.map((h, j) => (j === i ? (n ?? 0) : h)))} />
      </label>
    ))}
  </div>
)

/** Asks for a reason the employee will read. */
export function ReasonDialog({ title, action, label = 'Grund', hint = 'Der Mitarbeiter liest den Text.', busy, onClose, onDone }: { title: string; action: string; label?: string; hint?: string; busy?: boolean; onClose: () => void; onDone: (reason: string) => void }) {
  const [text, setText] = useState('')
  return (
    <Dialog open size="sm" title={title} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="danger" type="submit" form="reason" busy={busy} disabled={text.trim().length < 3}>{action}</Button></>}>
      <Form id="reason" onSubmit={() => text.trim().length >= 3 && onDone(text.trim())}><Field label={label} hint={hint}><TextArea autoFocus rows={3} value={text} onChange={setText} /></Field></Form>
    </Dialog>
  )
}
