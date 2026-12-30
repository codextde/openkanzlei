import { useState } from 'react'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { addMonths, formatMonth, today } from '~/core/dates.ts'
import { api, type Out } from '../../../api.ts'
import { Button, Card, Select, Spinner, Toolbar } from '../../../kit/index.ts'
import { type Drive, DriveDialog, DriveList } from '../DriveList.tsx'

/** The driver enters each drive right away. */
export function MyLogbook({ vehicles, job }: { vehicles: Out<'hr', 'myTrips'>['vehicles']; job?: number }) {
  const [vehicleId, setVehicle] = useState(vehicles[0]!.id)
  const now = today().slice(0, 7)
  const [month, setMonth] = useState(now)
  const [drive, setDrive] = useState<{ drive?: Drive; cancel?: boolean } | null>(null)
  const { data } = api.hr.myLogbook.use({ job, vehicleId, month })
  const add = api.hr.myDrive.useMutation({ success: 'Eingetragen', onError: () => true })
  const go = (step: number) => setMonth(addMonths(`${month}-01`, step).slice(0, 7))
  return (
    <>
      <Toolbar>
        {vehicles.length > 1 ? <Select aria-label="Fahrzeug" className="w-auto!" value={vehicleId} onChange={setVehicle} options={vehicles.map((v) => ({ value: v.id, label: v.plate }))} /> : <span className="font-medium">{vehicles[0]!.plate}</span>}
        <Button icon={ChevronLeft} aria-label="Monat zurück" onClick={() => go(-1)} /><span className="w-32 text-center">{formatMonth(month)}</span><Button icon={ChevronRight} aria-label="Monat vor" disabled={month >= now} onClick={() => go(1)} />
        <Button look="primary" icon={Plus} onClick={() => setDrive({})}>Fahrt eintragen</Button>
      </Toolbar>
      <Card flush>{data ? <DriveList book={data} onEdit={(d, cancel) => setDrive({ drive: d, cancel })} /> : <Spinner />}</Card>
      {drive && data && <DriveDialog {...drive} nextKm={data.nextKm} onClose={() => setDrive(null)} onSave={(v) => add.mutateAsync({ job, vehicleId, ...v })} />}
    </>
  )
}
