import { useState } from 'react'
import { Landmark, MoreHorizontal, Plus } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { KINDS } from '~/core/tax/property/types.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Menu, Output, Spinner, Table } from '../../kit/index.ts'
import { MunicipalDialog } from './Municipal.tsx'
import { PropertyDialog } from './PropertyDialog.tsx'
import { percent, useRights, useTaxYear, YearSelect } from './shared.tsx'

type Row = Out<'propertyTax', 'list'>['rows'][number]

/** The most urgent thing about a property. */
function Next({ row }: { row: Row }) {
  if (row.declaration) return <Badge tone={row.declaration.due < today() ? 'bad' : 'warn'}>{row.declaration.reason} bis {formatDate(row.declaration.due)}</Badge>
  if (row.differs) return <Badge tone="bad">Bescheid weicht ab</Badge>
  if (row.next) return <span className={row.next.due < today() ? 'text-bad' : 'text-muted'}>{formatEuro(row.next.amount)} {row.next.due < today() ? 'offen seit' : 'am'} {formatDate(row.next.due)}</span>
  return row.soldOn ? <span className="text-faint">Verkauft am {formatDate(row.soldOn)}</span> : null
}

export default function List() {
  const client = useClient()
  const [, go] = useLocation()
  const [year, setYear, query] = useTaxYear()
  const { mayWrite } = useRights()
  const [adding, setAdding] = useState(false)
  const [lists, setLists] = useState(false)
  const take = api.propertyTax.takeRates.useMutation({ success: 'Hebesätze übernommen' })
  const { data } = api.propertyTax.list.use({ clientId: client.id, year })
  if (!data) return <Spinner />
  const { rows } = data
  const newRates = rows.filter((r) => r.offered !== null)
  const more = <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={[{ label: 'Hebesätze der Gemeinden', onSelect: () => setLists(true) }]} />
  const add = mayWrite && <Button look="primary" size="sm" icon={Plus} aria-label="Grundstück anlegen" onClick={() => setAdding(true)}><span className={rows.length ? 'max-sm:hidden' : undefined}>Grundstück</span></Button>
  return (
    <>
      {newRates.length > 0 && <div className="mb-4"><Callout tone="plain" actions={mayWrite && <Button size="sm" busy={take.isPending} onClick={() => take.mutate({ clientId: client.id, year })}>Übernehmen</Button>}>Neue Hebesätze für {year}: {newRates.map((r) => `${r.name} ${percent(r.offered)} statt ${percent(r.rate)}`).join(', ')}.</Callout></div>}
      <Card flush title="Grundstücke" actions={rows.length > 0 ? <>
        <YearSelect value={year} onChange={setYear} />
        <Output size="sm" files={[{ label: 'CSV', href: fileUrl(`propertyTax/${client.id}/register.csv?year=${year}`) }]} />
        {add}
        {more}
      </> : more}>
        {rows.length === 0 ? (
          <Empty icon={Landmark} title="Noch kein Grundstück" action={add}>Tragen Sie Lage, Flächen und Gebäude ein. Das Programm berechnet Wert, Messbetrag und Grundsteuer nach dem Recht des Landes und überwacht die Fristen.</Empty>
        ) : (
          <Table rows={rows} rowKey={(r) => r.id} onRow={(r) => go(`/weitere-steuern/grundsteuer/${r.id}${query.replace('&', '?')}`)} columns={[
            { key: 'name', label: 'Grundstück', render: (r) => <div className="min-w-0 py-1"><div className="font-medium">{r.name}</div><div className="text-sm text-muted">{r.address}</div><div className="md:hidden text-sm"><Next row={r} /></div></div> },
            { key: 'kind', label: 'Art', wide: true, value: (r) => (r.kind ? KINDS[r.kind] : null) },
            { key: 'value', label: 'Wert', type: 'money', wide: true },
            { key: 'base', label: 'Messbetrag', type: 'money', wide: true },
            { key: 'rate', label: 'Hebesatz', type: 'number', wide: true, render: (r) => percent(r.rate) },
            { key: 'tax', label: `Steuer ${year}`, type: 'money', total: true },
            { key: 'next', label: 'Als Nächstes', wide: true, sortable: false, render: (r) => <Next row={r} /> },
          ]} />
        )}
      </Card>
      {lists && <MunicipalDialog mayWrite={mayWrite} onClose={() => setLists(false)} />}
      {adding && <PropertyDialog onClose={() => setAdding(false)} onSaved={(id) => go(`/weitere-steuern/grundsteuer/${id}`)} />}
    </>
  )
}
