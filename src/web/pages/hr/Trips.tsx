import { useEffect, useState } from 'react'
import { Check, FileText, Plane, Plus, Send, Trash2, X } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { addMonths, formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out, upload } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Dialog, Empty, Field, Money, Page, Select, Sheet, Spinner, Table, Tabs } from '../../kit/index.ts'
import { TripBody, type TripPort } from './TripBody.tsx'
import { TripForm } from './TripForm.tsx'
import { ReasonDialog, spanText, StaffSelect, tripStatus, tripTone } from './parts.tsx'

type Row = Out<'hr', 'trips'>[number]
type View = 'open' | 'all'

export default function Trips() {
  const client = useClient()
  const write = useCan('lohn:write')
  const period = usePeriod()
  const [params, setParams] = useSearchParams()
  const shown = Number(params.get('reise')) || null
  const show = (id: number | null) => setParams(id ? { reise: String(id) } : {}, { replace: true })
  const [view, setView] = useState<View>('open')
  const [adding, setAdding] = useState(false)
  const { data } = api.hr.trips.use({ clientId: client.id })
  const open = (data ?? []).filter((t) => t.status === 'submitted' || t.status === 'draft')
  const rows = view === 'open' ? open : (data ?? []).filter((t) => t.end.slice(0, 10) >= period.from && t.start.slice(0, 10) <= period.to)
  return (
    <Page title="Reisekosten" hint={view === 'all' ? period.label : undefined} actions={write && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Reise eintragen</Button>}>
      <Tabs value={view} onChange={setView} items={[{ value: 'open', label: 'Zu prüfen', count: open.length }, { value: 'all', label: 'Alle' }]} />
      <Card flush>
        <Table<Row> rows={data && rows} rowKey={(t) => t.id} onRow={(t) => show(t.id)} current={shown} sort={{ key: 'start', down: true }}
          empty={<Empty icon={Plane} title={view === 'open' ? 'Nichts zu prüfen' : 'Keine Reisen in diesem Zeitraum'}>Mitarbeiter mit eigenem Zugang reichen Reisen am Handy ein. Abrechnungen auf Papier tragen Sie hier ein.</Empty>}
          columns={[
            { key: 'start', label: 'Reise', value: (t) => t.start, render: (t) => spanText(t.start.slice(0, 10), t.end.slice(0, 10)) }, { key: 'name', label: 'Mitarbeiter' }, { key: 'purpose', label: 'Anlass', wide: true },
            { key: 'payMonth', label: 'Auszahlung', wide: true, value: (t) => (t.status !== 'approved' ? '' : t.payout === 'bank' ? 'Überweisung' : `Lohn ${formatMonth(t.payMonth!)}`) }, { key: 'status', label: 'Stand', render: (t) => <Badge tone={tripTone[t.status]}>{tripStatus[t.status]}</Badge> }, { key: 'total', label: 'Erstattung', type: 'money', total: true },
          ]} />
      </Card>
      {shown && <TripSheet key={shown} id={shown} write={write} onClose={() => show(null)} />}
      {adding && <NewTrip onClose={(id) => (setAdding(false), id && show(id))} />}
    </Page>
  )
}

/** For a trip on paper: first the person, then the dates. */
function NewTrip({ onClose }: { onClose: (id?: number) => void }) {
  const client = useClient()
  const [employeeId, setEmployee] = useState<number | null>(null)
  const [ready, setReady] = useState(false)
  const save = api.hr.saveTrip.useMutation({ onError: () => true })
  let made: number | undefined
  if (ready && employeeId) return <TripForm costs onSave={async (v) => (made = (await save.mutateAsync({ clientId: client.id, employeeId, ...v })).id)} onClose={() => onClose(made)} />
  return (
    <Dialog open size="sm" title="Wer war unterwegs?" onClose={() => onClose()} footer={<><Button onClick={() => onClose()}>Abbrechen</Button><Button look="primary" disabled={!employeeId} onClick={() => setReady(true)}>Weiter</Button></>}>
      <Field label="Mitarbeiter"><StaffSelect autoFocus value={employeeId} onChange={setEmployee} /></Field>
    </Dialog>
  )
}

function TripSheet({ id, write, onClose }: { id: number; write: boolean; onClose: () => void }) {
  const client = useClient()
  const ids = { clientId: client.id }
  const { data, error } = api.hr.trip.use({ ...ids, id }, { keepPrevious: false })
  const countries = api.hr.travelRates.use(data ? { ...ids, year: Number(data.trip.start.slice(0, 4)) } : false)
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null)
  const quiet = { onError: () => true }
  const save = api.hr.saveTrip.useMutation(quiet)
  const saveExpense = api.hr.saveExpense.useMutation(quiet)
  const removeExpense = api.hr.removeExpense.useMutation()
  const submit = api.hr.submitTrip.useMutation({ success: 'Eingereicht' })
  const remove = api.hr.removeTrip.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const reject = api.hr.rejectTrip.useMutation({ success: 'Zurückgegeben', onSuccess: onClose })
  useEffect(() => void (error && onClose()), [error, onClose])
  const port: TripPort = {
    save: (v, tripId) => save.mutateAsync({ ...ids, employeeId: data!.trip.employeeId, id: tripId, ...v }), saveExpense: (tripId, e, expenseId) => saveExpense.mutateAsync({ ...ids, tripId, id: expenseId, ...e }), removeExpense: (tripId, expenseId) => removeExpense.mutateAsync({ ...ids, tripId, id: expenseId }),
    upload: async (file) => (await upload<{ id: number }>(`/hr/receipt/${client.id}`, [file])).id, receiptUrl: (tripId, expenseId) => `/api/hr/receipt/${client.id}/${tripId}/${expenseId}`, countries: countries.data ?? [], costs: true, readOnly: !write || !data?.own,
  }
  const status = data?.trip.status
  const draft = data?.own && (status === 'draft' || status === 'rejected')
  return (
    <Sheet open size="lg" title={data ? `${data.trip.purpose}, ${data.name}` : 'Reise'} onClose={onClose}
      footer={data && <>
        <Button icon={FileText} href={`/api/hr/trip/${client.id}/${id}`}>PDF</Button>
        {write && draft && <><Button look="danger" icon={Trash2} onClick={async () => (await confirm({ title: 'Reise löschen?', action: 'Löschen', danger: true })) && remove.mutate({ ...ids, id })}>Löschen</Button><Button look="primary" icon={Send} busy={submit.isPending} onClick={() => submit.mutate({ ...ids, id })}>Fertig, prüfen</Button></>}
        {write && status === 'submitted' && <><Button look="danger" icon={X} onClick={() => setMode('reject')}>Zurückgeben</Button><Button look="primary" icon={Check} onClick={() => setMode('approve')}>Genehmigen</Button></>}
      </>}>
      {!data ? <Spinner /> : (
        <div className="grid grid-cols-1 gap-5">
          <TripBody {...data} port={port} />
          {status === 'approved' && <p className="text-muted">Genehmigt am {formatDate(data.trip.decidedAt!.slice(0, 10))}, Auszahlung {data.trip.payout === 'bank' ? 'als Überweisung' : `mit dem Lohn ${formatMonth(data.trip.payMonth!)}`}.</p>}
        </div>
      )}
      {mode === 'approve' && data && <Approve data={data} id={id} onClose={(done) => (setMode(null), done && onClose())} />}
      {mode === 'reject' && <ReasonDialog title="Reise zurückgeben" action="Zurückgeben" busy={reject.isPending} onClose={() => setMode(null)} onDone={(reason) => reject.mutate({ ...ids, id, reason })} />}
    </Sheet>
  )
}

function Approve({ data, id, onClose }: { data: Out<'hr', 'trip'>; id: number; onClose: (done: boolean) => void }) {
  const client = useClient()
  const [payout, setPayout] = useState(data.payout)
  const [payMonth, setPayMonth] = useState(data.payMonth)
  const approve = api.hr.approveTrip.useMutation({ success: 'Genehmigt und gebucht', onSuccess: () => onClose(true) })
  const months = [0, 1, 2].map((n) => addMonths(`${data.payMonth}-01`, n).slice(0, 7))
  return (
    <Dialog open title={`${formatEuro(data.result.total)} erstatten`} hint={data.name} onClose={() => onClose(false)} footer={<><Button onClick={() => onClose(false)}>Abbrechen</Button><Button look="primary" icon={Check} busy={approve.isPending} onClick={() => approve.mutate({ clientId: client.id, id, payout, payMonth })}>Genehmigen und buchen</Button></>}>
      <div className="grid grid-cols-1 gap-4">
        <div className="grid sm:grid-cols-2 gap-3.5">
          <Field label="Auszahlung"><Select value={payout} onChange={setPayout} options={{ payroll: 'mit dem Lohn', bank: 'als Überweisung' }} /></Field>
          {payout === 'payroll' && <Field label="Mit der Abrechnung"><Select value={payMonth} onChange={setPayMonth} options={months.map((m) => ({ value: m, label: formatMonth(m) }))} /></Field>}
        </div>
        {payout === 'bank' && !data.hasIban && <Callout tone="bad">Für {data.name} ist keine Bankverbindung hinterlegt.</Callout>}
        {payout === 'bank' && data.result.meals > 0 && <Callout tone="warn">Die Verpflegungspauschalen gehören in Zeile 20 der Lohnsteuerbescheinigung. Bei Auszahlung über den Lohn stehen sie von selbst dort, bei einer Überweisung bitte nachtragen.</Callout>}
        {data.entries.length > 0 && payout === data.payout && (
          <div>
            <div className="text-sm font-medium text-muted mb-1">Buchungen</div>
            {data.entries.map((e, i) => <div key={i} className="flex gap-3 tabular-nums"><span className="w-28 shrink-0">{e.account} an {e.contra}</span><span className="flex-1 truncate text-muted">{e.text}{e.taxKey && `, Steuerschlüssel ${e.taxKey}`}</span><Money cents={e.amount} /></div>)}
          </div>
        )}
        <p className="text-sm text-muted">{payout === 'payroll' ? 'Verpflegung und Kilometer bucht der Lohnlauf. Belege mit Vorsteuer werden jetzt gebucht.' : `Die Überweisung steht danach in der Zahlungsliste vom ${formatDate(today())}.`}</p>
      </div>
    </Dialog>
  )
}
