import { Link } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, cx } from '../../kit/index.ts'
import { StateBadge } from './parts.tsx'

type Due = Out<'vat', 'next'>[number]
/** The tab of the scheme on the page. */
export const ossView = (scheme: Due['scheme']) => (scheme === 'import' ? '?regelung=import' : scheme === 'nonEu' ? '?regelung=nicht-eu' : '')
const pages = { ustva: '/umsatzsteuer', sva: '/umsatzsteuer', zm: '/zm', oss: '/oss' } as const

const Line = ({ r, href, client }: { r: Due; href: string; client?: boolean }) => (
  <Link href={href} className="flex items-center justify-between gap-3 -mx-2 px-2 py-1.5 rounded-md hover:bg-hover">
    <span className="min-w-0">
      <span className="block truncate">{client ? r.clientName : r.title}</span>
      <span className={cx('block text-sm md:truncate', r.due < today() && r.state !== 'open' && r.state !== 'changed' ? 'text-bad' : 'text-muted')}>{client ? `${r.title}, ` : ''}{r.state === 'changed' ? `Unterschied ${formatEuro(r.difference)}` : `fällig ${formatDate(r.due)}`}{r.short !== undefined && ', mit Berichtigung falscher Meldungen'}</span>
    </span>
    <span className="text-right shrink-0"><span className="block tabular-nums">{formatEuro(r.amount)}</span><StateBadge state={r.state} due={r.due} /></span>
  </Link>
)

/** The next returns of a client with amount and due date. */
export function NextReturnCard() {
  const client = useClient()
  const { data } = api.vat.next.use({ clientId: client.id })
  if (!data?.length) return null
  return (
    <Card title="Umsatzsteuer" actions={<Button size="sm" look="quiet" className="-mr-2" href="/umsatzsteuer">Öffnen</Button>}>
      <div className="grid grid-cols-1 gap-0.5">{data.slice(0, 3).map((r) => <Line key={r.title} r={r} href={pages[r.kind] + ossView(r.scheme)} />)}</div>
    </Card>
  )
}

/** Returns the firm can hand in now. */
export function FirmReturnsCard() {
  const { data } = api.vat.firmOpen.use()
  if (!data?.length) return null
  return (
    <Card title="Fällige Meldungen" actions={<Button size="sm" look="quiet" className="-mr-2" href="/meldungen">{data.length > 4 ? `Alle ${data.length}` : 'Öffnen'}</Button>}>
      <div className="grid grid-cols-1 gap-0.5">{data.slice(0, 4).map((r) => <Line key={`${r.clientId}${r.title}`} client r={r} href={`/m/${r.clientId}${pages[r.kind]}${ossView(r.scheme)}`} />)}</div>
    </Card>
  )
}
