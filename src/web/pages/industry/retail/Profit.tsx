import { Store } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { formatWhole } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useClient, usePeriod } from '../../../context.tsx'
import { Callout, Card, Chart, Empty, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../../kit/index.ts'
import { percent, Whole } from '../../costing/shared.tsx'
import { ProfitExport, SettingsButton, useShop } from './shared.tsx'

type Figures = Out<'industry', 'retailFigures'>
type Row = Pick<Figures['groups'][number], 'id' | 'name' | 'sales' | 'purchases' | 'opening' | 'closing' | 'used' | 'profit' | 'margin' | 'markup'>
const euro = (cents: number | null) => (cents === null ? '–' : `${formatWhole(cents)} €`)

export default function Profit() {
  const client = useClient()
  const { year, to } = usePeriod()
  const shop = useShop()
  const { data } = api.industry.retailFigures.use({ clientId: client.id, fiscalYearId: year.id, to })
  if (!data || !shop) return <Spinner />
  const { total, rest, trade } = data
  const tools = <><Spacer /><ProfitExport /><SettingsButton part="groups" /></>
  if (!total.sales && !total.purchases) return <><Toolbar>{tools}</Toolbar><Card><Empty icon={Store} title="Noch kein Umsatz">Sobald auf den Konten der Warengruppen gebucht ist, steht hier der Rohertrag.</Empty></Card></>
  const rows: Row[] = [...data.groups, ...(rest.sales || rest.purchases ? [{ id: 'rest', name: 'Ohne Warengruppe', sales: rest.sales, purchases: rest.purchases, opening: null, closing: null, used: rest.purchases as number | null, profit: (rest.sales - rest.purchases) as number | null, margin: null, markup: null }] : [])]
  const without = data.groups.filter((g) => g.closing === null && g.purchases > 0)
  const whole = (key: 'sales' | 'purchases' | 'opening' | 'closing' | 'used' | 'profit', label: string, wide = false) => ({ key, label, type: 'number' as const, wide, sortable: false, render: (r: Row) => <Whole cents={r[key]} signed />, total: key === 'opening' || key === 'closing' ? undefined : <Whole cents={total[key]} signed /> })
  return (
    <>
      <Toolbar><p className="text-muted">Vom {formatDate(data.from)} bis {formatDate(data.to)}, netto</p>{tools}</Toolbar>
      <Stats>
        <Stat label="Umsatz" value={euro(total.sales)} />
        <Stat label="Wareneinsatz" value={euro(total.used)} delta={total.sales > 0 && total.used !== null ? `${percent((total.used * 100) / total.sales)} des Umsatzes` : undefined} />
        <Stat label="Rohertrag" value={euro(total.profit)} delta={`Spanne ${percent(total.margin)}`} />
        <Stat label="Aufschlag" value={percent(total.used && total.profit !== null ? (total.profit * 100) / total.used : null, 0)} delta="auf den Wareneinsatz" />
      </Stats>
      {trade && (
        <Callout tone={trade.state === 'inside' ? 'good' : 'warn'} title={`Aufschlag ${trade.markup} %, Richtsatz ${trade.range[0]} bis ${trade.range[1]} %`}>
          Mittlerer Satz für „{trade.trade}“: {trade.range[2]} %. {trade.state === 'inside' ? 'Der Betrieb liegt im Rahmen.' : trade.state === 'low' ? 'Ein Wert darunter führt bei einer Betriebsprüfung oft zu Rückfragen, etwa nach Schwund, Eigenverbrauch und Beständen.' : 'Ein Wert darüber deutet auf fehlende Wareneinkäufe oder Bestände hin.'}
          <span className="block text-sm text-muted mt-1">{shop.tradeSource}</span>
        </Callout>
      )}
      {data.groups.filter((g) => g.problem).map((g) => (
        <Callout key={g.id} tone="warn" title={g.problem === 'opening' ? `Für „${g.name}“ fehlt der Anfangsbestand` : `Der Bestand von „${g.name}“ kann nicht stimmen`}>
          {g.problem === 'opening'
            ? `Es gibt einen Bestand für ${formatMonth(g.closingMonth!)}, aber keinen für ${formatMonth(data.openingMonth)}. Ohne ihn lässt sich der Wareneinsatz nicht rechnen. Tragen Sie ihn im Reiter „Lager“ ein, bei einem neuen Betrieb 0.`
            : `Ende ${formatMonth(g.closingMonth!)} liegt mehr auf Lager, als am Anfang da war und seitdem eingekauft wurde. Prüfen Sie die Bestände im Reiter „Lager“ und ob alle Einkäufe gebucht sind.`}
        </Callout>
      ))}
      {without.length > 0 && <Callout>Für {without.map((g) => `„${g.name}“`).join(' und ')} fehlt ein Bestand. Bis dahin zählt der Einkauf als Wareneinsatz. Bestände tragen Sie im Reiter „Lager“ ein.</Callout>}
      <Card flush>
        <Table<Row>
          rows={rows} rowKey={(r) => r.id}
          columns={[
            { key: 'name', label: 'Warengruppe', sortable: false, total: 'Summe' },
            whole('sales', 'Umsatz'), whole('purchases', 'Einkauf', true), whole('opening', 'Anfangsbestand', true), whole('closing', 'Endbestand', true), whole('used', 'Wareneinsatz', true), whole('profit', 'Rohertrag'),
            { key: 'margin', label: 'Spanne', type: 'number', sortable: false, render: (r) => percent(r.margin), total: percent(total.margin) },
            { key: 'markup', label: 'Aufschlag', type: 'number', wide: true, sortable: false, render: (r) => percent(r.markup, 0) },
          ]}
        />
      </Card>
      {data.months.length > 1 && <Card title="Umsatz und Einkauf der Warengruppen"><Chart labels={data.months.map((m) => formatMonth(m.month).slice(0, 3))} series={[{ label: 'Umsatz', values: data.months.map((m) => m.sales) }, { label: 'Einkauf', values: data.months.map((m) => m.purchases) }]} /></Card>}
    </>
  )
}
