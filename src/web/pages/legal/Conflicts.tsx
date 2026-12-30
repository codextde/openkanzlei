import { CircleAlert, CircleCheck } from 'lucide-react'
import { Link } from 'wouter'
import { api } from '../../api.ts'
import { Badge, Spinner } from '../../kit/index.ts'

interface Query {
  name: string
  side: 'client' | 'opponent'
}
/** Result of the conflict check; the ones on the other side come first. */
export function Conflicts({ names, clientId, matterId }: { names: Query[]; clientId?: number; matterId?: number }) {
  const wanted = names.filter((n) => n.name.trim().length > 1)
  const { data, isLoading } = api.legal.conflicts.use(wanted.length ? { names: wanted, clientId, matterId } : false)
  if (!wanted.length) return null
  if (isLoading || !data) return <Spinner label="Prüft" />
  if (data.length === 0) return <p className="flex items-center gap-2 text-good"><CircleCheck size={17} />Kein Treffer. Der Name kommt in keiner Akte und bei keinem Mandanten vor.</p>
  return (
    <ul className="grid gap-2">
      {data.map((h, n) => (
        <li key={n} className="flex items-start gap-2.5">
          <CircleAlert size={17} className={`shrink-0 mt-0.5 ${h.opposite && h.match === 'same' ? 'text-bad' : h.opposite ? 'text-warn' : 'text-faint'}`} />
          <span className="min-w-0 flex-1"><span className="font-medium">{h.name ?? 'Treffer ohne Einsicht'}</span>, {h.as}{h.matter && <>, Akte <Link className="text-accent" href={`/akten/${h.matter.id}`}>{h.matter.number}</Link> {h.matter.title}{h.matter.closed && ' (abgelegt)'}</>}{!h.name && '. Bitte die Kanzleileitung fragen.'}</span>
          <Badge tone={h.opposite && h.match === 'same' ? 'bad' : h.opposite ? 'warn' : 'plain'}>{h.opposite ? (h.match === 'same' ? 'andere Seite' : 'ähnlich, andere Seite') : h.match === 'same' ? 'gleiche Seite' : 'ähnlich'}</Badge>
        </li>
      ))}
    </ul>
  )
}
