import { HeartHandshake } from 'lucide-react'
import { grades } from '~/core/industry/health/care.ts'
import { formatEuro, formatWhole } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { Callout, Card, Empty, Spinner, Stat, Stats, Table } from '../../../kit/index.ts'
import { Dense, percent, sumRow, useRange, Whole } from '../../costing/shared.tsx'
import type { HealthSettings } from './Overview.tsx'

const whole = (cents: number) => `${formatWhole(cents)}\u00a0€`
type Data = Out<'industry', 'healthCare'>
type Row = Omit<Data['rows'][number], 'label'> & { label: string }

export function Care({ settings }: { settings: HealthSettings }) {
  const range = useRange()
  const { data } = api.industry.healthCare.use(range)
  if (!data) return <Spinner />
  const add = (key: 'care' | 'support' | 'board' | 'extra' | 'investment') => data.rows.reduce((n, r) => n + r[key], 0)
  const stay = data.occupancy
  const sum: Row = { type: 'voll', label: 'Summe', grades: grades.map((_, i) => data.rows.reduce((n, r) => n + r.grades[i]!, 0)), care: add('care'), support: add('support'), board: add('board'), extra: add('extra'), investment: add('investment'), total: data.total }
  const other: Row = { type: 'voll', label: 'Übrige Pflegeerträge', grades: grades.map(() => 0), care: 0, support: 0, board: 0, extra: 0, investment: 0, total: data.other }
  const rows = data.rows.length || data.other ? [...data.rows, ...(data.other ? [other] : []), sum] : []
  return (
    <>
      <Duty duty={data.duty} settings={settings} />
      <Stats>
        <Stat label="Pflegeerträge" value={whole(data.total)} />
        <Stat label="Unterkunft und Verpflegung" value={whole(sum.board)} />
        <Stat label="Investitionskosten" value={whole(sum.investment)} />
        {settings.care !== 'ambulant' && <Stat label="Belegung" value={percent(stay.rate)} delta={stay.occupied ? `${stay.occupied.toLocaleString('de-DE')} von ${stay.possible.toLocaleString('de-DE')} Tagen` : 'Tage noch nicht eingetragen'} />}
        {stay.perDay !== null && <Stat label="Erträge je Belegungstag" value={formatEuro(stay.perDay)} delta={`ohne ambulante Pflege${stay.averageGrade ? `, mittlerer Pflegegrad ${stay.averageGrade.toLocaleString('de-DE')}` : ''}`} />}
      </Stats>
      <Card flush className="overflow-hidden">
        <Dense>
          <Table<Row>
            rows={rows} rowKey={(r) => r.label} rowClass={(r) => (r.label === 'Summe' ? sumRow : undefined)}
            empty={<Empty icon={HeartHandshake} title="Keine Pflegeerträge auf den Konten des Pakets">Für jede Leistung und jeden Pflegegrad gibt es ein eigenes Erlöskonto, siehe „Konten und Sätze“.</Empty>}
            columns={[
              { key: 'label', label: 'In Euro', sortable: false },
              ...grades.map((g, i) => ({ key: `g${g}`, label: `Pflegegrad ${g}`, type: 'number' as const, sortable: false, render: (r: Row) => <Whole cents={r.grades[i]} /> })),
              { key: 'support', label: 'Betreuung', type: 'number', sortable: false, render: (r) => <Whole cents={r.support} /> },
              { key: 'board', label: 'Unterkunft', type: 'number', sortable: false, render: (r) => <Whole cents={r.board} /> },
              { key: 'extra', label: 'Zusatz', type: 'number', sortable: false, render: (r) => <Whole cents={r.extra} /> },
              { key: 'investment', label: 'Investition', type: 'number', sortable: false, render: (r) => <Whole cents={r.investment} /> },
              { key: 'total', label: 'Summe', type: 'number', sortable: false, render: (r) => <b><Whole cents={r.total} /></b> },
            ]}
          />
        </Dense>
      </Card>
    </>
  )
}

/** Whether the books must follow the Pflege-Buchführungsverordnung. The past financial year decides, § 9 Abs. 1 PBV. */
export function Duty({ duty, settings }: { duty: Data['duty']; settings: HealthSettings }) {
  const unit = settings.care === 'ambulant' ? 'Vollzeitkräften' : 'Plätzen'
  if (!duty) return <Callout tone="warn" title="Größe der Einrichtung fehlt">Bitte oben unter „Pflegeeinrichtung“ {settings.care === 'ambulant' ? 'die Vollzeitkräfte' : 'die Plätze'} eintragen. Davon hängt ab, ob die Pflege-Buchführungsverordnung gilt.</Callout>
  const size = duty.size.toLocaleString('de-DE')
  const past = duty.year ? `Jahr ${duty.year}` : 'Vorjahr'
  if (duty.duty === null) return <Callout tone="warn" title="Umsatz des Vorjahres fehlt">Mit {size} {unit} gilt die Pflege-Buchführung nur, wenn der Umsatz im {past} über {formatEuro(duty.limits.turnover)} lag. Bitte oben unter „Pflegeeinrichtung“ eintragen.</Callout>
  if (duty.duty === 'full') return null
  if (duty.duty === 'request') return <Callout title="Befreiung auf Antrag möglich">Mit {size} {unit} im {past} können die Landesverbände der Pflegekassen ganz oder teilweise von der Pflege-Buchführung befreien (§ 9 Abs. 2 PBV).</Callout>
  return <Callout tone="good" title="Von der Pflege-Buchführung befreit">Im {past} waren es {size} {unit} und {formatEuro(duty.turnover ?? 0)} Umsatz ohne Investitionskosten, Zusatzleistungen und Übriges. Bis {duty.limits.free} {unit} und {formatEuro(duty.limits.turnover)} genügt eine Einnahmen- und Ausgabenrechnung (§ 9 Abs. 1 und 3 PBV).</Callout>
}
