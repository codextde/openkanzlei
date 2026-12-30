import { FileText, MailOpen } from 'lucide-react'
import { useState } from 'react'
import { api, type Out } from '../../api.ts'
import { Card, Empty, SearchInput, Table, Toolbar } from '../../kit/index.ts'
import { noticeKinds } from './LevyRuns.tsx'
import { Reference, type TownScope } from './shared.tsx'

type Notice = Out<'public', 'notices'>[number]
export function Notices({ clientId, year }: TownScope) {
  const [search, setSearch] = useState('')
  const { data } = api.public.notices.use({ clientId, year, search })
  return (
    <>
      <Toolbar><SearchInput value={search} onChange={setSearch} placeholder="Name, Kassenzeichen, Nummer" /></Toolbar>
      <Card flush>
        <Table<Notice>
          rows={data} rowKey={(n) => n.id} onRow={(n) => window.open(`/api/public/${clientId}/notice/${n.id}`, '_blank')} height={640}
          columns={[{ key: 'nr', label: 'Bescheid', width: 120, render: (n) => <span className="inline-flex items-center gap-1.5 text-accent whitespace-nowrap"><FileText size={14} aria-hidden />{n.nr}</span> }, { key: 'name', label: 'Person' }, { key: 'kind', label: 'Art', value: (n) => noticeKinds[n.kind], wide: true }, { key: 'reference', label: 'Kassenzeichen', wide: true, render: (n) => <Reference nr={n.reference} /> }, { key: 'date', label: 'Datum', type: 'date' }, { key: 'effective', label: 'Bekannt gegeben', type: 'date', wide: true }, { key: 'total', label: 'Betrag', type: 'money' }]}
          empty={<Empty icon={MailOpen} title={search ? 'Nichts gefunden' : `Noch keine Bescheide für ${year}`}>Bescheide entstehen, wenn ein Lauf freigegeben wird.</Empty>}
        />
      </Card>
    </>
  )
}
