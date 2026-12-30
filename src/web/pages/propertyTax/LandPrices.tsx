import { useState } from 'react'
import { Search } from 'lucide-react'
import { formatDate, type IsoDate } from '~/core/dates.ts'
import { type Cents, formatEuro } from '~/core/money.ts'
import type { State } from '~/core/tax/est.ts'
import type { Parcel } from '~/core/tax/property/form.ts'
import { landServices } from '~/core/tax/property/landPrices.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, DateInput, Dialog, Field, Fields, Form, Select, Table, TextInput } from '../../kit/index.ts'
import { STATES } from './shared.tsx'

type Found = Out<'propertyTax', 'landPrices'>
export interface TakenPrice { price: Cents; date: IsoDate; area: number }
interface Props { state?: State; parcel?: Pick<Parcel, 'district' | 'field' | 'parcel'>; date: IsoDate | null; fixedDate?: boolean; onTake: (found: TakenPrice) => void }
const options = (Object.keys(landServices) as State[]).map((value) => ({ value, label: STATES[value] }))

/** Asks the open service of the state for the Bodenrichtwert of a parcel. */
export function LandPriceButton(props: Props) {
  const [open, setOpen] = useState(false)
  if (props.state && !landServices[props.state]) return null
  return <><Button size="sm" icon={Search} onClick={() => setOpen(true)}>Bodenrichtwert</Button>{open && <LandPriceDialog {...props} onClose={() => setOpen(false)} />}</>
}
function LandPriceDialog({ state, parcel, date, fixedDate, onTake, onClose }: Props & { onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState({ state: (state ?? (landServices[client.state as State] ? client.state : options[0]!.value)) as State, district: parcel?.district ?? '', field: parcel?.field ?? '', parcel: parcel?.parcel ?? '', date })
  const [found, setFound] = useState<Found | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const change = (c: Partial<typeof form>) => (setForm({ ...form, ...c }), setFound(null), setError(''))
  const ask = () => {
    if (!form.date) return
    setBusy(true)
    setError('')
    api.propertyTax.landPrices.call({ clientId: client.id, ...form, date: form.date }).then(setFound, (e: Error) => setError(e.message)).finally(() => setBusy(false))
  }
  return (
    <Dialog open onClose={onClose} title="Bodenrichtwert nachschlagen" hint="Fragt den Dienst des Landes. Gesendet wird nur das Flurstück." footer={<><Button onClick={onClose}>Schließen</Button><Button look="primary" type="submit" form="landPrice" disabled={!form.district || !form.parcel || !form.date} busy={busy}>Nachschlagen</Button></>}>
      <Form id="landPrice" className="grid gap-4" onSubmit={ask}>
        <Fields>
          {!state && <Field label="Land"><Select value={form.state} onChange={(s) => change({ state: s })} options={options} /></Field>}
          <Field label="Gemarkung"><TextInput value={form.district} onChange={(district) => change({ district })} /></Field>
          <Field label="Flur" hint="Leer, wenn es keine gibt."><TextInput value={form.field} onChange={(field) => change({ field })} /></Field>
          <Field label="Flurstück"><TextInput value={form.parcel} placeholder="311/7" onChange={(p) => change({ parcel: p })} /></Field>
          {!fixedDate && <Field label="Stichtag"><DateInput value={form.date} onChange={(d) => change({ date: d })} /></Field>}
        </Fields>
        {error && <p className="text-bad" role="alert">{error}</p>}
        {found && (
          <div className="grid gap-3">
            <p>{found.parcel.where || 'Flurstück gefunden'}, {found.parcel.area.toLocaleString('de-DE')} m² laut Kataster</p>
            <Table rows={found.prices} rowKey={(p) => `${p.zone}-${p.price}`} columns={[
              { key: 'use', label: 'Nutzung', sortable: false, render: (p) => <>{p.use}<span className="block text-sm text-muted">Zone {p.zone}, zum {formatDate(p.date)}</span></> },
              { key: 'price', label: 'Je m²', type: 'money', sortable: false },
              { key: 'take', label: '', sortable: false, width: 120, render: (p) => <Button size="sm" aria-label={`${formatEuro(p.price)} übernehmen`} onClick={() => (onTake({ price: p.price, date: p.date, area: found.parcel.area }), onClose())}>Übernehmen</Button> },
            ]} />
            {found.prices.length > 1 && <Callout tone="plain">Mehrere Zonen liegen übereinander. Wählen Sie die, die zur Nutzung passt.</Callout>}
            <p className="text-sm text-faint">{found.source}, {found.licence}. Karte: <a className="text-accent" href={found.page} target="_blank" rel="noreferrer">{new URL(found.page).host}</a></p>
          </div>
        )}
      </Form>
    </Dialog>
  )
}
