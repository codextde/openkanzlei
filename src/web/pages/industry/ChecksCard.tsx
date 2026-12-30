import { Link } from 'wouter'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Card } from '../../kit/index.ts'
import { branch } from './place.ts'

/** What the packs of the client found; nothing when all is well or no pack is on. */
export default function ChecksCard() {
  const client = useClient()
  const { year } = usePeriod()
  const { data } = api.industry.checks.use({ clientId: client.id, fiscalYearId: year.id })
  const open = (data ?? []).filter((c) => c.tone !== 'good')
  if (open.length === 0) return null
  return (
    <Card title="Branche" actions={<Button size="sm" look="quiet" href={`/m/${client.id}/branche`}>Öffnen</Button>}>
      <ul className="grid gap-2">
        {open.slice(0, 4).map((c) => (
          <li key={`${c.pack}.${c.id}`} className="flex items-start gap-2">
            <span className="mt-0.5"><Badge tone={c.tone}>{c.tone === 'bad' ? 'Wichtig' : 'Prüfen'}</Badge></span>
            <Link href={branch(client.id, c.pack, c.tab)} className="min-w-0 hover:text-accent">{c.title}</Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}
