import { Link } from 'wouter'
import { formatMonth } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, Facts, Money } from '../../kit/index.ts'
import { plural } from './parts.tsx'

const states = { open: ['plain', 'offen'], approved: ['accent', 'freigegeben'], locked: ['good', 'festgeschrieben'] } as const

export default function PayrollCard() {
  const client = useClient()
  const { data } = api.payroll.card.use({ clientId: client.id })
  if (!data) return null
  const [tone, text] = states[data.status]
  return (
    <Card title="Lohn" actions={<Button size="sm" look="quiet" href="/lohn">Öffnen</Button>}>
      <Facts items={[
        [formatMonth(data.month), <Badge key="s" tone={tone}>{text}</Badge>], ['Beschäftigte', data.people], ...(data.cost !== null ? ([[`Kosten ${data.last}`, <Money key="c" cents={data.cost} euro />]] as [string, React.ReactNode][]) : []),
        ...(data.statements.all ? ([data.statements.sent >= data.statements.all ? ['Beitragsnachweise', <Badge key="b" tone="good">abgegeben</Badge>] : ['Beitragsnachweise bis', data.dueText]] as [string, React.ReactNode][]) : []), ...(data.notices ? ([['SV-Meldungen', <Link key="n" href="/lohn-meldungen?ansicht=meldungen" className="text-accent hover:underline">{plural(data.notices, 'offen', 'offen')}</Link>]] as [string, React.ReactNode][]) : []),
      ]} />
    </Card>
  )
}
