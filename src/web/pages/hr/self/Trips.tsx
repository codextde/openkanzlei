import { useState } from 'react'
import { ChevronLeft, FileText, Plane, Plus, Send, Trash2, Undo2 } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { formatEuro } from '~/core/money.ts'
import { api, upload } from '../../../api.ts'
import { Badge, Button, Card, confirm, Empty, Spinner, Tabs } from '../../../kit/index.ts'
import { spanText, tripStatus, tripTone } from '../parts.tsx'
import { TripBody, type TripPort } from '../TripBody.tsx'
import { TripForm } from '../TripForm.tsx'
import { SelfPage, useJob } from './frame.tsx'
import { MyLogbook } from './MyLogbook.tsx'

/** Own trips, and the mileage log of the company car. */
export default function Trips() {
  const jobs = useJob()
  const { job } = jobs
  const [params, setParams] = useSearchParams()
  const shown = Number(params.get('reise')) || null
  const show = (id: number | null) => setParams(id ? { reise: String(id) } : {}, { replace: true })
  const [tab, setTab] = useState<'trips' | 'log'>('trips')
  const [adding, setAdding] = useState(false)
  const { data } = api.hr.myTrips.use({ job })
  const save = api.hr.mySaveTrip.useMutation({ onError: () => true })
  if (!data) return <Spinner />
  if (shown) return <One key={shown} id={shown} onBack={() => show(null)} />
  let made: number | null = null
  return (
    <SelfPage jobs={jobs} title="Reisekosten" actions={tab === 'trips' && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Neue Reise</Button>}>
      {data.vehicles.length > 0 && <Tabs value={tab} onChange={setTab} items={[{ value: 'trips', label: 'Reisen' }, { value: 'log', label: 'Fahrtenbuch' }]} />}
      {tab === 'log' ? <MyLogbook vehicles={data.vehicles} job={job} /> : (
        <Card flush>
          {data.trips.length === 0 && <Empty icon={Plane} title="Noch keine Reisen">Tragen Sie ein, wann Sie unterwegs waren, und fotografieren Sie die Belege. Pauschalen und Kilometer rechnet das Programm aus.</Empty>}
          <ul>
            {data.trips.map((t) => (
              <li key={t.id} className="border-t border-line first:border-0">
                <button type="button" className="w-full flex items-center gap-3 px-4 py-2.5 min-h-13 text-left hover:bg-hover" onClick={() => show(t.id)}>
                  <span className="min-w-0 flex-1"><span className="block truncate">{t.purpose}</span><span className="block text-sm text-muted">{spanText(t.start.slice(0, 10), t.end.slice(0, 10))}</span></span>
                  <span className="text-right"><span className="block tabular-nums">{formatEuro(t.total)}</span><Badge tone={tripTone[t.status]}>{tripStatus[t.status]}</Badge></span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {adding && <TripForm onSave={async (v) => (made = (await save.mutateAsync({ job, ...v })).id)} onClose={() => (setAdding(false), made && show(made))} />}
    </SelfPage>
  )
}

function One({ id, onBack }: { id: number; onBack: () => void }) {
  const jobs = useJob()
  const { job } = jobs
  const { data } = api.hr.myTrip.use({ job, id }, { keepPrevious: false })
  const countries = api.hr.myCountries.use(data ? { year: Number(data.trip.start.slice(0, 4)) } : false)
  const quiet = { onError: () => true }
  const save = api.hr.mySaveTrip.useMutation(quiet)
  const saveExpense = api.hr.mySaveExpense.useMutation(quiet)
  const removeExpense = api.hr.myRemoveExpense.useMutation()
  const submit = api.hr.mySubmitTrip.useMutation({ success: (_, i) => (i.submit ? 'Eingereicht' : 'Zurückgeholt, Sie können sie wieder ändern') })
  const remove = api.hr.myRemoveTrip.useMutation({ success: 'Gelöscht', onSuccess: onBack })
  const port: TripPort = {
    save: (v, tripId) => save.mutateAsync({ job, id: tripId, ...v }), saveExpense: (tripId, e, expenseId) => saveExpense.mutateAsync({ job, tripId, id: expenseId, ...e }), removeExpense: (tripId, expenseId) => removeExpense.mutateAsync({ job, tripId, id: expenseId }),
    upload: async (file) => (await upload<{ id: number }>(`/hr/me/upload/${jobs.id}`, [file])).id, receiptUrl: (tripId, expenseId) => `/api/hr/me/receipt/${jobs.id}/${tripId}/${expenseId}`, countries: countries.data ?? [],
  }
  if (!data) return <Spinner />
  const { status } = data.trip
  const draft = status === 'draft' || status === 'rejected'
  return (
    <SelfPage jobs={jobs} title={<span className="flex items-center gap-1"><Button look="quiet" icon={ChevronLeft} aria-label="Alle Reisen" className="-ml-2" onClick={onBack} />{data.trip.purpose}</span>} actions={<>
      {draft && <Button icon={Trash2} aria-label="Reise löschen" look="danger" onClick={async () => (await confirm({ title: 'Reise löschen?', action: 'Löschen', danger: true })) && remove.mutate({ job, id })} />}
      <Button icon={FileText} href={`/api/hr/me/trip/${jobs.id}/${id}`}>PDF</Button>
      {status === 'submitted' && <Button icon={Undo2} busy={submit.isPending} onClick={() => submit.mutate({ job, id, submit: false })}>Zurückholen</Button>}
      {draft && <Button look="primary" icon={Send} busy={submit.isPending} onClick={() => submit.mutate({ job, id, submit: true })}>Einreichen</Button>}
    </>}>
      <Card><TripBody {...data} port={port} /></Card>
    </SelfPage>
  )
}
