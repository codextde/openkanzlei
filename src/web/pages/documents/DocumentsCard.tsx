import { Link } from 'wouter'
import { api } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Card } from '../../kit/index.ts'
import { UploadBox } from './upload.tsx'

const Line = ({ href, count, label, strong }: { href: string; count: number; label: string; strong?: boolean }) => (
  <Link href={href} className="flex items-baseline justify-between gap-4 py-1.5 hover:text-accent">
    <span>{label}</span>
    <span className={strong && count > 0 ? 'font-semibold tabular-nums' : 'tabular-nums text-muted'}>{count}</span>
  </Link>
)

/** For the firm. The people of the client have the upload at the top of their overview and the questions in their list. */
export function DocumentsCard() {
  const client = useClient()
  const mayWrite = useCan('belege:write')
  const { data } = api.documents.counts.use({ clientId: client.id })
  return (
    <Card title="Belege" actions={<Link href="/belege" className="text-accent text-sm">Alle Belege</Link>}>
      {data && (
        <div className="divide-y divide-line mb-3">
          <Line href="/belege" count={data.inbox} label="Im Eingang" strong />
          {data.questions > 0 && <Line href="/belege" count={data.questions} label="Fragen des Mandanten" strong />}
          {data.approval > 0 && <Line href="/rechnungsfreigabe" count={data.mine || data.approval} label={data.mine ? 'Rechnungen warten auf Ihre Freigabe' : 'Rechnungen in der Freigabe'} strong={data.mine > 0} />}
          <Line href="/belege?liste=gebucht" count={data.booked} label="Gebucht" />
        </div>
      )}
      {mayWrite && <UploadBox compact />}
    </Card>
  )
}
