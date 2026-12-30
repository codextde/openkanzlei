import { Plus } from 'lucide-react'
import { Link } from 'wouter'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Facts, Money } from '../../kit/index.ts'

export default function SalesCard() {
  const client = useClient()
  const mayWrite = useCan('auftrag:write')
  const { data } = api.invoicing.summary.use({ clientId: client.id })
  // A company that writes no invoices here needs no box about them, except those who could start.
  if (!data || (!data.openCount && !data.month && !data.lastMonth && !data.drafts && client.access.auftrag !== 'write')) return null
  return (
    <Card title="Rechnungen" actions={<><Button size="sm" href="/rechnungen">Alle</Button>{mayWrite && <Button size="sm" icon={Plus} href="/rechnungen/neu">Neue Rechnung</Button>}</>}>
      <Facts items={[
        ['Diesen Monat geschrieben, netto', <Money key="m" cents={data.month} euro />],
        ['Noch nicht bezahlt', <Link key="o" href="/rechnungen" className="hover:text-accent">{data.openCount}{data.overdueCount > 0 && <span className="text-bad">, davon {data.overdueCount} überfällig</span>}</Link>],
        ['Entwürfe', data.drafts || null],
      ]} />
    </Card>
  )
}
