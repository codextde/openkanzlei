import { useMemo, useState } from 'react'
import { Inbox, Plus, SearchCheck } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { matterAreas } from '~/core/legal/labels.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Card, Dialog, Empty, Field, Form, Page, SearchInput, Segmented, Select, Spacer, Stat, Stats, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { Due } from '../practice/parts.tsx'
import { Conflicts } from './Conflicts.tsx'
import { NewMatter } from './NewMatter.tsx'
import { ReceiveMessages } from './ReceiveMessages.tsx'

type Row = Out<'legal', 'matters'>[number]
export const time = (at: string) => `${formatDate(at.slice(0, 10))}, ${at.slice(11, 16)} Uhr`

export default function Matters() {
  const mayWrite = useCan('kanzlei:write')
  const [, navigate] = useLocation()
  const [state, setState] = useState<'open' | 'closed'>('open')
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [checking, setChecking] = useState(false)
  const [receiving, setReceiving] = useState(false)
  const { data, error } = api.legal.matters.use({ state })
  const overview = api.legal.overview.use()
  const rows = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean)
    return data?.filter((r) => words.every((w) => `${r.number} ${r.title} ${r.clientName} ${r.opponent ?? ''} ${r.court ?? ''} ${r.courtRef ?? ''}`.toLowerCase().includes(w)))
  }, [data, search])
  if (error) return <Page title="Akten"><Card><Empty title={error.message} /></Card></Page>
  const next = (key: 'nextDeadline' | 'nextHearing') => data?.map((r) => r[key]).filter((x): x is string => Boolean(x)).sort()[0]
  return (
    <Page title="Akten" actions={<><Button icon={SearchCheck} onClick={() => setChecking(true)}>Kollision prüfen</Button>{mayWrite && <Button icon={Inbox} onClick={() => setReceiving(true)}>beA-Eingang</Button>}{mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Akte anlegen</Button>}</>}>
      {state === 'open' && overview.data && (
        <Stats>
          <Stat label="Offene Akten" value={overview.data.open} />
          <Stat label="Nächste Frist" value={next('nextDeadline') ? formatDate(next('nextDeadline')) : 'keine'} href="/gerichtstermine" />
          <Stat label="Nächster Termin" value={next('nextHearing') ? formatDate(next('nextHearing')!.slice(0, 10)) : 'keiner'} href="/gerichtstermine" />
          <Stat label="Fremdgeld" value={formatEuro(overview.data.money)} tone={overview.data.moneyLate ? 'bad' : 'plain'} delta={overview.data.moneyLate ? `${overview.data.moneyLate === 1 ? 'eine Akte' : `${overview.data.moneyLate} Akten`} überfällig` : undefined} href="/fremdgeld" />
        </Stats>
      )}
      <Toolbar>
        <Segmented label="Stand" value={state} onChange={setState} items={[{ value: 'open', label: 'Offen' }, { value: 'closed', label: 'Abgelegt' }]} />
        <Spacer />
        <SearchInput value={search} onChange={setSearch} placeholder="Akte, Name, Aktenzeichen" />
      </Toolbar>
      <Card flush>
        <Table<Row>
          rows={rows} rowKey={(r) => r.id} height="calc(100dvh - 300px)" onRow={(r) => navigate(`/akten/${r.id}`)}
          empty={<Empty title={search ? 'Nichts gefunden' : state === 'open' ? 'Noch keine Akte' : 'Keine abgelegten Akten'}>{!search && state === 'open' && 'Eine Akte hält Beteiligte, Fristen, Schriftsätze, Gebühren und Fremdgeld einer Sache zusammen.'}</Empty>}
          columns={[
            { key: 'number', label: 'Akte', width: 90 },
            { key: 'title', label: 'Sache', render: (r) => <span className="block min-w-0 py-1"><span className="font-medium">{r.title}</span><span className="block text-sm text-muted md:truncate">{r.clientName}{r.opponent && ` gegen ${r.opponent}`}</span></span> },
            { key: 'area', label: 'Gebiet', wide: true, value: (r) => matterAreas[r.area] },
            { key: 'court', label: 'Gericht', wide: true, value: (r) => r.court, render: (r) => r.court && <span className="block py-1"><span className="block">{r.court}</span><span className="text-sm text-muted">{r.courtRef}</span></span> },
            ...(state === 'open' ? [{ key: 'nextDeadline', label: 'Nächste Frist', render: (r: Row) => r.nextDeadline && <Due date={r.nextDeadline} /> }, { key: 'nextHearing', label: 'Termin', wide: true, render: (r: Row) => r.nextHearing && formatDate(r.nextHearing.slice(0, 10)) }] : [{ key: 'closed', label: 'Abgelegt', type: 'date' as const }, { key: 'keepUntil', label: 'Aufbewahren bis', type: 'date' as const, wide: true }]),
            { key: 'value', label: 'Gegenstandswert', type: 'money', wide: true },
            { key: 'status', label: '', wide: true, sortable: false, render: (r) => r.status === 'waiting' && <Badge>Ruht</Badge> },
          ]}
        />
      </Card>
      {adding && <NewMatter onClose={() => setAdding(false)} onDone={(id) => navigate(`/akten/${id}`)} />}
      {receiving && <ReceiveMessages onClose={() => setReceiving(false)} />}
      {checking && <CheckDialog onClose={() => setChecking(false)} />}
    </Page>
  )
}

function CheckDialog({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const [side, setSide] = useState<'client' | 'opponent'>('client')
  const [asked, setAsked] = useState<{ name: string; side: 'client' | 'opponent' } | null>(null)
  return (
    <Dialog open size="lg" onClose={onClose} title="Kollision prüfen" hint="Sucht in allen Mandanten, ihren Kontakten und den Beteiligten aller Akten, auch ähnliche Schreibweisen.">
      <Form onSubmit={() => name.trim() && setAsked({ name: name.trim(), side })} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_190px_auto] items-end mb-4">
        <Field label="Name"><TextInput autoFocus value={name} onChange={setName} /></Field>
        <Field label="Soll sein"><Select value={side} onChange={setSide} options={{ client: 'neuer Mandant', opponent: 'Gegner' }} /></Field>
        <Button look="primary" type="submit" disabled={name.trim().length < 2}>Prüfen</Button>
      </Form>
      {asked && <Conflicts names={[asked]} />}
    </Dialog>
  )
}
