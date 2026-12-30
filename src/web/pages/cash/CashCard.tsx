import { Plus } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, Facts, Money } from '../../kit/index.ts'

export default function CashCard() {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const books = api.cash.books.use({ clientId: client.id }).data?.filter((b) => b.active)
  if (!books?.length) return null
  return (
    <Card title="Kasse" actions={<><Button size="sm" href="/kasse">Kassenbuch</Button>{mayWrite && <Button size="sm" icon={Plus} href="/kasse?neu=1">Eintragen</Button>}</>}>
      <Facts items={books.flatMap((b) => [
        [books.length > 1 ? b.name : 'Bestand', <Money key={b.id} cents={b.balance} euro />],
        ['Abgeschlossen bis', b.closedTo ? formatDate(b.closedTo) : 'noch nie'],
        ...(b.openFrom && b.openFrom < today() ? [['Noch offen', <span key="o" className="text-warn">{b.openLines} {b.openLines === 1 ? 'Zeile' : 'Zeilen'} seit {formatDate(b.openFrom)}</span>] as [string, React.ReactNode]] : []),
      ] as [string, React.ReactNode][])} />
    </Card>
  )
}
