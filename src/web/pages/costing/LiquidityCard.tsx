import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, Chart } from '../../kit/index.ts'

export default function LiquidityCard() {
  const client = useClient()
  const { data } = api.costing.liquidity.use({ clientId: client.id })
  if (!data || data.accounts.length === 0) return null
  return (
    <Card title="Liquidität, 13 Wochen" actions={<Button size="sm" href="/liquiditaet">Öffnen</Button>}>
      <Chart kind="line" height={150} labels={data.weeks.map((w) => formatDate(w.from).slice(0, 6))} series={[{ label: 'Bank und Kasse', values: data.weeks.map((w) => w.closing) }]} />
      <p className={data.lowest.amount < data.settings.minimum ? 'text-bad mt-1' : 'text-muted mt-1'}>Niedrigster Stand {formatEuro(data.lowest.amount)} in der Woche ab {formatDate(data.lowest.week)}</p>
    </Card>
  )
}
