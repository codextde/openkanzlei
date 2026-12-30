import { useState } from 'react'
import { FolderClosed } from 'lucide-react'
import { useLocation, useSearchParams } from 'wouter'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Card, Checkbox, Empty, Page, SearchInput, Table, Tabs, Toolbar } from '../../kit/index.ts'

import { Retention } from './Retention.tsx'
import { Trainings } from './Trainings.tsx'

type Row = Out<'hr', 'staff'>[number]
export const accessText = (a: Row['access']) => (!a ? 'kein Zugang' : a.waiting ? 'noch nicht bestätigt' : !a.active ? 'gesperrt' : a.ready ? 'hat Zugang' : 'eingeladen')

const tabs = [{ value: 'akten', label: 'Akten' }, { value: 'schulungen', label: 'Schulungen' }, { value: 'fristen', label: 'Löschfristen' }] as const
type Tab = (typeof tabs)[number]['value']
/** Personnel files, training records and what has to be deleted. */
export default function Files() {
  const [params, setParams] = useSearchParams()
  const tab = tabs.find((t) => t.value === params.get('tab'))?.value ?? 'akten'
  return (
    <Page title="Personalakten">
      <Tabs<Tab> value={tab} onChange={(t) => setParams(t === 'akten' ? {} : { tab: t }, { replace: true })} items={[...tabs]} />
      {tab === 'akten' ? <Staff /> : tab === 'schulungen' ? <Trainings /> : <Retention />}
    </Page>
  )
}

function Staff() {
  const client = useClient()
  const [, go] = useLocation()
  const [former, setFormer] = useState(false)
  const [search, setSearch] = useState('')
  const { data } = api.hr.staff.use({ clientId: client.id, former })
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = data?.filter((e) => words.every((w) => `${e.number} ${e.name} ${e.jobTitle ?? ''} ${e.department ?? ''}`.toLowerCase().includes(w)))
  return (
    <>
      <Toolbar><SearchInput value={search} onChange={setSearch} placeholder="Name, Nummer, Abteilung" className="w-72" /><Checkbox checked={former} onChange={setFormer} label="Ausgeschiedene zeigen" /></Toolbar>
      <Card flush>
        <Table<Row> rows={rows} rowKey={(e) => e.id} onRow={(e) => go(`/personalakte/${e.id}`)} empty={<Empty icon={FolderClosed} title={search ? 'Nichts gefunden' : 'Noch keine Mitarbeiter'}>{!search && 'Mitarbeiter kommen aus der Lohnabrechnung oder über „Bewerber und Eintritte“.'}</Empty>}
          columns={[
            { key: 'number', label: 'Nr.', width: 60 }, { key: 'name', label: 'Mitarbeiter' }, { key: 'jobTitle', label: 'Tätigkeit', wide: true }, { key: 'department', label: 'Abteilung', wide: true }, { key: 'kind', label: 'Beschäftigung', wide: true }, { key: 'start', label: 'Eintritt', type: 'date', wide: true },
            { key: 'files', label: 'Dokumente', type: 'number' }, { key: 'access', label: 'Eigener Zugang', value: (e) => accessText(e.access), render: (e) => (e.access ? <Badge tone={accessText(e.access) === 'hat Zugang' ? 'good' : 'plain'}>{accessText(e.access)}</Badge> : '') },
          ]} />
      </Card>
    </>
  )
}
