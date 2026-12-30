import { UtensilsCrossed } from 'lucide-react'
import { formatMonth } from '~/core/dates.ts'
import { formatWhole } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useClient, usePeriod } from '../../../context.tsx'
import { Callout, Card, Chart, Empty, Spacer, Spinner, Stat, Stats, Table, Toolbar } from '../../../kit/index.ts'
import { percent, Whole } from '../../costing/shared.tsx'
import { MonthName, Tools, useHotel } from './shared.tsx'

type Row = Out<'industry', 'hotelOverview'>['months'][number]
const euro = (cents: number) => `${formatWhole(cents)} €`

export default function Overview() {
  const client = useClient()
  const { year, to } = usePeriod()
  const { data: hotel, lodging } = useHotel()
  const { data } = api.industry.hotelOverview.use({ clientId: client.id, fiscalYearId: year.id, to })
  if (!data || !hotel) return <Spinner />
  const { total, shares, trade } = data
  const sales = total.lodging + total.food + total.drinks + total.other
  if (sales === 0) return (
    <>
      <Toolbar><Spacer /><Tools /></Toolbar>
      <Card><Empty icon={UtensilsCrossed} title="Noch keine Erlöse">Sobald Erlöse auf den Konten für Speisen und Getränke stehen, erscheinen hier die Quoten. Welche Konten das sind, steht in den Einstellungen.</Empty></Card>
    </>
  )
  const column = (key: keyof Row, label: string, wide = false) => ({ key, label, type: 'number' as const, wide, sortable: false, render: (r: Row) => <Whole cents={r[key] as number} />, total: <Whole cents={total[key as keyof typeof total]} /> })
  return (
    <>
      <Toolbar><p className="text-muted">Netto, in ganzen Euro</p><Spacer /><Tools report="kennzahlen" /></Toolbar>
      <Stats>
        {lodging && <Stat label="Übernachtung" value={euro(total.lodging)} delta={`${percent((total.lodging * 100) / sales)} des Umsatzes`} />}
        <Stat label="Speisen" value={euro(total.food)} delta={`${percent((total.food * 100) / sales)} des Umsatzes`} />
        <Stat label="Getränke" value={euro(total.drinks)} delta={`${percent((total.drinks * 100) / sales)} des Umsatzes`} />
        <Stat label="Waren Küche" value={percent(shares.food)} delta="der Speisen" />
        <Stat label="Waren Getränke" value={percent(shares.drinks)} delta="der Getränke" />
        <Stat label="Waren und Personal" value={percent(shares.prime)} delta={`des Umsatzes, Personal ${percent(shares.staff)}`} />
      </Stats>
      {trade ? (
        <Callout tone={trade.state === 'inside' ? 'good' : 'warn'} title={`Aufschlag auf den Wareneinsatz: ${trade.markup} %`}>
          Richtsatz für „{trade.trade}“: {trade.range[0]} bis {trade.range[1]} %, mittlerer Satz {trade.range[2]} %. {trade.state === 'low' ? 'Ein Wert darunter führt bei einer Betriebsprüfung oft zu Rückfragen. Häufige Gründe: fehlender Eigenverbrauch, Verderb, nicht erfasste Bestände.' : trade.state === 'high' ? 'Ein Wert darüber deutet auf fehlende Wareneinkäufe oder Bestände hin.' : 'Der Betrieb liegt im Rahmen.'}
          <span className="block text-sm text-muted mt-1">{hotel.tradeSource}</span>
        </Callout>
      ) : !hotel.settings.trade && <Callout>Wählen Sie in den Einstellungen die Gewerbeklasse. Dann vergleicht diese Seite den Aufschlag mit der amtlichen Richtsatzsammlung.</Callout>}
      <Card title="Umsatz im Verlauf"><Chart labels={data.months.map((m) => formatMonth(m.month).slice(0, 3))} series={[...(lodging ? [{ label: 'Übernachtung', values: data.months.map((m) => m.lodging) }] : []), { label: 'Speisen', values: data.months.map((m) => m.food) }, { label: 'Getränke', values: data.months.map((m) => m.drinks) }]} /></Card>
      <Card flush>
        <Table<Row>
          rows={data.months} rowKey={(r) => r.month}
          columns={[
            { key: 'month', label: 'Monat', sortable: false, render: (r) => <MonthName month={r.month} />, total: 'Summe' },
            ...(lodging ? [column('lodging', 'Übernachtung')] : []), column('food', 'Speisen'), column('drinks', 'Getränke'), column('other', 'Weiteres', true), column('foodGoods', 'Waren Küche', true), column('drinkGoods', 'Waren Getränke', true), column('staff', 'Personal', true),
          ]}
        />
      </Card>
    </>
  )
}
