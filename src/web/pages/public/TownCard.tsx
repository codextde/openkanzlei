import type { ReactNode } from 'react'
import { Link } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { Button, Card, Money } from '../../kit/index.ts'
import { budgetStates, useYear } from './shared.tsx'

/** State of the municipality on the first page of the client. */
export default function TownCard() {
  const { clientId, year } = useYear()
  const { data: info } = api.public.info.use({ clientId })
  const { data } = api.public.overview.use(info?.ready ? { clientId, year } : false)
  const line = (label: string, value: ReactNode, href: string) => <Link href={href} className="flex items-baseline justify-between gap-3 hover:text-accent"><span className="text-muted">{label}</span><span className="font-medium">{value}</span></Link>
  if (info && !info.ready) return <Card title="Gemeinde"><p className="mb-3">Der kommunale Kontenrahmen ist noch nicht eingerichtet.</p><Button href="/kommunal">Einrichten</Button></Card>
  if (!data) return null
  const waiting = data.orders.draft + data.orders.determined
  return (
    <Card title="Gemeinde" actions={<Button size="sm" look="quiet" className="-mr-2" href="/kommunal">Öffnen</Button>}>
      <div className="grid gap-1">
        {line(`Haushalt ${year}`, data.budget ? budgetStates[data.budget.status] : 'Fehlt', '/haushalt')}
        {waiting > 0 && line('Offene Anordnungen', waiting, '/gemeindekasse')}
        {data.unclear > 0 && line('Ungeklärte Zahlungen', data.unclear, '/gemeindekasse?ansicht=eingang')}
        {line('Überfällige Forderungen', <Money cents={data.open.overdue} euro />, '/gemeindekasse?ansicht=mahnung')}
        {line('Kasse abgeschlossen bis', data.closedUntil ? formatDate(data.closedUntil) : 'Noch nie', '/gemeindekasse?ansicht=tag')}
      </div>
    </Card>
  )
}
