import { type ReactNode, useState } from 'react'
import { ScrollText } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { Button, Card, DateInput, Empty, Facts, Output, Page, SearchInput, Select, Sheet, Table, Tabs, Toolbar } from '../../kit/index.ts'
import { when } from '../portal/parts.tsx'
import { actionName, changesOf, entityName } from './auditText.ts'
import { Views } from './Views.tsx'

type Row = Out<'system', 'audit'>[number]
interface Filter {
  userId?: number
  entity?: string
  action?: string
  clientId?: number
  from?: string
  to?: string
  text?: string
}

export default function AuditPage() {
  const [tab, setTab] = useState<'changes' | 'views'>('changes')
  const tabs = <Tabs value={tab} onChange={setTab} items={[{ value: 'changes', label: 'Änderungen' }, { value: 'views', label: 'Einsicht' }]} />
  return tab === 'changes' ? <AuditChanges tabs={tabs} /> : <Page title="Protokoll" hint="Wer welches Dokument, welche Lohnabrechnung und welche Auswertung geöffnet hat">{tabs}<Views /></Page>
}

function AuditChanges({ tabs }: { tabs: ReactNode }) {
  const [filter, setFilter] = useState<Filter>({})
  const [text, setText] = useState('')
  const [limit, setLimit] = useState(100)
  const [open, setOpen] = useState<Row | null>(null)
  const options = api.system.auditFilters.use()
  const clients = api.clients.list.use({ archived: false })
  const query = { ...filter, text: text.trim() || undefined }
  const rows = api.system.audit.use({ ...query, limit })
  const everything = async () => {
    const list: Row[] = []
    for (;;) {
      const page = await api.system.audit.call({ ...query, before: list.at(-1)?.id, limit: 500 })
      list.push(...page)
      if (page.length < 500 || list.length > 20_000) return list
    }
  }
  const set = (change: Filter) => (setLimit(100), setFilter({ ...filter, ...change }))
  const params = new URLSearchParams(Object.entries(query).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])))
  return (
    <Page title="Protokoll" hint={options.data && `${options.data.total.toLocaleString('de-DE')} Einträge. Sie lassen sich nicht ändern oder löschen.`} actions={<Output files={[{ label: 'CSV', href: `/api/system/audit.csv?${params}` }]} />}>
      {tabs}
      <Toolbar>
        <SearchInput value={text} onChange={(v) => (setLimit(100), setText(v))} placeholder="Suchen" className="w-44!" />
        <Select aria-label="Person" className="w-36!" value={filter.userId ?? 0} onChange={(v) => set({ userId: v || undefined })} options={[{ value: 0, label: 'Alle Personen' }, ...(options.data?.people ?? []).map((p) => ({ value: p.id, label: p.name }))]} />
        <Select aria-label="Mandant" className="w-40!" value={filter.clientId ?? 0} onChange={(v) => set({ clientId: v || undefined })} options={[{ value: 0, label: 'Alle Mandanten' }, ...(clients.data ?? []).map((c) => ({ value: c.id, label: `${c.number} ${c.name}` }))]} />
        <Select aria-label="Gegenstand" className="w-40!" value={filter.entity ?? ''} onChange={(v) => set({ entity: v || undefined })} options={[{ value: '', label: 'Alle Gegenstände' }, ...(options.data?.entities ?? []).map((e) => ({ value: e, label: entityName(e) }))]} />
        <Select aria-label="Aktion" className="w-36!" value={filter.action ?? ''} onChange={(v) => set({ action: v || undefined })} options={[{ value: '', label: 'Alle Aktionen' }, ...(options.data?.actions ?? []).map((a) => ({ value: a, label: actionName(a) }))]} />
        <DateInput aria-label="Von" className="w-27!" placeholder="von" value={filter.from} onChange={(v) => set({ from: v ?? undefined })} />
        <DateInput aria-label="Bis" className="w-27!" placeholder="bis" value={filter.to} onChange={(v) => set({ to: v ?? undefined })} />
      </Toolbar>
      <Card flush>
        <Table rows={rows.data} all={everything} rowKey={(r) => r.id} onRow={setOpen} empty={<Empty icon={ScrollText} title="Kein Eintrag passt zu diesen Filtern" />} columns={[
          { key: 'at', label: 'Zeit', width: 180, sortable: false, render: (r) => when(r.at, true) },
          { key: 'user', label: 'Person', width: 170, sortable: false, render: (r) => r.user ?? <span className="text-muted">System</span> },
          { key: 'action', label: 'Was', sortable: false, render: (r) => `${entityName(r.entity)} ${actionName(r.action)}` },
          { key: 'client', label: 'Mandant', wide: true, sortable: false },
          { key: 'entityId', label: 'Nummer', width: 90, wide: true, sortable: false },
        ]} />
      </Card>
      {rows.data && rows.data.length >= limit && limit < 500 && <div className="flex justify-center"><Button onClick={() => setLimit(500)}>Mehr anzeigen</Button></div>}
      {rows.data && rows.data.length >= 500 && <p className="text-center text-muted">Angezeigt sind die neuesten 500. Mit den Filtern oder als CSV kommen Sie an ältere.</p>}
      <Sheet open={open !== null} title={open && `${entityName(open.entity)} ${actionName(open.action)}`} onClose={() => setOpen(null)}>
        {open && (
          <div className="grid gap-5">
            <Facts items={[['Zeit', when(open.at, true)], ['Person', open.user ?? 'System'], ['Mandant', open.client], ['Nummer', open.entityId], ['Eintrag', String(open.id)]]} />
            <Changes data={open.data} />
          </div>
        )}
      </Sheet>
    </Page>
  )
}

/** What an entry changed, field by field. */
export function Changes({ data }: { data: string | null }) {
  const rows = changesOf(data)
  if (rows.length === 0) return null
  const both = rows.some((r) => r.before !== undefined)
  return (
    <div className="border border-line rounded-lg overflow-x-auto">
      <table className="grid-table">
        <thead><tr><th>Feld</th>{both && <th>Vorher</th>}<th>{both ? 'Nachher' : 'Wert'}</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.field}><td className="text-muted align-top py-2!">{r.field}</td>{both && <td className="break-words py-2!">{r.before}</td>}<td className="break-words py-2!">{r.after}</td></tr>)}</tbody>
      </table>
    </div>
  )
}
