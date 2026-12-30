import { useState } from 'react'
import { addDays, today } from '~/core/dates.ts'
import { ApiError } from '../../api.ts'
import { Button, Callout, Checkbox, CostInput, DateInput, Dialog, Field, Fields, Form, NumberInput, Select, TextInput } from '../../kit/index.ts'
import type { TripValues } from './TripBody.tsx'
import { TimeInput } from './parts.tsx'

/** Purpose, times and distance of a trip. */
export function TripForm({ initial, costs, onSave, onClose }: { initial?: TripValues; costs?: boolean; onSave: (v: TripValues) => Promise<unknown>; onClose: () => void }) {
  const [v, setV] = useState({ purpose: initial?.purpose ?? '', site: initial?.site ?? '', km: initial?.km ?? 0, vehicle: initial?.vehicle ?? 'car', route: initial?.route ?? '', cost: initial?.cost ?? '', overnight: initial?.overnight ?? true })
  const [from, setFrom] = useState<string | null>(initial?.start.slice(0, 10) ?? today())
  const [to, setTo] = useState<string | null>(initial?.end.slice(0, 10) ?? today())
  const [fromTime, setFromTime] = useState(initial?.start.slice(11) ?? '')
  const [toTime, setToTime] = useState(initial?.end.slice(11) ?? '')
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch })
  const at = (field: string) => (error?.field === field ? error.message : undefined)
  const overnight = Boolean(from && to && from < to)
  const ready = v.purpose.trim().length >= 3 && from && to && fromTime && toTime
  const save = async () => {
    if (!ready) return
    setBusy(true)
    setError(null)
    try {
      await onSave({ ...v, site: v.site || null, route: v.route || null, cost: v.cost || null, start: `${from}T${fromTime}`, end: `${to}T${toTime}`, days: initial?.days ?? [] })
      onClose()
    } catch (e) {
      setError(e instanceof ApiError ? e : { message: 'Das hat nicht geklappt.' })
    }
    setBusy(false)
  }
  return (
    <Dialog open title={initial ? 'Reisedaten' : 'Neue Reise'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="trip" busy={busy} disabled={!ready}>{initial ? 'Speichern' : 'Weiter'}</Button></>}>
      <Form id="trip" onSubmit={save} className="grid grid-cols-1 gap-3.5">
        <Field label="Anlass" error={at('purpose')}><TextInput autoFocus value={v.purpose} onChange={(purpose) => set({ purpose })} placeholder="Montage beim Kunden, Messe, Schulung" /></Field>
        <div className="grid grid-cols-[1fr_84px] sm:grid-cols-[1fr_90px_1fr_90px] gap-3">
          <Field label="Los am" error={at('start')}><DateInput value={from} onChange={(d) => (setFrom(d), d && (!to || d > to) && setTo(d))} /></Field><Field label="um"><TimeInput value={fromTime} onChange={setFromTime} /></Field>
          <Field label="Zurück am" error={at('end')}><DateInput value={to} reference={from ?? today()} onChange={setTo} /></Field><Field label="um"><TimeInput value={toTime} onChange={setToTime} /></Field>
        </div>
        {overnight && to === addDays(from!, 1) && <Checkbox checked={!v.overnight} onChange={(x) => set({ overnight: !x })} label="Nachts durchgearbeitet, nicht übernachtet" />}
        <Field label="Einsatzort (freiwillig)" hint="Immer gleich schreiben: Nach drei Monaten am selben Ort endet die Verpflegungspauschale."><TextInput value={v.site} onChange={(site) => set({ site })} placeholder="Köln" /></Field>
        <Fields>
          <Field label="Kilometer mit eigenem Fahrzeug"><NumberInput digits={0} value={v.km || null} onChange={(km) => set({ km: km ?? 0 })} /></Field>
          <Field label="Fahrzeug"><Select value={v.vehicle} onChange={(vehicle) => set({ vehicle })} options={{ car: 'Auto (0,30 € je km)', other: 'Motorrad, Roller (0,20 € je km)' }} /></Field>
        </Fields>
        {v.km > 0 && <Field label="Strecke" error={at('route')}><TextInput value={v.route} onChange={(route) => set({ route })} placeholder="Schwäbisch Hall – Stuttgart und zurück" /></Field>}
        {costs && <Field label="Kostenstelle (freiwillig)"><CostInput dimension={1} value={v.cost} onChange={(cost) => set({ cost })} /></Field>}
        {error && !['purpose', 'start', 'end', 'route'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}
