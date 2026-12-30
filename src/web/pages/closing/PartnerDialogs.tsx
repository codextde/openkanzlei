import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { Button, Checkbox, DateInput, Dialog, Field, Form, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import type { Kind, PartnerData } from './PartnerBooks.tsx'
import { useYear } from './parts.tsx'

export interface EntryForm {
  id?: number
  shareholderId: number
  kind: Kind
  date: string
  debit: string
  credit: string
  amount: number
  opening: boolean
  text: string
  carId?: number | null
}
export interface CarForm {
  drive: 'normal' | 'electric' | 'hybrid'
  listPrice: number
  commuteKm: number
  commuteDays: number | null
  logbook: { total: number; private: number; commute: number } | null
}
export interface AssetForm {
  id?: number
  shareholderId: number
  kind: Kind
  account: string
  name: string
  acquired: string
  cost: number
  months: number | null
  rate: number | null
  takenValue: number | null
  leftOn: string | null
  car: CarForm | null
}

export function EntryDialog({ item, data, onClose }: { item: EntryForm; data: PartnerData; onClose: () => void }) {
  const { key, year } = useYear()
  const [form, setForm] = useState(item)
  const [own, setOwn] = useState(false)
  const set = (change: Partial<EntryForm>) => setForm({ ...form, ...change })
  const save = api.closing.savePartnerEntry.useMutation({ success: 'Gebucht', onSuccess: onClose })
  const remove = api.closing.removePartnerEntry.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const templates = data.templates[form.kind]
  const found = templates.findIndex((t) => t.debit === form.debit && t.credit === form.credit && Boolean(t.opening) === form.opening)
  const chosen = own ? -1 : found
  const accounts = data.accounts[form.kind].map((a) => ({ value: a.nr, label: a.name }))
  const pick = (value: string) => {
    const template = templates[Number(value)]
    setOwn(!template)
    if (template) set({ debit: template.debit, credit: template.credit, opening: Boolean(template.opening), date: template.opening ? year.start : form.date })
    else set({ opening: false })
  }
  const { id, ...rest } = form
  const cars = form.kind === 'special' ? (data.books.find((b) => b.id === form.shareholderId)?.special.goods.filter((g) => g.use) ?? []) : []
  const isCost = [form.debit, form.credit].some((nr) => data.accounts[form.kind].find((a) => a.nr === nr)?.side === 'cost')
  return (
    <Dialog open onClose={onClose} title={id ? 'Buchung ändern' : 'Neue Buchung'}
      footer={<>{id && <Button look="danger" className="mr-auto" onClick={() => remove.mutate({ ...key, id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="partner-entry" busy={save.isPending}>Buchen</Button></>}>
      <Form id="partner-entry" onSubmit={() => save.mutate({ ...key, id, item: { shareholderId: rest.shareholderId, kind: rest.kind, date: rest.date, debit: rest.debit, credit: rest.credit, amount: rest.amount, opening: rest.opening, carId: rest.carId ?? null, text: rest.text || templates[chosen]?.label || 'Buchung' } })} className="grid gap-3">
        <Field label="Vorgang"><Select value={String(chosen)} onChange={pick} options={[...templates.map((t, i) => ({ value: String(i), label: t.label })), { value: '-1', label: 'Andere Buchung' }]} /></Field>
        {(chosen < 0 || form.opening) && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Soll"><Select value={form.debit} onChange={(debit) => set({ debit })} options={accounts} /></Field>
            <Field label="Haben"><Select value={form.credit} onChange={(credit) => set({ credit })} options={accounts} /></Field>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-[150px_150px_1fr]">
          <Field label="Datum"><DateInput disabled={form.opening} reference={year.end} value={form.date} onChange={(date) => date && set({ date })} /></Field>
          <Field label="Betrag"><MoneyInput value={form.amount || null} onChange={(v) => set({ amount: v ?? 0 })} /></Field>
          <Field label="Text"><TextInput value={form.text} placeholder={templates[chosen]?.label} onChange={(text) => set({ text })} /></Field>
        </div>
        {cars.length > 0 && isCost && <Field label="Gehört zum Fahrzeug" hint="Die Kosten begrenzen den Wert der privaten Nutzung." className="max-w-72"><Select value={String(form.carId ?? '')} onChange={(v) => set({ carId: v ? Number(v) : null })} options={[{ value: '', label: cars.length === 1 ? 'Nach dem Text' : 'Keins' }, ...cars.map((g) => ({ value: String(g.id), label: g.name }))]} /></Field>}
      </Form>
    </Dialog>
  )
}

const lives = { none: 'Keine Abschreibung', r300: 'Gebäude, 3 % im Jahr', r200: 'Gebäude, 2 % im Jahr', r250: 'Gebäude, 2,5 % im Jahr', m180: 'Firmenwert, 15 Jahre', own: 'Eigene Nutzungsdauer' }
type Life = keyof typeof lives
const lifeOf = (f: AssetForm): Life => (f.rate ? (`r${f.rate}` in lives ? (`r${f.rate}` as Life) : 'own') : f.months === 180 ? 'm180' : f.months ? 'own' : 'none')

export function AssetDialog({ item, data, onClose }: { item: AssetForm; data: PartnerData; onClose: () => void }) {
  const { key, client, year } = useYear()
  const [form, setForm] = useState(item)
  const [life, setLife] = useState<Life>(lifeOf(item))
  const set = (change: Partial<AssetForm>) => setForm({ ...form, ...change })
  const save = api.closing.savePartnerAsset.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.closing.removePartnerAsset.useMutation({ success: 'Entfernt', onSuccess: onClose })
  const special = form.kind === 'special'
  const first = client.fiscalYearStart
  const older = form.acquired < first
  const choose = (next: Life) => {
    setLife(next)
    set({ rate: next.startsWith('r') ? Number(next.slice(1)) : null, months: next === 'm180' ? 180 : null })
  }
  const { id } = form
  const isCar = special && form.account === '0300'
  return (
    <Dialog open onClose={onClose} title={id ? form.name : special ? 'Neues Wirtschaftsgut' : 'Neuer Mehr- oder Minderwert'}
      footer={<>{id && <Button look="danger" className="mr-auto" onClick={() => remove.mutate({ ...key, id })}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="partner-asset" busy={save.isPending}>Speichern</Button></>}>
      <Form id="partner-asset" onSubmit={() => save.mutate({ ...key, id, item: { shareholderId: form.shareholderId, kind: form.kind, account: form.account, name: form.name, acquired: form.acquired, cost: form.cost, months: form.months, rate: form.rate, takenValue: older ? form.takenValue : null, leftOn: form.leftOn, car: isCar ? form.car : null } })} className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Bezeichnung"><TextInput value={form.name} placeholder={special ? 'Betriebshalle Dorfstraße' : 'Firmenwert aus dem Kauf des Anteils'} onChange={(name) => set({ name })} /></Field>
          <Field label="Art"><Select value={form.account} onChange={(account) => set({ account })} options={data.accounts[form.kind].filter((a) => a.side === 'asset').map((a) => ({ value: a.nr, label: a.name }))} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={special ? 'Zugang' : 'Erwerb des Anteils'}><DateInput value={form.acquired} onChange={(acquired) => acquired && set({ acquired })} /></Field>
          <Field label={special ? 'Kosten oder Einlagewert' : 'Mehrwert'} hint={special ? undefined : 'Minderwert mit Minus'}><MoneyInput value={form.cost || null} onChange={(v) => set({ cost: v ?? 0 })} /></Field>
          {older && <Field label={`Buchwert am ${formatDate(first)}`}><MoneyInput value={form.takenValue} onChange={(takenValue) => set({ takenValue })} /></Field>}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Abschreibung" className="sm:col-span-2"><Select value={life} onChange={choose} options={lives} /></Field>
          {life === 'own' && <Field label="Nutzungsdauer in Monaten"><NumberInput digits={0} value={form.months} onChange={(months) => set({ months, rate: null })} /></Field>}
        </div>
        {isCar && <CarFields car={form.car} year={year.name} onChange={(car) => set({ car })} />}
        {id && <Field label="Abgang am" hint="Verkauf oder Entnahme. Der Buchwert geht aus dem Kapital." className="max-w-56"><DateInput value={form.leftOn} onChange={(leftOn) => set({ leftOn })} /></Field>}
      </Form>
    </Dialog>
  )
}

const drives = { none: 'Kein Fahrzeug', normal: 'Verbrenner', electric: 'Elektro', hybrid: 'Hybrid' }
/** Private use of the partner's car: 1 % of the list price or the logbook, never more than the car costs. */
function CarFields({ car, year, onChange }: { car: CarForm | null; year: string; onChange: (car: CarForm | null) => void }) {
  const set = (change: Partial<CarForm>) => onChange({ ...(car ?? { drive: 'normal', listPrice: 0, commuteKm: 0, commuteDays: null, logbook: null }), ...change })
  const km = (field: 'total' | 'private' | 'commute', label: string) => <Field label={label}><NumberInput digits={0} value={car?.logbook?.[field] || null} onChange={(v) => set({ logbook: { total: 0, private: 0, commute: 0, ...car?.logbook, [field]: v ?? 0 } })} /></Field>
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Fahrzeug, Antrieb"><Select value={car?.drive ?? 'none'} onChange={(v) => (v === 'none' ? onChange(null) : set({ drive: v }))} options={drives} /></Field>
        {car && <Field label="Listenpreis brutto" hint="Leer: keine private Nutzung"><MoneyInput value={car.listPrice || null} onChange={(v) => set({ listPrice: v ?? 0 })} /></Field>}
        {car && <Field label="Weg zum Betrieb in km"><NumberInput digits={1} value={car.commuteKm || null} onChange={(v) => set({ commuteKm: v ?? 0 })} /></Field>}
        {car && <Field label="Tage im Monat" hint="Leer: 0,03 %"><NumberInput digits={0} value={car.commuteDays} onChange={(commuteDays) => set({ commuteDays })} /></Field>}
      </div>
      {car && car.listPrice > 0 && (
        <>
          <Checkbox checked={Boolean(car.logbook)} onChange={(on) => set({ logbook: on ? { total: 0, private: 0, commute: 0 } : null })} label={`Fahrtenbuch für ${year} statt 1 % vom Listenpreis`} />
          {car.logbook && <div className="grid gap-3 sm:grid-cols-4">{km('total', 'Kilometer gesamt')}{km('private', 'davon privat')}{km('commute', 'davon zum Betrieb')}</div>}
        </>
      )}
    </>
  )
}
