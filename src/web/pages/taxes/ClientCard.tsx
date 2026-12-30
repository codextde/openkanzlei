import { Camera } from 'lucide-react'
import { Link } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient, useMe } from '../../context.tsx'
import { Badge, Button, Card } from '../../kit/index.ts'
import { Deadline } from './Assessments.tsx'
import { StatusBadge } from './shared.tsx'

/** On the overview of a client: returns under way, assessments to check, the next payment. */
export default function ClientCard() {
  const client = useClient()
  const returns = api.taxes.returns.use({ clientId: client.id })
  const assessments = api.taxes.assessments.use({ clientId: client.id })
  const account = api.taxes.account.use({ clientId: client.id })
  const outside = useMe().kind !== 'staff'
  const collects = api.taxes.collecting.use(outside ? { clientId: client.id } : false).data?.on
  const open = (returns.data?.rows ?? []).filter((r) => r.status !== 'filed' && r.status !== 'assessed').slice(0, 4)
  const check = (assessments.data ?? []).filter((a) => a.status === 'open').slice(0, 3)
  const next = account.data?.next
  const overdue = account.data?.overdue ?? 0
  if (!open.length && !check.length && !next && !overdue && !collects) return null
  const line = 'flex items-center justify-between gap-3 px-4 py-2 min-h-11 border-t border-line first:border-0 hover:bg-hover'
  return (
    <Card flush title="Steuern" actions={<Button size="sm" look="quiet" href="/steuern">Erklärungen</Button>}>
      {collects && <Link href="/meine-steuern" className={line}><span className="min-w-0"><span className="block">Belege sammeln</span><span className="block text-sm text-muted">Quittungen und Bescheinigungen für die Einkommensteuer</span></span><Camera size={17} className="text-accent shrink-0" /></Link>}
      {check.map((a) => <Link key={`a${a.id}`} href={`/bescheide/${a.id}`} className={line}><span className="min-w-0"><span className="block truncate">Bescheid {a.name}</span><span className="block text-sm text-muted">Einspruch bis <Deadline date={a.objectionEnd} running /></span></span><Badge tone="warn">Prüfen</Badge></Link>)}
      {open.map((r) => <Link key={r.id} href={`/steuern/${r.id}`} className={line}><span className="min-w-0"><span className="block truncate">{r.title}</span>{r.due && <span className="block text-sm text-muted">bis {formatDate(r.due)}</span>}</span><StatusBadge status={r.status} approval={r.approval} /></Link>)}
      {overdue > 0 && <Link href="/steuerkonto" className={line}><span>Steuern überfällig</span><span className="text-bad font-medium">{formatEuro(overdue)}</span></Link>}
      {next && <Link href="/steuerkonto" className={line}><span className="min-w-0"><span className="block truncate">{next.title}</span><span className="block text-sm text-muted">{next.due === today() ? 'heute' : `am ${formatDate(next.due)}`}</span></span><span className="tabular-nums">{formatEuro(next.open)}</span></Link>}
    </Card>
  )
}
