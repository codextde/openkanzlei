import { FileSearch } from 'lucide-react'
import { useLocation } from 'wouter'
import { diffDays, formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Card, cx, Empty, Page, Table } from '../../kit/index.ts'
import { AssessmentBadge } from './shared.tsx'

export default function Assessments() {
  const client = useClient()
  const mayWrite = useCan('steuern:write') && useMe().kind === 'staff'
  const [, navigate] = useLocation()
  const { data } = api.taxes.assessments.use({ clientId: client.id })
  return (
    <Page title="Bescheide" actions={mayWrite && <Button look="primary" href="/bescheide/neu">Bescheid erfassen</Button>}>
      <Card flush>
        <Table rows={data} rowKey={(a) => a.id} onRow={(a) => navigate(`/bescheide/${a.id}`)}
          empty={<Empty icon={FileSearch} title="Noch kein Bescheid">Laden Sie den Bescheid hoch. Das Programm liest ihn, vergleicht ihn mit der Erklärung und überwacht die Einspruchsfrist.</Empty>}
          columns={[
            { key: 'name', label: 'Bescheid', className: 'font-medium' },
            { key: 'date', label: 'Vom', type: 'date' },
            { key: 'status', label: 'Stand', render: (a) => <AssessmentBadge status={a.status} /> },
            { key: 'objectionEnd', label: 'Einspruch bis', type: 'date', render: (a) => <Deadline date={a.objectionEnd} running={a.status === 'open'} /> },
            { key: 'difference', label: 'Gegenüber Erklärung', type: 'money', render: (a) => (a.difference === null ? (a.differences.length ? `${a.differences.length} Abweichungen` : null) : a.difference === 0 ? <span className="text-muted">Wie erklärt</span> : <span className={cx(a.difference > 0 ? 'text-bad' : 'text-good')}>{a.difference > 0 ? '+' : '−'}{formatEuro(Math.abs(a.difference))}</span>) },
            { key: 'total', label: 'Festgesetzt', type: 'money', wide: true, render: (a) => (a.total ? formatEuro(a.total) : null) },
          ]} />
      </Card>
    </Page>
  )
}

export function Deadline({ date, running }: { date: string; running: boolean }) {
  const days = diffDays(today(), date)
  if (!running) return <span className="text-faint">{formatDate(date)}</span>
  return <span className={cx('whitespace-nowrap', days < 0 ? 'text-muted' : days <= 7 ? 'text-bad font-medium' : '')}>{formatDate(date)}{days >= 0 ? <span className="font-normal text-muted">, {days === 0 ? 'heute' : days === 1 ? 'morgen' : `noch ${days} Tage`}</span> : ' (vorbei)'}</span>
}
