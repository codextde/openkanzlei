import { useState } from 'react'
import { Link, useLocation } from 'wouter'
import { formatDate, formatMonth, monthNames, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Card, type Column, Empty, Page, SearchInput, Segmented, Table } from '../../kit/index.ts'
import { Cards } from '../../shell/Shell.tsx'

type Status = Out<'reports', 'statuses'>[number]
type Filter = 'all' | 'behind' | 'vat' | 'documents' | 'warnings'

/** Cockpit of the firm: the boxes of all parts, then every client with the state of the work. */
export default function FirmHome() {
  const maySee = useCan('rewe:read')
  const day = today()
  return (
    <Page title={`Heute, ${Number(day.slice(8))}. ${monthNames[Number(day.slice(5, 7)) - 1]}`} hint={new Date(`${day}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'long' })}>
      <Cards scope="firm" />
      {maySee ? <Clients /> : <PlainClients />}
    </Page>
  )
}

const checks: Record<Exclude<Filter, 'all'>, (s: Status) => boolean> = {
  behind: (s) => s.behind,
  vat: (s) => s.vat.state !== 'none' && s.vat.state !== 'sent',
  documents: (s) => s.documents > 0,
  warnings: (s) => s.warnings > 0,
}

function Clients() {
  const { data } = api.reports.statuses.use()
  const [, navigate] = useLocation()
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const text = search.trim().toLowerCase()
  const rows = data?.filter((s) => (filter === 'all' || checks[filter](s)) && (!text || s.name.toLowerCase().includes(text) || String(s.number).startsWith(text)))
  const count = (key: Exclude<Filter, 'all'>) => (data ? ` ${data.filter(checks[key]).length}` : '')
  const columns: Column<Status>[] = [
    { key: 'number', label: 'Nummer', width: 90, className: 'text-muted', wide: true },
    { key: 'name', label: 'Mandant', render: (s) => <span className="flex items-center gap-2"><span className="font-medium">{s.name}</span>{s.warnings > 0 && <Link href={`/m/${s.id}/kennzahlen?ansicht=fruehwarnung`} onClick={(e) => e.stopPropagation()}><Badge tone="warn">{s.warnings === 1 ? 'Ein Hinweis' : `${s.warnings} Hinweise`}</Badge></Link>}</span> },
    { key: 'booked', label: 'Gebucht bis', value: (s) => s.booked ?? '', render: (s) => <span className="flex items-center gap-2 whitespace-nowrap">{s.booked ? formatMonth(s.booked) : <span className="text-faint">–</span>}{s.behind && <Badge tone="warn">fehlt</Badge>}</span> },
    { key: 'locked', label: 'Festgeschrieben bis', wide: true, value: (s) => s.locked ?? '', render: (s) => (s.locked ? formatMonth(s.locked) : <span className="text-faint">–</span>) },
    { key: 'documents', label: 'Offene Belege', type: 'number', wide: true, render: (s) => s.documents || <span className="text-faint">–</span> },
    { key: 'vat', label: 'Voranmeldung', wide: true, value: (s) => `${s.vat.state === 'none' ? 9 : s.vat.state === 'sent' ? 5 : s.vat.overdue ? 0 : 1}${s.vat.due ?? ''}`, render: (s) => <Vat vat={s.vat} /> },
  ]
  return (
    <Card title="Mandanten" flush className="overflow-hidden" actions={
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="max-md:hidden"><Segmented label="Filter" value={filter} onChange={setFilter} items={[{ value: 'all', label: 'Alle' }, { value: 'behind', label: `Buchführung fehlt${count('behind')}` }, { value: 'vat', label: `Voranmeldung offen${count('vat')}` }, { value: 'documents', label: `Belege offen${count('documents')}` }, { value: 'warnings', label: `Frühwarnung${count('warnings')}` }]} /></div>
        <SearchInput value={search} onChange={setSearch} placeholder="Mandant oder Nummer" className="w-52!" />
      </div>
    }>
      <Table rows={rows} columns={columns} rowKey={(s) => s.id} onRow={(s) => navigate(`/m/${s.id}`)} height="max(320px, 60dvh)" empty={<Empty title={data?.length ? 'Kein Mandant passt zur Auswahl' : 'Noch keine Mandanten'}>{data?.length ? null : 'Legen Sie den ersten Mandanten an. Danach sehen Sie hier, wie weit seine Buchführung ist.'}</Empty>} />
    </Card>
  )
}

const states = { missing: 'offen', prepared: 'vorbereitet', failed: 'abgelehnt', sent: 'gesendet' } as const
function Vat({ vat }: { vat: Status['vat'] }) {
  if (vat.state === 'none') return <span className="text-faint">–</span>
  return (
    <span className="flex items-center gap-2">
      <span className="whitespace-nowrap">{vat.label}</span>
      <Badge tone={vat.state === 'sent' ? 'good' : vat.overdue || vat.state === 'failed' ? 'bad' : vat.state === 'prepared' ? 'accent' : 'plain'}>{states[vat.state]}{vat.state !== 'sent' && vat.due ? `, fällig ${formatDate(vat.due).slice(0, 6)}` : ''}</Badge>
    </span>
  )
}

/** For people without a right to the books: only the names. */
function PlainClients() {
  const { data } = api.clients.list.use()
  const [, navigate] = useLocation()
  return (
    <Card title="Mandanten" flush className="overflow-hidden">
      <Table rows={data} rowKey={(c) => c.id} onRow={(c) => navigate(`/m/${c.id}`)} columns={[{ key: 'number', label: 'Nummer', width: 100 }, { key: 'name', label: 'Name' }, { key: 'city', label: 'Ort', wide: true }]} />
    </Card>
  )
}
