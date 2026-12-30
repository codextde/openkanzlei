import { Link } from 'wouter'
import { today, year } from '~/core/dates.ts'
import { type ReturnStatus, returnStates } from '~/server/modules/taxes/states.ts'
import { api } from '../../api.ts'
import { Button, Card, Progress } from '../../kit/index.ts'

/** How far the returns of last year are, over all clients. */
export default function FirmCard() {
  const last = year(today()) - 1
  const { data } = api.taxes.board.use({ year: last })
  if (!data?.rows.length) return null
  const done = data.rows.filter((r) => r.status === 'filed' || r.status === 'assessed').length
  const states = (['requested', 'complete', 'working', 'review', 'client'] as const).map((s) => [s, data.rows.filter((r) => r.status === s).length] as [ReturnStatus, number]).filter(([, n]) => n)
  return (
    <Card title={`Steuererklärungen ${last}`} actions={<Button size="sm" look="quiet" href="/steuererklaerungen">Übersicht</Button>}>
      <p className="mb-2">{done} von {data.rows.length} abgegeben</p>
      <Progress value={done / data.rows.length} tone="good" />
      <ul className="grid gap-1 mt-3">
        {states.map(([s, n]) => <li key={s}><Link href={`/steuererklaerungen?stand=${s}`} className="flex justify-between text-muted hover:text-text"><span>{returnStates[s]}</span><span>{n}</span></Link></li>)}
      </ul>
    </Card>
  )
}
