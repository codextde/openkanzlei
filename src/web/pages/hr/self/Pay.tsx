import { useState } from 'react'
import { FileText, UserRound } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../../api.ts'
import { Button, Card, Empty, Facts, Spinner } from '../../../kit/index.ts'
import { SelfPage, useJob } from './frame.tsx'
import { Line } from './Start.tsx'

/** Pay slips, tax certificate and the papers the employer has shared. */
export default function Pay() {
  const jobs = useJob()
  const { data } = api.hr.myPay.use({ job: jobs.job })
  const [all, setAll] = useState(false)
  if (!data) return <Spinner />
  const slips = all ? data.payslips : data.payslips.slice(0, 12)
  return (
    <SelfPage jobs={jobs} title="Lohn und Dokumente" actions={<Button icon={UserRound} href="/daten">Meine Daten</Button>}>
      <Card title="Abrechnungen" flush actions={data.payslips.length > 12 && !all && <Button look="quiet" size="sm" onClick={() => setAll(true)}>Ältere zeigen</Button>}>
        {slips.length === 0 && <Empty icon={FileText} title="Noch keine Abrechnung">Sobald der Lohn abgerechnet ist, liegt die Abrechnung hier als PDF.</Empty>}
        {slips.map((s) => <Line key={s.id} external href={`/api/hr/me/payslip/${data.jobId}/${s.id}`} icon={FileText} title={formatMonth(s.month)} note={`Brutto ${formatEuro(s.gross)}, Auszahlung ${formatEuro(s.payout)}`} />)}
      </Card>
      {data.years.length > 0 && <Card title="Für die Steuererklärung" flush>{data.years.toReversed().map((y) => <Line key={y} external href={`/api/hr/me/certificate/${data.jobId}/${y}`} icon={FileText} title={`Lohnsteuerbescheinigung ${y}`} note="Das Finanzamt bekommt die Daten vom Arbeitgeber." />)}</Card>}
      {data.socialYears.length > 0 && <Card title="Für die Rente" flush>{data.socialYears.map((y) => <Line key={y} external href={`/api/hr/me/social/${data.jobId}/${y}`} icon={FileText} title={`Meldebescheinigung zur Sozialversicherung ${y}`} note="Was Ihr Arbeitgeber gemeldet hat. Bitte aufbewahren." />)}</Card>}
      {data.trainings.length > 0 && <Card title="Schulungen"><Facts items={data.trainings.map((t) => [t.course, t.planned ? `Termin ${formatDate(t.planned)}` : t.validUntil ? `gültig bis ${formatDate(t.validUntil)}` : `am ${formatDate(t.last)}`])} /></Card>}
      {data.files.length > 0 && <Card title="Dokumente" flush>{data.files.map((d) => <Line key={d.id} external href={`/api/hr/me/file/${data.jobId}/${d.id}`} icon={FileText} title={d.title} note={`${d.folder}, ${formatDate(d.date)}`} />)}</Card>}
    </SelfPage>
  )
}
