import type { ReactNode } from 'react'
import { FileText } from 'lucide-react'
import { type RatingLine, ratingRules } from '~/core/advisory/rating.ts'
import { formatMonth } from '~/core/dates.ts'
import { api, fileUrl } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, Empty, Page, Progress, Spinner, Stat, Stats, Table } from '../../kit/index.ts'
import { percent } from './shared.tsx'

const show = (unit: string, value: number | null) => (value === null ? '–' : unit === 'percent' ? percent(value) : unit === 'days' ? `${value.toLocaleString('de-DE')} Tage` : value >= 99 ? 'keine Zinsen oder Schulden' : value.toLocaleString('de-DE'))

export function RatingView({ title, tabs }: { title: string; tabs: ReactNode }) {
  const client = useClient()
  const { data, error } = api.advisory.rating.use({ clientId: client.id })
  return (
    <Page title={title} actions={data?.month && <Button look="primary" icon={FileText} href={fileUrl(`advisory/${client.id}/rating/pdf`)}>PDF</Button>}>
      {tabs}
      {error ? <Card><Empty title={error.message} /></Card> : !data ? <Spinner /> : !data.month || data.lines.every((l) => l.points === null) ? <Card><Empty title="Noch keine Zahlen">Für die Kennzahlen braucht es Buchungen und eine Bilanz.</Empty></Card> : (
        <>
          <Stats>
            {data.score === null ? <Stat label="Punkte" value="–" delta="zu wenig Kennzahlen" /> : <Stat label="Punkte" value={`${data.score} von 100`} tone={data.score >= 60 ? 'good' : data.score >= 40 ? 'warn' : 'bad'} delta={data.label} />}
            <Stat label="Grundlage" value={data.month ? formatMonth(data.month) : ''} delta="Buchführung bis zu diesem Monat" />
          </Stats>
          <p>{data.text}</p>
          <Card title="Kennzahlen" flush>
            <Table<RatingLine> rows={data.lines} rowKey={(l) => l.id} columns={[
              { key: 'label', label: 'Kennzahl', sortable: false }, { key: 'value', label: 'Wert', type: 'number', sortable: false, render: (l) => show(l.unit, l.value) },
              { key: 'points', label: 'Punkte', sortable: false, width: 190, render: (l) => l.points !== null && <div className="flex items-center gap-3 pl-6"><div className="flex-1"><Progress value={l.points / 4} tone={l.points >= 3 ? 'good' : l.points >= 2 ? 'accent' : 'warn'} /></div><span>{l.points}/4</span></div> },
              { key: 'weight', label: 'Gewicht', type: 'number', sortable: false, wide: true, render: (l) => `${l.weight} %` },
              { key: 'next', label: 'Nächste Stufe', type: 'number', sortable: false, wide: true, render: (l) => (l.next === null ? '' : `${ratingRules.find((r) => r.id === l.id)!.better === 'up' ? 'ab' : 'bis'} ${show(l.unit, l.next)}`) },
            ]} />
          </Card>
          <p className="text-sm text-muted">Eigene Punktwertung von OpenKanzlei aus sechs üblichen Kennzahlen. Sie ist kein Bankrating und keine Auskunft einer Ratingagentur; jede Bank rechnet anders und wertet auch Kontoführung, Branche und Leitung.</p>
        </>
      )}
    </Page>
  )
}
