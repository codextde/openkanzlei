import { useState } from 'react'
import { FileText } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, Card, Empty, Select, Table } from '../../kit/index.ts'
import { file, plural } from './parts.tsx'

/** What was reported, for the employee (§ 28a Abs. 5 SGB IV): one year for everybody, or all years of one person. */
export function SocialCertificates({ employeeId = null }: { employeeId?: number | null }) {
  const client = useClient()
  const { data } = api.payroll.socialCertificates.use({ clientId: client.id, employeeId })
  const [chosen, setChosen] = useState<number | null>(null)
  if (!data || (employeeId && !data.length)) return null
  const years = [...new Set(data.map((r) => r.year))]
  const year = chosen ?? years.find((y) => data.some((r) => r.year === y && r.complete)) ?? years[0]
  const rows = employeeId ? data : data.filter((r) => r.year === year)
  return (
    <Card title="Meldebescheinigungen für die Mitarbeiter" flush actions={!employeeId && year !== undefined && <>
      <Select value={year} onChange={setChosen} options={years.map((y) => ({ value: y, label: String(y) }))} aria-label="Jahr" />
      <Button size="sm" icon={FileText} href={file(client.id, `social-certificates?year=${year}`)}>Alle als PDF</Button>
    </>}>
      <p className="px-4 pb-3 text-muted">Jeder Mitarbeiter bekommt bis 30. April, was im Vorjahr gemeldet wurde, und nach einem Austritt sofort nach der letzten Meldung (§ 28a Abs. 5 SGB IV). Vollständige Bescheinigungen stehen auch im Zugang des Mitarbeiters.</p>
      <Table rows={rows} rowKey={(r) => `${r.employeeId}-${r.year}`} empty={<Empty title="Noch keine Meldung abgegeben">Die Bescheinigung entsteht aus den abgegebenen Meldungen.</Empty>} columns={[
        employeeId ? { key: 'year', label: 'Jahr', type: 'number', width: 90, render: (r) => r.year } : { key: 'name', label: 'Mitarbeiter', render: (r) => <><div>{r.name}</div><div className="text-sm text-muted">Nr. {r.number}</div></> },
        { key: 'notices', label: 'Meldungen', type: 'number', width: 110, wide: true },
        { key: 'due', label: 'Aushändigen bis', width: 150, value: (r) => r.due, render: (r) => (r.ended ? 'sofort, Austritt' : <span className={r.complete || r.due! >= today() ? undefined : 'text-bad font-medium'}>{formatDate(r.due)}</span>) },
        { key: 'state', label: 'Stand', width: 200, value: (r) => Number(r.complete), render: (r) => (r.complete ? <Badge tone="good">vollständig</Badge> : <Badge>{r.open ? plural(r.open, 'Meldung offen', 'Meldungen offen') : 'Jahr läuft noch'}</Badge>) },
        { key: 'x', label: '', width: 90, render: (r) => <Button size="sm" look="quiet" icon={FileText} href={file(client.id, `social-certificates?year=${r.year}&employee=${r.employeeId}`)}>PDF</Button> },
      ]} />
    </Card>
  )
}
