import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { Callout, Card, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { Whole } from '../costing/shared.tsx'
import { RowSheet } from './Report.tsx'
import { Export, type TownScope } from './shared.tsx'

type Position = Out<'public', 'balanceSheet'>['assets'][number]
export function BalanceSheet({ clientId, year, to }: TownScope) {
  const { data } = api.public.balanceSheet.use({ clientId, year, to })
  const [row, setRow] = useState<{ nr: string; label: string } | null>(null)
  if (!data) return <Spinner />
  const side = (title: string, letter: 'a' | 'p', rows: Position[], total: number) => (
    <Card title={title} flush>
      <Table<Position>
        rows={rows.filter((r) => r.value || r.before)} rowKey={(r) => r.id} onRow={(r) => setRow({ nr: `${letter}${r.id}`, label: r.label })} rowClass={(r) => (r.id.includes('.') ? undefined : 'font-semibold')}
        columns={[
          { key: 'label', label: 'In Euro', sortable: false, render: (r) => <span className="block py-1 wrap-anywhere" style={{ paddingLeft: (r.id.split('.').length - 1) * 14 }}>{r.id} {r.label}</span> },
          { key: 'value', label: formatDate(to), type: 'number', sortable: false, total: <Whole cents={total} />, render: (r) => <Whole cents={r.value} /> },
          { key: 'before', label: String(year - 1), type: 'number', sortable: false, wide: true, render: (r) => <span className="text-muted"><Whole cents={r.before} /></span> },
        ]}
      />
    </Card>
  )
  return (
    <>
      <Toolbar><span className="text-muted">Bilanz zum {formatDate(to)}, Vermögensrechnung der Gemeinde</span><Spacer /><Export kind="balance" params={{ to }} /></Toolbar>
      {data.gap !== 0 && <Callout tone="bad" title={`Aktiva und Passiva unterscheiden sich um ${formatEuro(data.gap)}`}>Meist fehlt ein Teil der Eröffnungsbilanz. Sie tragen ihn unter Jahresabschluss nach.</Callout>}
      <div className="grid gap-4 lg:grid-cols-2 items-start">{side('Aktiva', 'a', data.assets, data.total[0])}{side('Passiva', 'p', data.liabilities, data.total[1])}</div>
      {row && <RowSheet clientId={clientId} year={year} to={to} kind="balance" {...row} onClose={() => setRow(null)} />}
    </>
  )
}
