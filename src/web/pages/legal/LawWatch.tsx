import { Eye, EyeOff } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'wouter'
import { formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { Button, Card, Empty, Spinner } from '../../kit/index.ts'

export function WatchButton({ slug, path = '', on, what }: { slug: string; path?: string; on: boolean; what: string }) {
  const save = api.legal.watchLaw.useMutation({ success: on ? 'Sie bekommen dazu keine Mitteilungen mehr' : 'Sie bekommen eine Mitteilung, wenn sich etwas ändert' })
  return <Button icon={on ? EyeOff : Eye} busy={save.isPending} aria-pressed={on} title={on ? `${what} nicht mehr beobachten` : `${what} beobachten`} onClick={() => save.mutate({ slug, path, on: !on })}>{on ? 'Beobachtet' : 'Beobachten'}</Button>
}

/** Whose notes and letters quote this place; looked up when somebody asks, because it reads all of them. */
export function QuotingClients({ what, ...place }: { slug?: string; path?: string; ruling?: number; what: string }) {
  const [asked, setAsked] = useState(false)
  const { data, error } = api.legal.quotingClients.use(asked ? place : false, { keepPrevious: false })
  if (!asked) return <Card title="Zitiert bei Mandanten" actions={<Button size="sm" onClick={() => setAsked(true)}>Nachsehen</Button>}><p className="text-muted">Durchsucht Notizen, Akten, Briefe, Einsprüche und Stellungnahmen nach {what}.</p></Card>
  return (
    <Card title="Zitiert bei Mandanten" actions={Boolean(data?.length) && <span className="text-sm text-muted">{data!.length} {data!.length === 1 ? 'Mandant' : 'Mandanten'}</span>} flush>
      {error ? <Empty title={error.message} /> : !data ? <div className="p-4"><Spinner label="Liest Notizen und Briefe" /></div> : !data.length ? <Empty title="Niemand">{what} steht in keiner Notiz und in keinem Schreiben, das Sie sehen dürfen.</Empty> : (
        <ul>
          {data.map((c) => (
            <li key={c.clientId} className="border-b border-line last:border-0 px-4 py-3">
              <p className="font-medium">{c.number} {c.name}</p>
              <ul className="mt-1 grid gap-1.5">
                {c.hits.slice(0, 5).map((h, i) => <li key={i}><Link href={h.href} className="block rounded -mx-2 px-2 py-1 hover:bg-hover"><span className="block text-sm"><span className="text-accent">{h.title}</span><span className="text-muted"> {h.what}{h.date && `, ${formatDate(h.date)}`}</span></span><span className="block text-sm text-muted">{h.snippet}</span></Link></li>)}
                {c.hits.length > 5 && <li className="text-sm text-muted">und {c.hits.length - 5} weitere Stellen</li>}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
