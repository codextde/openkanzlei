import { useState } from 'react'
import { addDays, today } from '~/core/dates.ts'
import type { ApiError, Out } from '../../api.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, CostInput, DateInput, Dialog, Field, Fields, Form, NumberInput, TextInput } from '../../kit/index.ts'
import { StaffSelect, TimeInput } from './parts.tsx'

export type Shift = Out<'hr', 'timeMonth'>['days'][number]['shifts'][number]
export interface ShiftValues {
  start: string
  end: string
  breakMinutes: number
  note: string | null
  cost: string | null
  reason: string | null
}

/** Day, from, to and break. An end before the start is on the next day. */
export function ShiftForm({ shift, day: givenDay, id, onSave, error, cost }: { shift?: Shift; day?: string; id: string; onSave: (v: ShiftValues) => void; error?: { field?: string; message: string } | null; cost?: boolean }) {
  const [day, setDay] = useState<string | null>(shift?.day ?? givenDay ?? today())
  const [from, setFrom] = useState(shift?.start.slice(11) ?? '')
  const [to, setTo] = useState(shift?.end?.slice(11) ?? '')
  const [pause, setPause] = useState<number | null>(shift ? shift.pause : 30)
  const [note, setNote] = useState(shift?.note ?? '')
  const [costNo, setCost] = useState(shift?.cost ?? '')
  const [reason, setReason] = useState('')
  const at = (field: string) => (error?.field === field ? error.message : undefined)
  const submit = () => {
    if (!day || !from || !to) return
    onSave({ start: `${day}T${from}`, end: `${to <= from ? addDays(day, 1) : day}T${to}`, breakMinutes: pause ?? 0, note: note || null, cost: costNo || null, reason: reason || null })
  }
  return (
    <Form id={id} onSubmit={submit} className="grid grid-cols-1 gap-3.5">
      <Field label="Tag" error={at('day')}><DateInput autoFocus value={day} onChange={setDay} /></Field>
      <div className="grid grid-cols-3 gap-x-3">
        <Field label="Beginn" error={at('start')}><TimeInput value={from} onChange={setFrom} /></Field>
        <Field label="Ende" error={at('end')} hint={from && to && to <= from ? 'am nächsten Tag' : undefined}><TimeInput value={to} onChange={setTo} /></Field>
        <Field label="Pause (Min.)" error={at('breakMinutes')}><NumberInput digits={0} value={pause} onChange={setPause} /></Field>
      </div>
      {shift && <Field label="Warum wird die Zeit geändert?" error={at('reason')}><TextInput value={reason} onChange={setReason} placeholder="Ausstempeln vergessen" /></Field>}
      <Fields columns={cost ? 2 : 1}>
        <Field label="Notiz (freiwillig)"><TextInput value={note} onChange={setNote} /></Field>
        {cost && <Field label="Kostenstelle (freiwillig)"><CostInput dimension={1} value={costNo} onChange={setCost} /></Field>}
      </Fields>
      {error && !['day', 'start', 'end', 'breakMinutes', 'reason'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
    </Form>
  )
}

/** The employer enters or corrects a time. */
export function ShiftDialog({ employeeId: given, shift, day, onClose }: { employeeId?: number; shift?: Shift; day?: string; onClose: () => void }) {
  const client = useClient()
  const [employeeId, setEmployee] = useState<number | null>(given ?? null)
  const [error, setError] = useState<ApiError | null>(null)
  const save = api.hr.saveShift.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  return (
    <Dialog open size="sm" title={shift ? 'Zeit ändern' : 'Zeit eintragen'} hint={shift && 'Der alte Eintrag bleibt im Verlauf sichtbar.'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="shift" busy={save.isPending} disabled={!employeeId}>Speichern</Button></>}>
      <div className="grid grid-cols-1 gap-3.5">
        {!given && <Field label="Mitarbeiter"><StaffSelect value={employeeId} onChange={setEmployee} /></Field>}
        <ShiftForm id="shift" shift={shift} day={day} cost error={error} onSave={(v) => employeeId && (setError(null), save.mutate({ clientId: client.id, employeeId, replaces: shift?.id ?? null, ...v }))} />
      </div>
    </Dialog>
  )
}
