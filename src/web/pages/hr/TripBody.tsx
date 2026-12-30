import { useState } from 'react'
import { FileText, Pencil, Plus, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import type { TripDay } from '~/core/hr/travel.ts'
import { formatEuro } from '~/core/money.ts'
import type { Proc } from '~/server/module.ts'
import type { tripApi } from '~/server/modules/hr/tripApi.ts'
import { Badge, Button, Callout, Checkbox, Details, Facts, Money, Select } from '../../kit/index.ts'
import { ExpenseDialog, expenseLabels } from './ExpenseDialog.tsx'
import { TripForm } from './TripForm.tsx'
import { dayText, hour, type Trip, tripStatus, tripTone } from './parts.tsx'

type InputOf<P> = P extends Proc<infer I, any> ? I : never
export type TripValues = Omit<InputOf<(typeof tripApi)['saveTrip']>, 'clientId' | 'employeeId' | 'id'>
export type ExpenseValues = Omit<InputOf<(typeof tripApi)['saveExpense']>, 'clientId' | 'tripId' | 'id'>
export type Expense = Trip['expenses'][number]

/** What the page around it can do: the employer and the employee talk to different procedures. */
export interface TripPort {
  save(values: TripValues, id?: number): Promise<{ id: number }>
  saveExpense(tripId: number, values: ExpenseValues, id?: number): Promise<unknown>
  removeExpense(tripId: number, id: number): Promise<unknown>
  /** Stores a receipt and returns its document. */
  upload(file: File): Promise<number>
  receiptUrl(tripId: number, id: number): string
  countries: { country: string; places: string[] }[]
  /** Cost centres exist for the employer only. */
  costs?: boolean
  readOnly?: boolean
}

export const valuesOf = (t: Trip['trip']): TripValues => ({ purpose: t.purpose, site: t.site, start: t.start, end: t.end, overnight: t.overnight, km: t.km, vehicle: t.vehicle, route: t.route, cost: t.cost, days: t.days })
const nights = { receipt: 'mit Rechnung', flat: 'Pauschale', free: 'kostenlos' } as const

/** A trip with its days, receipts and sums. While it is a draft everything can be changed in place. */
export function TripBody({ trip, expenses, result, port }: Pick<Trip, 'trip' | 'expenses' | 'result'> & { port: TripPort }) {
  const [editing, setEditing] = useState(false)
  const [expense, setExpense] = useState<Expense | 'new' | null>(null)
  const [busy, setBusy] = useState(false)
  const edit = !port.readOnly && (trip.status === 'draft' || trip.status === 'rejected') ? port : undefined
  const changeDay = async (date: string, patch: Partial<TripDay>) => {
    setBusy(true)
    await edit!.save({ ...valuesOf(trip), days: trip.days.map((d) => (d.date === date ? { ...d, ...patch } : d)) }, trip.id).catch(() => null)
    setBusy(false)
  }
  const last = trip.end.slice(0, 10)
  const abroad = result.days.some((d) => d.country !== 'Deutschland')
  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid grid-cols-1 gap-1.5">
        <div className="flex items-center justify-between gap-3"><Badge tone={tripTone[trip.status]}>{tripStatus[trip.status]}</Badge>{edit && <Button size="sm" icon={Pencil} onClick={() => setEditing(true)}>Reisedaten ändern</Button>}</div>
        {trip.status === 'rejected' && trip.reason && <Callout tone="bad" title="Zurückgegeben">{trip.reason}</Callout>}
        <Facts items={[['Anlass', trip.purpose], ['Einsatzort', trip.site], ['Beginn', `${dayText(trip.start.slice(0, 10))}, ${hour(trip.start)}`], ['Ende', `${dayText(last)}, ${hour(trip.end)}`], ['Strecke', trip.route], ['Kostenstelle', trip.cost]]} />
      </div>

      <section>
        <h3 className="font-semibold mb-1">Verpflegung</h3>
        <ul className={busy ? 'opacity-60 pointer-events-none' : ''}>
          {result.days.map((d) => (
            <li key={d.date} className="border-t border-line first:border-0 py-2 grid gap-1.5">
              <div className="flex items-baseline justify-between gap-3"><span>{dayText(d.date)}{!edit && <span className="text-muted"> {[d.country, d.place].filter(Boolean).join(', ')}</span>}</span><span className="tabular-nums">{d.kind === 'none' ? <span className="text-sm text-muted">{d.note ?? 'keine Pauschale'}</span> : formatEuro(d.amount)}</span></div>
              {edit ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <CountrySelect value={d} countries={edit.countries} onChange={(patch) => changeDay(d.date, patch)} />
                  {d.kind !== 'none' && <><Checkbox checked={Boolean(d.breakfast)} onChange={(breakfast) => changeDay(d.date, { breakfast })} label="Frühstück" /><Checkbox checked={Boolean(d.lunch)} onChange={(lunch) => changeDay(d.date, { lunch })} label="Mittagessen" /><Checkbox checked={Boolean(d.dinner)} onChange={(dinner) => changeDay(d.date, { dinner })} label="Abendessen" /></>}
                  {trip.overnight && d.date < last && <label className="flex items-center gap-2 text-muted">Nacht <Select className="w-auto!" value={d.night ?? 'receipt'} onChange={(night) => changeDay(d.date, { night })} options={nights} /></label>}
                </div>
              ) : d.cut > 0 && <div className="text-sm text-muted">{formatEuro(d.base)} abzüglich gestellter Mahlzeiten ({[d.breakfast && 'Frühstück', d.lunch && 'Mittagessen', d.dinner && 'Abendessen'].filter(Boolean).join(', ')})</div>}
            </li>
          ))}
        </ul>
        {edit && <p className="text-sm text-muted mt-1">Haken setzen, wenn die Mahlzeit gestellt oder in der Hotelrechnung enthalten war. Sie wird von der Pauschale abgezogen.</p>}
      </section>

      <section>
        <div className="flex items-center justify-between gap-3 mb-1"><h3 className="font-semibold">Belege</h3>{edit && <Button size="sm" icon={Plus} onClick={() => setExpense('new')}>Beleg</Button>}</div>
        {expenses.length === 0 && <p className="text-muted">Keine Ausgaben eingetragen.</p>}
        <ul>
          {expenses.map((e) => (
            <li key={e.id} className="flex items-start gap-3 border-t border-line first:border-0 py-2">
              <span className="min-w-0 flex-1">
                <span className="block">{expenseLabels[e.kind]}{e.text && `: ${e.text}`}</span>
                <span className="block text-sm text-muted">{formatDate(e.day)}{e.paidBy === 'company' && ', von der Firma bezahlt'}{e.fxAmount && `, ${(e.fxAmount / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} ${e.currency}`}{e.kind === 'hospitality' && `, ${e.occasion}: ${e.guests}`}</span>
              </span>
              {e.documentId ? <Button look="quiet" size="sm" icon={FileText} aria-label="Beleg ansehen" href={port.receiptUrl(trip.id, e.id)} /> : <Badge tone="warn">ohne Beleg</Badge>}
              <Money cents={e.amount} className="pt-0.5" />
              {edit && <span className="flex"><Button look="quiet" size="sm" icon={Pencil} aria-label="Ändern" onClick={() => setExpense(e)} /><Button look="quiet" size="sm" icon={Trash2} aria-label="Löschen" onClick={() => edit.removeExpense(trip.id, e.id)} /></span>}
            </li>
          ))}
        </ul>
      </section>

      <Facts items={[['Verpflegung', formatEuro(result.meals)], ['Übernachtung pauschal', result.nights ? formatEuro(result.nights) : null], [`${trip.km} km zu ${formatEuro(result.kmRate)}`, trip.km ? formatEuro(result.km) : null], ['Belege', result.receipts ? formatEuro(result.receipts) : null], [<b key="t">Erstattung</b>, <b key="v">{formatEuro(result.total)}</b>], ['Von der Firma bezahlt', result.companyPaid ? formatEuro(result.companyPaid) : null]]} />
      {result.notes.length > 0 && <Callout tone="warn">{result.notes.map((n) => <div key={n}>{n}</div>)}</Callout>}
      {abroad && <Details label="Woher kommen die Sätze?"><p className="text-sm text-muted">Pauschbeträge für das Ausland aus dem BMF-Schreiben für das Jahr der Reise. Maßgeblich ist der Ort, der vor Mitternacht erreicht wird, am letzten Tag der letzte Tätigkeitsort.</p></Details>}
      {editing && edit && <TripForm initial={valuesOf(trip)} costs={edit.costs} onSave={(v) => edit.save(v, trip.id)} onClose={() => setEditing(false)} />}
      {expense && edit && <ExpenseDialog expense={expense === 'new' ? undefined : expense} trip={trip} port={edit} onClose={() => setExpense(null)} />}
    </div>
  )
}

function CountrySelect({ value, countries, onChange }: { value: TripDay; countries: TripPort['countries']; onChange: (patch: Partial<TripDay>) => void }) {
  const places = countries.find((c) => c.country === value.country)?.places ?? []
  return (
    <>
      <Select aria-label="Land" className="w-auto! max-w-48" value={value.country} onChange={(country) => onChange({ country, place: '' })} options={countries.map((c) => ({ value: c.country, label: c.country }))} />
      {places.length > 0 && <Select aria-label="Ort" className="w-auto! max-w-48" value={value.place || ''} onChange={(place) => onChange({ place })} empty="übriges Land" options={places.map((p) => ({ value: p, label: p }))} />}
    </>
  )
}
