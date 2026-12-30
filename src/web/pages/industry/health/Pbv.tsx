import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { usePeriod } from '../../../context.tsx'
import { Callout, Card, cx, Money, Segmented, Sheet, Spinner, Table } from '../../../kit/index.ts'
import { sumRow, useRange } from '../../costing/shared.tsx'
import { Duty } from './Care.tsx'
import type { HealthSettings } from './Overview.tsx'

type Line = Out<'industry', 'healthPbv'>['assets'][number]

export function Pbv({ settings }: { settings: HealthSettings }) {
  const range = useRange()
  const { year } = usePeriod()
  const { data } = api.industry.healthPbv.use(range)
  const [side, setSide] = useState<'assets' | 'debts' | 'profit'>('assets')
  const [shown, setShown] = useState<Line | null>(null)
  if (!data) return <Spinner />
  const total = side === 'assets' ? [data.total.assets, data.total.previousAssets] : [data.total.debts, data.total.previousDebts]
  const sum: Line = { id: 'sum', no: '', label: side === 'assets' ? 'Summe Aktiva' : 'Summe Passiva', level: 0, amount: total[0]!, previous: total[1]!, accounts: [] }
  const rows = side === 'profit' ? data.profit : [...data[side], sum]
  return (
    <>
      <Duty duty={data.duty} settings={settings} />
      {data.unassigned.length > 0 && <Callout tone="bad" title="Konten ohne Platz in den Anlagen">{data.unassigned.map((u) => `${u.nr} ${u.name} (${formatEuro(u.amount)})`).join(', ')}</Callout>}
      {data.total.assets !== data.total.debts && <Callout tone="bad" title="Bilanz geht nicht auf">Differenz {formatEuro(data.total.assets - data.total.debts)}. Bitte die Eröffnungswerte prüfen.</Callout>}
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Teil" value={side} onChange={setSide} items={[{ value: 'assets', label: 'Aktiva' }, { value: 'debts', label: 'Passiva' }, { value: 'profit', label: 'GuV' }]} />
        <span className="text-sm text-muted">{side === 'profit' ? `Anlage 2 PBV, bis ${formatDate(range.to)}` : `Anlage 1 PBV, zum ${formatDate(range.to)}`}</span>
      </div>
      <Card flush>
        <Table<Line>
          rows={rows} rowKey={(l) => l.id} rowClass={(l) => (l.level === 0 ? sumRow : undefined)} onRow={(l) => l.accounts.length > 0 && setShown(l)}
          columns={[
            { key: 'label', label: 'Position', sortable: false, render: (l) => <span className={cx('flex gap-2 py-1', l.level === 1 && 'pl-3 font-medium', l.level === 2 && 'pl-6', l.level === 3 && 'pl-14 text-muted')}><span className="shrink-0 min-w-6 text-muted">{l.no}</span><span>{l.label}</span></span> },
            { key: 'amount', label: year.name, type: 'money', sortable: false },
            ...(data.previousYear ? [{ key: 'previous', label: data.previousYear, type: 'money' as const, wide: true, sortable: false }] : []),
          ]}
        />
      </Card>
      {shown && (
        <Sheet open title={shown.label} hint="Konten dieser Position" onClose={() => setShown(null)}>
          <div className="-mx-3"><Table rows={shown.accounts} rowKey={(a) => a.nr} columns={[{ key: 'nr', label: 'Konto', width: 80 }, { key: 'name', label: 'Bezeichnung' }, { key: 'amount', label: year.name, type: 'money', total: true, render: (a) => <Money cents={a.amount} /> }]} /></div>
        </Sheet>
      )}
    </>
  )
}
