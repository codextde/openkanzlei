import { formatDate } from '~/core/dates.ts'
import { sum } from '~/core/money.ts'
import { Link } from 'wouter'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Button, Card, Money } from '../../kit/index.ts'

/** What fixed assets still need: purchases without a card and depreciation that is not booked. */
export default function AssetsCard() {
  const client = useClient()
  const { year, to } = usePeriod()
  const scope = { clientId: client.id, fiscalYearId: year.id }
  const lines = api.assets.list.use(scope).data
  const waiting = api.assets.open.use({ clientId: client.id }).data?.postings
  const due = api.assets.due.use({ ...scope, to, mode: 'month' }).data
  if (!lines || !waiting || !due || (!lines.length && !waiting.length)) return null
  const line = (label: string, value: React.ReactNode, href: string) => <Link href={href} className="flex items-baseline justify-between gap-3 hover:text-accent"><span className="text-muted">{label}</span><span className="font-medium">{value}</span></Link>
  return (
    <Card title="Anlagen" actions={<Button size="sm" look="quiet" className="-mr-2" href="/anlagen">Öffnen</Button>}>
      <div className="grid gap-1">
        {line(`Buchwert Ende ${year.name}`, <Money cents={sum(lines.map((l) => l.value))} euro />, '/anlagen')}
        {waiting.length > 0 && line('Noch zu erfassen', waiting.length === 1 ? 'eine Buchung' : `${waiting.length} Buchungen`, '/anlagen/erfassen')}
        {due.total !== 0 && line(`Abschreibung offen bis ${formatDate(due.to)}`, <Money cents={due.total} euro />, '/anlagen/abschreibung')}
      </div>
    </Card>
  )
}
