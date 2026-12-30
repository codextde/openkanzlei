import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, Money } from '../../kit/index.ts'

const short = (date: string) => formatDate(date).slice(0, 6)

/** Money in the bank and what the next 30 days bring, from open items and the payment list. */
export function LiquidityCard() {
  const client = useClient()
  const { data } = api.bank.liquidity.use({ clientId: client.id })
  if (!data || data.accounts.length === 0) return null
  const end = data.balance + data.incoming - data.outgoing
  const line = (label: React.ReactNode, cents: number, strong = false) => <div className={`flex items-baseline justify-between gap-3 ${strong ? 'font-semibold' : ''}`}><span className={strong ? '' : 'text-muted'}>{label}</span><Money cents={cents} euro signed /></div>
  return (
    <Card title="Bank und nächste 30 Tage" actions={<Button size="sm" look="quiet" className="-mr-2" href="/bank">Öffnen</Button>}>
      <div className="grid gap-1">
        {data.accounts.map((a) => <div key={a.name}>{line(<>{a.name} <span className="text-faint">{short(a.date)}</span></>, a.balance, data.accounts.length === 1)}</div>)}
        {data.accounts.length > 1 && line('Auf den Konten', data.balance, true)}
        {line('Erwartete Eingänge', data.incoming)}
        {line('Erwartete Ausgänge', -data.outgoing)}
        {line('In 30 Tagen', end, true)}
      </div>
    </Card>
  )
}
