import { useMemo, useState } from 'react'
import { useLocation } from 'wouter'
import { diffDays, formatDate, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { Badge, Callout, Card, Empty, Page, SearchInput, Segmented, Spacer, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'

type Row = Out<'legal', 'claims'>[number]
const soon = (r: Row) => r.status === 'open' && r.limitationEnd !== null && diffDays(today(), r.limitationEnd) <= 120

export default function Claims() {
  const [, navigate] = useLocation()
  const [state, setState] = useState<'open' | 'all'>('open')
  const [search, setSearch] = useState('')
  const { data, error } = api.legal.claims.use({ state })
  const rows = useMemo(() => data?.filter((r) => `${r.title} ${r.debtor ?? ''} ${r.clientName} ${r.matterNumber}`.toLowerCase().includes(search.trim().toLowerCase())), [data, search])
  if (error) return <Page title="Forderungen"><Card><Empty title={error.message} /></Card></Page>
  const open = data?.filter((r) => r.status === 'open') ?? []
  const late = open.filter(soon)
  return (
    <Page title="Forderungen" hint="Forderungskonten aus allen Akten mit Zinsen bis heute">
      <Stats>
        <Stat label="Offen heute" value={formatEuro(sum(open.map((r) => r.total)))} delta={open.length === 1 ? 'eine Forderung' : `${open.length} Forderungen`} />
        <Stat label="Raten im Rückstand" value={formatEuro(sum(open.map((r) => r.behind)))} tone={open.some((r) => r.behind) ? 'warn' : 'plain'} />
        <Stat label="Verjähren in 120 Tagen" value={late.length} tone={late.length ? 'bad' : 'plain'} />
      </Stats>
      {late.length > 0 && <Callout tone="warn" title="Verjährung droht">{late.map((r) => `${r.debtor ?? r.title}: ${formatDate(r.limitationEnd)}`).join(', ')}. Mahnbescheid, Klage oder ein Anerkenntnis halten sie auf (§§ 204, 212 BGB).</Callout>}
      <Toolbar><Segmented label="Stand" value={state} onChange={setState} items={[{ value: 'open', label: 'Offen' }, { value: 'all', label: 'Alle' }]} /><Spacer /><SearchInput value={search} onChange={setSearch} placeholder="Schuldner, Gläubiger, Akte" /></Toolbar>
      <Card flush>
        <Table<Row>
          rows={rows} rowKey={(r) => r.id} height="calc(100dvh - 330px)" onRow={(r) => navigate(`/akten/${r.matterId}?bereich=forderungen&forderung=${r.id}`)} empty={<Empty title="Keine Forderungen">Eine Forderung legen Sie in der Akte an.</Empty>}
          columns={[
            { key: 'matterNumber', label: 'Akte', width: 90 }, { key: 'debtor', label: 'Schuldner', render: (r) => <span className="block py-1"><span className="font-medium">{r.debtor ?? 'ohne Schuldner'}</span><span className="block text-sm text-muted">{r.title}, für {r.clientName}</span></span> },
            { key: 'principal', label: 'Hauptforderung', type: 'money', wide: true }, { key: 'paid', label: 'Gezahlt', type: 'money', wide: true }, { key: 'total', label: 'Offen heute', type: 'money', total: true }, { key: 'behind', label: 'Rückstand', type: 'money', wide: true, render: (r) => r.behind ? <span className="text-warn">{formatEuro(r.behind)}</span> : '' },
            { key: 'limitationEnd', label: 'Verjährt', wide: true, render: (r) => r.status !== 'open' ? <Badge tone={r.status === 'paid' ? 'good' : 'plain'}>{r.status === 'paid' ? 'bezahlt' : 'eingestellt'}</Badge> : r.limitationEnd === null ? 'gehemmt' : <span className={soon(r) ? 'text-bad font-medium' : ''}>{formatDate(r.limitationEnd)}</span> },
          ]}
        />
      </Card>
    </Page>
  )
}
