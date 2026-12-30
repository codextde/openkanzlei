import { useEffect, useState } from 'react'
import { FileCheck, UserCheck, UserRoundCheck } from 'lucide-react'
import { useSearchParams } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card, Dialog, Empty, Facts, Page, Sheet, Spinner, Table, Tabs } from '../../kit/index.ts'
import { ApprovalSettings } from './ApprovalSettings.tsx'
import { amountOf, EuroAmount, StatusBadge, Steps, Thread, titleOf } from './parts.tsx'
import { Substitutes } from '../account/Substitutes.tsx'
import { Viewer } from './Viewer.tsx'
import { VoteBox } from './VoteBox.tsx'

type Row = Out<'documents', 'approvals'>[number]
const lists = { mine: (r: Row) => r.mine, open: (r: Row) => r.status === 'approval', done: (r: Row) => r.status !== 'approval' }

/** Invoices that somebody has to release before they are booked and paid. */
export default function Approvals() {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('belege:write')
  const [params, setParams] = useSearchParams()
  const { data } = api.documents.approvals.use({ clientId: client.id })
  const { data: settings } = api.documents.approvalSettings.use({ clientId: client.id })
  const [chosen, setChosen] = useState<keyof typeof lists | null>(null)
  const [setup, setSetup] = useState(false)
  const [standIn, setStandIn] = useState(false)
  const count = (list: keyof typeof lists) => data?.filter(lists[list]).length ?? 0
  const list = chosen ?? (count('mine') ? 'mine' : 'open')
  const open = Number(params.get('beleg')) || null
  const show = (id: number | null) => setParams(id ? { beleg: String(id) } : {}, { replace: true })
  const next = () => show(data?.find((r) => r.mine && r.id !== open)?.id ?? null)
  const canSetUp = staff && mayWrite
  return (
    <Page title="Rechnungsfreigabe" hint={settings?.active ? settings.steps.map((s) => `${s.name} ab ${(s.from / 100).toLocaleString('de-DE')} €${s.needed === 2 ? ', vier Augen' : ''}`).join(' · ') : undefined} actions={<>{settings?.active && <Button icon={UserRoundCheck} onClick={() => setStandIn(true)}>Vertretung</Button>}{canSetUp && <Button icon={UserCheck} onClick={() => setSetup(true)}>Einrichten</Button>}</>}>
      <Tabs value={list} onChange={setChosen} items={[{ value: 'mine', label: 'Wartet auf Sie', count: count('mine') }, { value: 'open', label: 'Offen', count: count('open') }, { value: 'done', label: 'Entschieden', count: count('done') }]} />
      <Card flush>
        <Table rows={data?.filter(lists[list])} rowKey={(r) => r.id} onRow={(r) => show(r.id)} current={open}
          empty={
            <Empty icon={FileCheck} title={list === 'mine' ? 'Nichts wartet auf Sie' : list === 'open' ? 'Keine Rechnung in der Freigabe' : 'Noch nichts entschieden'} action={canSetUp && settings && !settings.active && <Button look="primary" onClick={() => setSetup(true)}>Freigabe einrichten</Button>}>
              {settings?.active ? 'Rechnungen, die eine Freigabe brauchen, erscheinen hier mit Bild und Verlauf.' : staff ? 'Legen Sie fest, wer Eingangsrechnungen ab welchem Betrag freigibt, allein oder zu zweit.' : 'Wenn Rechnungen vor dem Bezahlen freigegeben werden sollen, richtet Ihre Kanzlei das ein.'}
            </Empty>
          }
          columns={[
            { key: 'partnerName', label: 'Lieferant', value: (r) => r.partnerName ?? r.name, render: (r) => <span className="truncate">{r.partnerName ?? r.name}</span> },
            { key: 'number', label: 'Nummer', wide: true, width: 140, className: 'whitespace-nowrap' }, { key: 'date', label: 'Datum', type: 'date', width: 110, wide: true },
            { key: 'dueDate', label: 'Fällig', type: 'date', width: 120, render: (r) => <span className={list !== 'done' && r.dueDate && r.dueDate < today() ? 'text-bad' : ''}>{formatDate(r.dueDate)}</span> },
            { key: 'stepName', label: 'Stufe', wide: true, width: 170 },
            { key: 'status', label: 'Stand', width: 126, wide: true, render: (r) => (r.mine ? <Badge tone="accent">wartet auf Sie</Badge> : <StatusBadge status={r.status} />) },
            { key: 'amount', label: 'Betrag', width: 130, align: 'right', value: (r) => r.amount, render: (r) => <EuroAmount doc={r} /> },
          ]} />
      </Card>
      {open && <ApprovalSheet id={open} onClose={() => show(null)} onDone={next} />}
      {setup && <ApprovalSettings onClose={() => setSetup(false)} />}
      {standIn && <Dialog open onClose={() => setStandIn(false)} title="Vertretung" hint="Wer für wen entscheidet, solange jemand nicht da ist."><Substitutes /></Dialog>}
    </Page>
  )
}

function ApprovalSheet({ id, onClose, onDone }: { id: number; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayWrite = useCan('belege:write')
  const { data: doc, error } = api.documents.get.use({ clientId: client.id, id }, { keepPrevious: false })
  useEffect(() => {
    if (error) onClose()
  }, [error, onClose])
  return (
    <Sheet open onClose={onClose} size="xl" title={doc ? titleOf(doc) : 'Rechnung'} hint={doc && [amountOf(doc), doc.number, doc.dueDate && `fällig am ${formatDate(doc.dueDate)}`].filter(Boolean).join(', ')} footer={staff && doc && <Button href={`/belege/${id}`}>Beleg bearbeiten</Button>}>
      {!doc ? <Spinner /> : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_330px] lg:h-full">
          <Viewer url={documentUrl(client.id, doc.id)} mime={doc.mime} name={doc.name} className="h-[52vh] lg:h-full" />
          <div className="flex flex-col gap-5 lg:overflow-y-auto">
            <Facts items={[['Betrag', amountOf(doc)], ['Belegdatum', formatDate(doc.date)], ['Fällig', formatDate(doc.dueDate)], ['Skonto', doc.reading?.skonto && `${doc.reading.skonto.percent.toLocaleString('de-DE')} % in ${doc.reading.skonto.days} Tagen`]]} />
            {doc.status === 'approval' && <VoteBox key={doc.id} doc={doc} onDone={onDone} />}
            <Steps steps={doc.steps} />
            {mayWrite && <Thread doc={doc} />}
          </div>
        </div>
      )}
    </Sheet>
  )
}
