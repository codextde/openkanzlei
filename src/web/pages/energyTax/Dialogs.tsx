import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { today, monthNames } from '~/core/dates.ts'
import { busUse, isTransit } from '~/core/tax/reliefs/energy.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, Switch, TextInput } from '../../kit/index.ts'
import type { Data, Relief, Use } from './Energy.tsx'

export function UseDialog({ data, row, onClose }: { data: Data; row: Use | null; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState({ energy: row?.energy ?? ('strom' as const), use: row?.use ?? 'betrieb', quantity: row?.quantity ?? null, month: row?.month ?? 0, note: row?.note ?? '' })
  const [trip, setTrip] = useState<{ km: number | null; lineKm: number | null; total: number | null } | null>(row ? row.trip : { km: null, lineKm: null, total: null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.reliefs.saveEnergyUse.useMutation({ success: 'Menge gespeichert', onSuccess: onClose, onError: (e) => e.field === 'month' || e.field === 'lineKm' })
  const uses = data.uses.filter((u) => u.energies.includes(form.energy))
  const energy = data.energies[form.energy]
  const chosen = uses.find((u) => u.id === form.use)
  const pick = (energy: typeof form.energy) => set({ energy, use: data.uses.find((u) => u.id === form.use)?.energies.includes(energy) ? form.use : (data.uses.find((u) => u.energies.includes(energy))?.id ?? 'ohne') })
  const byKm = isTransit(form.use) && trip !== null
  const full = byKm && trip.km && trip.lineKm !== null && trip.total ? { km: trip.km, lineKm: trip.lineKm, total: trip.total } : null
  const ready = Boolean(chosen && (byKm ? full : form.quantity))
  return (
    <Dialog open onClose={onClose} title={row ? 'Menge ändern' : 'Menge eintragen'} hint={`Verbrauch ${data.year}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="energy-use" disabled={!ready} busy={save.isPending}>Speichern</Button></>}>
      <Form id="energy-use" className="grid gap-4" onSubmit={() => ready && save.mutate({ clientId: client.id, id: row?.id, year: data.year, energy: form.energy, use: form.use, quantity: full ? 0 : form.quantity!, trip: full, month: form.month || null, note: form.note || null })}>
        <Fields>
          <Field label="Energie"><Select value={form.energy} onChange={pick} options={Object.entries(data.energies).map(([value, e]) => ({ value: value as typeof form.energy, label: e.label }))} /></Field>
          {!byKm && <Field label={`Menge in ${energy.unit}`} hint={energy.hint}><NumberInput digits={3} value={form.quantity} onChange={(quantity) => set({ quantity })} /></Field>}
        </Fields>
        <Field label="Verwendung" hint={chosen?.hint}><Select value={form.use} onChange={(use) => set({ use })} options={uses.map((u) => ({ value: u.id, label: u.label }))} /></Field>
        {isTransit(form.use) && <Switch checked={byKm} onChange={(on) => setTrip(on ? { km: null, lineKm: null, total: null } : null)} label="Aus den Kilometern eines Fahrzeugs berechnen" hint="Durchschnitt des Fahrzeugs mal begünstigte Kilometer, wie im Berechnungsbogen C" />}
        {byKm && (
          <Fields columns={3}>
            <Field label="Kilometer gesamt"><NumberInput value={trip.km} onChange={(km) => setTrip({ ...trip, km })} /></Field>
            <Field label="Davon begünstigt" error={save.error?.field === 'lineKm' ? save.error.message : undefined}><NumberInput value={trip.lineKm} onChange={(lineKm) => setTrip({ ...trip, lineKm })} /></Field>
            <Field label={`${form.energy === 'strom' ? 'Geladen' : 'Getankt'} in ${energy.unit}`} hint={full ? `Begünstigt: ${busUse(full).quantity.toLocaleString('de-DE')} ${energy.unit}` : undefined}><NumberInput digits={3} value={trip.total} onChange={(total) => setTrip({ ...trip, total })} /></Field>
          </Fields>
        )}
        <Fields>
          <Field label="Monat" error={save.error?.field === 'month' ? save.error.message : undefined}><Select value={form.month} onChange={(month) => set({ month })} options={[{ value: 0, label: 'Ganzes Jahr' }, ...monthNames.map((label, i) => ({ value: i + 1, label }))]} /></Field>
          <Field label={byKm ? 'Kennzeichen' : 'Notiz'}><TextInput value={form.note} onChange={(note) => set({ note })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

/** Day of the application, or day and amount of the refund. */
export function ClaimDialog({ data, relief, paid, onClose }: { data: Data; relief: Relief; paid: boolean; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(relief.claim?.paidOn ?? today())
  const [amount, setAmount] = useState<number | null>(relief.claim?.paid ?? relief.claim?.amount ?? null)
  const file = api.reliefs.fileEnergy.useMutation({ success: 'Antrag eingetragen', onSuccess: onClose })
  const pay = api.reliefs.payEnergy.useMutation({ success: 'Erstattung eingetragen', onSuccess: onClose })
  const base = { clientId: client.id, year: data.year, relief: relief.id, part: relief.part }
  const submit = () => date && (paid ? amount !== null && pay.mutate({ ...base, date, amount }) : file.mutate({ ...base, date }))
  return (
    <Dialog open size="sm" onClose={onClose} title={paid ? 'Erstattung eintragen' : 'Antrag gestellt'} hint={paid ? `Beantragt waren ${formatEuro(relief.claim?.amount ?? 0)}` : `${formatEuro(relief.amount)}. Danach sind die Mengen dieser Entlastung gesperrt.`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="energy-claim" disabled={!date || (paid && amount === null)} busy={file.isPending || pay.isPending}>Eintragen</Button></>}>
      <Form id="energy-claim" onSubmit={submit}>
        <Fields columns={1}>
          <Field label={paid ? 'Gezahlt am' : 'Gestellt am'}><DateInput value={date} onChange={setDate} /></Field>
          {paid && <Field label="Betrag"><MoneyInput value={amount} onChange={setAmount} /></Field>}
        </Fields>
      </Form>
    </Dialog>
  )
}
