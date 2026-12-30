import { useState } from 'react'
import { BarChart3 } from 'lucide-react'
import { formatMonth, monthNames } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Card, Chart, downloadCsv, Empty, Output, Page, Segmented, Stat, Stats, Table, Toolbar } from '../../kit/index.ts'

type By = 'customer' | 'article' | 'category' | 'month'
const labels: Record<By, string> = { customer: 'Kunde', article: 'Artikel', category: 'Gruppe', month: 'Monat' }

export default function Turnover() {
  const client = useClient()
  const period = usePeriod()
  const [by, setBy] = useState<By>('customer')
  const range = { clientId: client.id, from: period.from, to: period.to }
  const { data } = api.invoicing.turnover.use({ ...range, by })
  const months = api.invoicing.turnover.use({ clientId: client.id, from: period.year.start, to: period.year.end, by: 'month' })
  const total = (key: 'net' | 'before') => (data ?? []).reduce((n, r) => n + r[key], 0)
  const net = total('net')
  const before = total('before')
  const top = data?.[0]
  const change = before ? Math.round(((net - before) / before) * 100) : null
  return (
    <Page title="Umsätze" hint={`${period.label}, netto aus fertigen Rechnungen`} actions={<Output disabled={!data?.length} files={[{ label: 'CSV', onSelect: () => downloadCsv(`Umsatz nach ${labels[by]} ${period.label}.csv`, [labels[by], 'Nummer', 'Menge', 'Rechnungen', 'Netto EUR', 'Vorjahr EUR', 'Rohertrag EUR'], (data ?? []).map((r) => [r.label, r.note, r.quantity, r.invoices, r.net / 100, r.before / 100, r.margin === null ? null : r.margin / 100])) }]} />}>
      <Stats>
        <Stat label="Umsatz netto" value={formatEuro(net)} delta={change === null ? 'kein Vorjahr' : `${change > 0 ? '+' : ''}${change} % zum Vorjahr`} tone={change === null || change === 0 ? 'plain' : change > 0 ? 'good' : 'bad'} />
        <Stat label="Gleicher Zeitraum im Vorjahr" value={formatEuro(before)} />
        {by !== 'month' && top && net > 0 && <Stat label={by === 'customer' ? 'Größter Kunde' : by === 'article' ? 'Stärkster Artikel' : 'Stärkste Gruppe'} value={`${Math.round((top.net / net) * 100)} %`} delta={top.label} />}
      </Stats>
      <Card title={`Umsatz ${period.year.name} nach Monaten`}>
        <Chart labels={period.months.map((m) => monthNames[Number(m.slice(5)) - 1]!.slice(0, 3))} series={[{ label: period.year.name, values: period.months.map((m) => months.data?.find((r) => r.key === m)?.net ?? 0) }, { label: 'Vorjahr', values: period.months.map((m) => months.data?.find((r) => r.key === m)?.before ?? 0) }]} height={190} />
      </Card>
      <Toolbar><Segmented value={by} onChange={setBy} label="Aufteilen nach" items={(Object.keys(labels) as By[]).map((value) => ({ value, label: labels[value] }))} /></Toolbar>
      <Card flush>
        <Table rows={data} rowKey={(r) => r.key} empty={<Empty icon={BarChart3} title="Kein Umsatz in diesem Zeitraum">Hier zählen fertige Rechnungen, abzüglich Gutschriften und Stornos.</Empty>} columns={[
          { key: 'label', label: labels[by], render: (r) => (by === 'month' ? formatMonth(r.label) : r.label) },
          ...(by === 'customer' || by === 'article' ? [{ key: 'note', label: 'Nummer', width: 110, wide: true }] : []),
          ...(by === 'article' ? [{ key: 'quantity', label: 'Menge', type: 'number' as const, width: 110 }] : []),
          { key: 'invoices', label: 'Rechnungen', type: 'number', width: 120, wide: true }, { key: 'before', label: 'Vorjahr', type: 'money', width: 140, wide: true, total: true }, { key: 'net', label: 'Netto', type: 'money', width: 140, total: true },
          { key: 'share', label: 'Anteil', type: 'number', width: 90, wide: true, value: (r) => (net ? r.net / net : 0), render: (r) => (net ? `${((r.net / net) * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %` : null) },
          ...(by === 'article' || by === 'category' ? [{ key: 'margin', label: 'Rohertrag', type: 'money' as const, width: 130, wide: true }] : []),
        ]} />
      </Card>
    </Page>
  )
}
