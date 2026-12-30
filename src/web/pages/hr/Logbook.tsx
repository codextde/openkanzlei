import { useState } from 'react'
import { CarFront, Download, FileText, Pencil, Plus } from 'lucide-react'
import { today } from '~/core/dates.ts'
import { buyKinds, logbookDls, noPapers, type VehiclePapers } from '~/core/hr/logbookDls.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Button, Card, Checkbox, DateInput, Details, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Page, Select, Spinner, Stat, Stats, TextInput } from '../../kit/index.ts'
import { BookNotes, type Drive, DriveDialog, DriveList } from './DriveList.tsx'
import { StaffSelect } from './parts.tsx'

type Vehicle = Out<'hr', 'vehicles'>[number]
const share = (part: number, all: number) => (all ? `${((part / all) * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %` : undefined)

/** Mileage log per vehicle, append-only. */
export default function Logbook() {
  const client = useClient()
  const write = useCan('lohn:write')
  const period = usePeriod()
  const vehicles = api.hr.vehicles.use({ clientId: client.id })
  const [chosen, setChosen] = useState<number | null>(null)
  const [edit, setEdit] = useState<Partial<Vehicle> | null>(null)
  const [drive, setDrive] = useState<{ drive?: Drive; cancel?: boolean } | null>(null)
  const list = vehicles.data ?? []
  const vehicleId = chosen ?? list.find((v) => !v.archived)?.id ?? list[0]?.id
  const { data } = api.hr.logbook.use(vehicleId ? { clientId: client.id, vehicleId, from: period.from, to: period.to } : false)
  const add = api.hr.addDrive.useMutation({ success: 'Eingetragen', onError: () => true })
  if (!vehicles.data) return <Spinner />
  const vehicle = list.find((v) => v.id === vehicleId)
  return (
    <Page title="Fahrtenbuch" hint={vehicle && [vehicle.name, vehicle.driver && `gefahren von ${vehicle.driver}`].filter(Boolean).join(', ')}
      actions={<>
        {list.length > 1 && <Select aria-label="Fahrzeug" className="w-auto!" value={vehicleId} onChange={setChosen} options={list.map((v) => ({ value: v.id, label: `${v.plate}${v.archived ? ' (stillgelegt)' : ''}` }))} />}
        {vehicle && <Button icon={FileText} href={`/api/hr/logbook/${client.id}/${vehicle.id}?from=${period.from}&to=${period.to}`}>PDF</Button>}
        {list.length > 0 && Number(period.to.slice(0, 4)) >= logbookDls.from && <Button icon={Download} href={`/api/hr/logbook-dls/${client.id}?year=${period.to.slice(0, 4)}`}>Für die Prüfung</Button>}
        {write && vehicle && <Button icon={Pencil} aria-label="Fahrzeug ändern" onClick={() => setEdit(vehicle)} />}
        {write && <Button icon={CarFront} onClick={() => setEdit({ startDate: today() })}>Neues Fahrzeug</Button>}
        {write && vehicle && !vehicle.archived && <Button look="primary" icon={Plus} onClick={() => setDrive({})}>Fahrt eintragen</Button>}
      </>}>
      {!vehicle ? <Card><Empty icon={CarFront} title="Noch kein Fahrzeug" action={write && <Button look="primary" onClick={() => setEdit({ startDate: today() })}>Fahrzeug anlegen</Button>}>Mit einem ordnungsgemäßen Fahrtenbuch wird die private Nutzung nach gefahrenen Kilometern versteuert statt mit 1 % vom Listenpreis.</Empty></Card> : !data ? <Spinner /> : (
        <>
          <Stats>
            <Stat label="Gefahren" value={`${data.sum.km.toLocaleString('de-DE')} km`} /><Stat label="Dienstlich" value={`${data.sum.business.toLocaleString('de-DE')} km`} delta={share(data.sum.business, data.sum.km)} />
            <Stat label="Wohnung und Arbeit" value={`${data.sum.commute.toLocaleString('de-DE')} km`} delta={share(data.sum.commute, data.sum.km)} /><Stat label="Privat" value={`${data.sum.private.toLocaleString('de-DE')} km`} delta={share(data.sum.private, data.sum.km)} />
          </Stats>
          <BookNotes book={data} />
          <Card flush><DriveList book={data} onEdit={write ? (d, cancel) => setDrive({ drive: d, cancel }) : undefined} /></Card>
        </>
      )}
      {edit && <VehicleDialog vehicle={edit} onClose={() => setEdit(null)} />}
      {drive && vehicleId && data && <DriveDialog {...drive} nextKm={data.nextKm} onClose={() => setDrive(null)} onSave={(v) => add.mutateAsync({ clientId: client.id, vehicleId, ...v })} />}
    </Page>
  )
}

function VehicleDialog({ vehicle, onClose }: { vehicle: Partial<Vehicle>; onClose: () => void }) {
  const client = useClient()
  const [v, setV] = useState({ plate: vehicle.plate ?? '', name: vehicle.name ?? '', archived: Boolean(vehicle.archived) })
  const [employeeId, setEmployee] = useState<number | null>(vehicle.employeeId ?? null)
  const [startKm, setStartKm] = useState<number | null>(vehicle.startKm ?? null)
  const [startDate, setStartDate] = useState<string | null>(vehicle.startDate ?? today())
  const [papers, setPapers] = useState<VehiclePapers>({ ...noPapers, ...vehicle.papers })
  const paper = (patch: Partial<VehiclePapers>) => setPapers({ ...papers, ...patch })
  const save = api.hr.saveVehicle.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const used = (vehicle.drives ?? 0) > 0
  const ready = v.plate.trim().length >= 3 && startKm !== null && startDate
  return (
    <Dialog open title={vehicle.id ? 'Fahrzeug ändern' : 'Neues Fahrzeug'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="vehicle" busy={save.isPending} disabled={!ready}>Speichern</Button></>}>
      <Form id="vehicle" className="grid grid-cols-1 gap-3.5" onSubmit={() => ready && save.mutate({ clientId: client.id, id: vehicle.id, plate: v.plate, name: v.name || null, archived: v.archived, employeeId: employeeId || null, startKm, startDate, papers: Object.values(papers).some((x) => x !== null) ? papers : null })}>
        <Fields>
          <Field label="Kennzeichen"><TextInput autoFocus value={v.plate} onChange={(plate) => setV({ ...v, plate: plate.toUpperCase() })} placeholder="SHA-AB 123" /></Field><Field label="Fahrzeug"><TextInput value={v.name} onChange={(name) => setV({ ...v, name })} placeholder="VW Caddy" /></Field>
          <Field label="Beginn des Fahrtenbuchs" hint={used ? 'Es gibt schon Fahrten.' : undefined}><DateInput disabled={used} value={startDate} onChange={setStartDate} /></Field><Field label="Kilometerstand am Beginn"><NumberInput disabled={used} digits={0} value={startKm} onChange={setStartKm} /></Field>
        </Fields>
        <Field label="Fahrer" hint="Trägt die Fahrten selbst am Handy ein, wenn er einen Zugang hat."><StaffSelect value={employeeId} onChange={setEmployee} empty="Kein fester Fahrer" /></Field>
        <Details label="Fahrzeugschein und Kauf">
          <Fields>
            <Field label="Fahrgestellnummer" hint="Feld E, nötig für die Prüfung ab 2027"><TextInput maxLength={17} value={papers.vin} onChange={(x) => paper({ vin: x.toUpperCase() || null })} /></Field>
            <Field label="Fahrzeugklasse und Aufbau" hint="Feld 5"><TextInput value={papers.body} onChange={(x) => paper({ body: x || null })} /></Field>
            <Field label="Schlüssel für den Kraftstoff" hint="Feld 10"><TextInput maxLength={8} value={papers.fuel} onChange={(x) => paper({ fuel: x || null })} /></Field>
            <Field label="CO₂ in Gramm je km" hint="Feld V.7"><NumberInput digits={0} value={papers.co2} onChange={(co2) => paper({ co2 })} /></Field>
            <Field label="Erstzulassung"><DateInput value={papers.firstDate} onChange={(firstDate) => paper({ firstDate })} /></Field>
            <Field label="Übergabe"><DateInput value={papers.handedDate} onChange={(handedDate) => paper({ handedDate })} /></Field>
            <Field label="Anschaffung"><Select value={papers.bought} empty="Bitte wählen" options={buyKinds} onChange={(x) => paper({ bought: x ? (`${x}` as VehiclePapers['bought']) : null })} /></Field>
            <Field label="Halter" hint="Leer: der Betrieb"><TextInput value={papers.holder} onChange={(x) => paper({ holder: x || null })} /></Field>
            <Field label="Bruttolistenpreis"><MoneyInput value={papers.listPrice} onChange={(listPrice) => paper({ listPrice })} /></Field>
            <Field label="Kaufpreis, brutto"><MoneyInput value={papers.price} onChange={(price) => paper({ price })} /></Field>
            <Field label="Akku in kWh"><TextInput maxLength={12} value={papers.battery} onChange={(x) => paper({ battery: x || null })} /></Field>
            <Field label="Elektrische Reichweite in km"><NumberInput digits={0} value={papers.range} onChange={(range) => paper({ range })} /></Field>
          </Fields>
        </Details>
        {vehicle.id && <Checkbox checked={v.archived} onChange={(archived) => setV({ ...v, archived })} label="Stillgelegt oder verkauft, keine neuen Fahrten" />}
      </Form>
    </Dialog>
  )
}
