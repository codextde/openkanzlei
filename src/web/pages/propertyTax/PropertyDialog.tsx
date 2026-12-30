import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { today } from '~/core/dates.ts'
import type { State } from '~/core/tax/est.ts'
import { type Owner, OWNERSHIP, type Parcel } from '~/core/tax/property/form.ts'
import { hamburgRate } from '~/core/tax/property/tables.ts'
import { emptyFacts, type Facts, type Kind, KINDS } from '~/core/tax/property/types.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, cx, DateInput, Dialog, Field, Fields, Form, NumberInput, Segmented, Select, TextArea, TextInput } from '../../kit/index.ts'
import { Count, FactsForm, Section, Share } from './FactsForm.tsx'
import { PropertyRateHint } from './Municipal.tsx'
import { Result } from './Result.tsx'
import { type Detail, STATES } from './shared.tsx'

type Property = Detail['property']
const noParcel: Parcel = { district: '', sheet: '', field: '', parcel: '', area: 0, numerator: 1, denominator: 1 }

/** Register entry; a new one asks for the figures in a second step. */
export function PropertyDialog({ property, onClose, onSaved }: { property?: Property; onClose: () => void; onSaved?: (id: number) => void }) {
  const client = useClient()
  const [step, setStep] = useState<1 | 2>(1)
  const [form, setForm] = useState(() => ({
    name: property?.name ?? '', state: (property?.state ?? client.state) as State, street: property?.street ?? '', zip: property?.zip ?? '', place: property?.place ?? '', taxOffice: property?.taxOffice ?? '', fileNumber: property?.fileNumber ?? '',
    usage: property?.usage ?? '', ownership: property?.ownership ?? (client.legalForm === 'privat' || client.legalForm === 'einzelunternehmen' || client.legalForm === 'freiberufler' ? 0 : 2), soldOn: property?.soldOn ?? null as string | null, note: property?.note ?? '',
  }))
  const [parcels, setParcels] = useState<Parcel[]>(property?.parcels ?? [noParcel])
  const [owners, setOwners] = useState<Owner[]>(property?.owners ?? [{ name: client.name, street: client.street ?? '', city: [client.zip, client.city].filter(Boolean).join(' '), taxNumber: client.taxNumber ?? '', taxId: client.taxId ?? '', numerator: 1, denominator: 1 }])
  const [facts, setFacts] = useState<Facts>(emptyFacts('single'))
  const [kind, setKind] = useState<'main' | 'new'>('main')
  const [startedOn, setStartedOn] = useState<string | null>(null)
  const [rate, setRate] = useState<number | null>(null)
  const [error, setError] = useState<{ text: string; field?: string } | null>(null)
  const save = api.propertyTax.save.useMutation({
    success: property ? 'Stammdaten gespeichert' : 'Grundstück angelegt', onSuccess: ({ id }) => (onClose(), onSaved?.(id)),
    onError: (e) => (setError({ text: e.message, field: e.field }), true),
  })
  const parcel = (i: number, change: Partial<Parcel>) => setParcels(parcels.map((p, n) => (n === i ? { ...p, ...change } : p)))
  const owner = (i: number, change: Partial<Owner>) => setOwners(owners.map((o, n) => (n === i ? { ...o, ...change } : o)))
  const next = () => {
    if (form.name.trim().length < 2) return setError({ text: 'Bezeichnung fehlt', field: 'name' })
    if (!form.place.trim()) return setError({ text: 'Ort fehlt', field: 'place' })
    setError(null)
    // The parcels are known by now, so their area need not be typed again.
    const area = parcels.reduce((n, p) => n + p.area * (p.denominator ? p.numerator / p.denominator : 1), 0)
    if (area > 0 && facts.zones.length === 1 && !facts.zones[0]!.area) setFacts({ ...facts, zones: [{ ...facts.zones[0]!, area: Math.round(area) }] })
    setStep(2)
  }
  const submit = () => {
    if (!property && step === 1) return next()
    const rows = parcels.filter((p) => p.district || p.parcel || p.area)
    save.mutate({ clientId: client.id, id: property?.id, ...form, note: form.note || null, parcels: rows, owners, ...(property ? {} : { facts, kind, startedOn, rate }) })
  }
  const bad = (field: string) => (error?.field === field ? error.text : undefined)
  const pickKind = (k: Kind) => {
    const fresh = emptyFacts(k)
    setFacts(k === 'farm' || facts.kind === 'farm' ? fresh : { ...fresh, zones: facts.zones, level: facts.level, average: facts.average, buildings: k === 'vacant' ? [] : facts.buildings.length ? facts.buildings : fresh.buildings })
  }
  const byLaw = form.state === 'HH' ? hamburgRate(facts.kind === 'farm' ? 'A' : 'B', new Date().getFullYear()) : null
  return (
    <Dialog open size="lg" onClose={onClose} title={property ? 'Stammdaten' : step === 1 ? 'Neues Grundstück' : form.name} hint={property ? undefined : step === 1 ? 'Schritt 1 von 2: Lage und Eigentümer' : 'Schritt 2 von 2: Angaben für die Berechnung'} footer={
      <>
        {step === 2 ? <Button onClick={() => setStep(1)}>Zurück</Button> : <Button onClick={onClose}>Abbrechen</Button>}
        <Button look="primary" type="submit" form="property" busy={save.isPending}>{property || step === 2 ? 'Speichern' : 'Weiter'}</Button>
      </>
    }>
      <Form id="property" className="grid gap-6" onSubmit={submit}>
        {step === 1 ? (
          <>
            <Fields columns={2}>
              <Field label="Bezeichnung" error={bad('name')}><TextInput value={form.name} onChange={(name) => setForm({ ...form, name })} /></Field>
              <Field label="Land" error={bad('state')}><Select value={form.state} onChange={(state) => setForm({ ...form, state })} options={STATES} /></Field>
              <Field label="Straße und Hausnummer"><TextInput value={form.street} onChange={(street) => setForm({ ...form, street })} /></Field>
              <div className="grid grid-cols-[96px_1fr] gap-3">
                <Field label="PLZ"><TextInput inputMode="numeric" value={form.zip} onChange={(zip) => setForm({ ...form, zip })} /></Field>
                <Field label="Ort" error={bad('place')}><TextInput value={form.place} onChange={(place) => setForm({ ...form, place })} /></Field>
              </div>
              <Field label="Aktenzeichen" hint="Früher Einheitswertnummer"><TextInput value={form.fileNumber} onChange={(fileNumber) => setForm({ ...form, fileNumber })} /></Field>
              <Field label="Finanzamt"><TextInput value={form.taxOffice} onChange={(taxOffice) => setForm({ ...form, taxOffice })} /></Field>
              <Field label="Nutzung"><TextInput value={form.usage} onChange={(usage) => setForm({ ...form, usage })} /></Field>
              {property && <Field label="Verkauft am" hint="Der Verkäufer schuldet die Steuer bis Jahresende"><DateInput value={form.soldOn} onChange={(soldOn) => setForm({ ...form, soldOn })} /></Field>}
            </Fields>
            <Section title="Flurstücke" action={<Button size="sm" icon={Plus} onClick={() => setParcels([...parcels, { ...noParcel, district: parcels.at(-1)?.district ?? '', sheet: parcels.at(-1)?.sheet ?? '' }])}>Flurstück</Button>}>
              {parcels.map((p, i) => (
                <div key={i} className="grid gap-3 grid-cols-2 sm:grid-cols-[1.5fr_1fr_56px_1fr_1fr_84px_34px] items-end">
                  <Field label="Gemarkung" className="col-span-2 sm:col-span-1"><TextInput value={p.district} onChange={(district) => parcel(i, { district })} /></Field>
                  <Field label="Grundbuchblatt"><TextInput value={p.sheet} onChange={(sheet) => parcel(i, { sheet })} /></Field>
                  <Field label="Flur"><TextInput value={p.field} onChange={(field) => parcel(i, { field })} /></Field>
                  <Field label="Flurstück"><TextInput value={p.parcel} onChange={(n) => parcel(i, { parcel: n })} /></Field>
                  <Field label="Fläche in m²"><Count value={p.area} onChange={(area) => parcel(i, { area })} /></Field>
                  <Field label="Anteil"><Share value={p} onChange={(part) => parcel(i, part)} /></Field>
                  <Button look="quiet" icon={X} aria-label="Flurstück entfernen" onClick={() => setParcels(parcels.filter((_, n) => n !== i))} />
                </div>
              ))}
            </Section>
            <Section title="Eigentümer" action={<Button size="sm" icon={Plus} onClick={() => setOwners([...owners, { name: '', street: '', city: '', taxNumber: '', taxId: '', numerator: 1, denominator: 2 }])}>Person</Button>}>
              <Fields columns={2}><Field label="Eigentumsverhältnis"><Select value={form.ownership} onChange={(ownership) => setForm({ ...form, ownership })} options={OWNERSHIP.map((label, value) => ({ value, label }))} /></Field></Fields>
              {owners.map((o, i) => (
                <div key={i} className={cx('grid gap-3 grid-cols-2 sm:grid-cols-[1fr_1fr_1fr_34px] items-end', i > 0 && 'border-t border-line pt-3')}>
                  <Field label="Name" className="col-span-2 sm:col-span-1"><TextInput value={o.name} onChange={(name) => owner(i, { name })} /></Field>
                  <Field label="Straße"><TextInput value={o.street} onChange={(street) => owner(i, { street })} /></Field>
                  <Field label="PLZ und Ort"><TextInput value={o.city} onChange={(city) => owner(i, { city })} /></Field>
                  <Button look="quiet" icon={X} aria-label="Person entfernen" disabled={owners.length === 1} onClick={() => setOwners(owners.filter((_, n) => n !== i))} className="max-sm:order-last max-sm:justify-self-start" />
                  <Field label="Steuernummer"><TextInput value={o.taxNumber} onChange={(taxNumber) => owner(i, { taxNumber })} /></Field>
                  <Field label="Identifikationsnummer"><TextInput inputMode="numeric" value={o.taxId} onChange={(taxId) => owner(i, { taxId })} /></Field>
                  <Field label="Anteil"><Share value={o} onChange={(part) => owner(i, part)} /></Field>
                </div>
              ))}
            </Section>
            {property && <Field label="Notiz"><TextArea rows={2} value={form.note} onChange={(note) => setForm({ ...form, note })} /></Field>}
          </>
        ) : (
          <>
            <Fields columns={2}>
              <Field label="Art"><Select value={facts.kind} onChange={pickKind} options={KINDS} /></Field>
              <Field label={byLaw === null ? 'Hebesatz der Gemeinde in %' : 'Hebesatz in %'} hint={byLaw === null ? <PropertyRateHint state={form.state} place={form.place} year={new Date().getFullYear()} kind={facts.kind} value={rate} onTake={setRate} /> : `${byLaw} % nach Hamburger Landesrecht`}><NumberInput digits={2} value={rate === null ? byLaw : rate / 100} onChange={(n) => setRate(n === null ? null : Math.round(n * 100))} /></Field>
            </Fields>
            <div className="flex flex-wrap items-end gap-4">
              <Segmented label="Seit wann" value={kind} onChange={setKind} items={[{ value: 'main', label: 'Bestand am 1.1.2022' }, { value: 'new', label: 'Später entstanden' }]} />
              {kind === 'new' && <Field label="Entstanden am" error={bad('changedOn')}><DateInput value={startedOn} onChange={setStartedOn} reference={today()} /></Field>}
            </div>
            <FactsForm fresh state={form.state} place={form.place} parcels={parcels} facts={facts} onChange={setFacts} />
            <Result state={form.state} facts={facts} year={new Date().getFullYear()} rate={rate ?? (byLaw === null ? null : byLaw * 100)} />
          </>
        )}
        {error && <p className="text-bad" role="alert">{error.text}</p>}
      </Form>
    </Dialog>
  )
}
