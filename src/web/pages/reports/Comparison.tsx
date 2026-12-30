import { useState } from 'react'
import { Link } from 'wouter'
import { formatMonth } from '~/core/dates.ts'
import { type ComparisonRow, comparisonTitle, leastMembers } from '~/core/reports/comparison.ts'
import { api } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Button, Card, type Column, Empty, Select, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { Exports, percentText } from './parts.tsx'

export const figureText = (value: number | null, unit: ComparisonRow['unit']): string => (value === null ? '–' : unit === 'days' ? `${percentText(value, 0)} Tage` : `${percentText(value)} %`)
export const groupLabel = (g: { name: string; kind: 'own' | 'import'; year: number | null }) => (g.kind === 'own' ? g.name : `${g.name} ${g.year}`)
const words = { below: 'niedriger als drei Viertel', within: 'im Mittelfeld', above: 'höher als drei Viertel' } as const

/** Middle and quarters of a group; with `own` the client beside them. */
export function comparisonColumns(own: boolean): Column<ComparisonRow>[] {
  return [
    { key: 'label', label: 'Kennzahl', sortable: false, width: own ? '24%' : '34%', render: (r) => <>{r.label}{own && r.place && <span className="block text-sm text-muted md:hidden">{words[r.place]}</span>}</> },
    ...(own ? [{ key: 'value', label: 'Mandant', type: 'number' as const, sortable: false, className: 'font-semibold', render: (r: ComparisonRow) => figureText(r.value, r.unit) }] : []),
    { key: 'low', label: 'Unteres Viertel', type: 'number', sortable: false, wide: true, className: 'text-muted', render: (r) => figureText(r.low, r.unit) },
    { key: 'mid', label: 'Mitte', type: 'number', sortable: false, render: (r) => figureText(r.mid, r.unit) },
    { key: 'high', label: 'Oberes Viertel', type: 'number', sortable: false, wide: true, className: 'text-muted', render: (r) => figureText(r.high, r.unit) },
    ...(own ? [
      { key: 'range', label: '', sortable: false, wide: true, width: 170, render: (r: ComparisonRow) => <Range row={r} /> },
      { key: 'verdict', label: 'Einordnung', sortable: false, wide: true, render: (r: ComparisonRow) => (r.place === null ? <span className="text-faint">kein Wert</span> : r.verdict === 'even' ? <span className="text-muted">{words[r.place]}</span> : <Badge tone={r.verdict === 'good' ? 'good' : 'warn'}>{words[r.place]}</Badge>) },
    ] : [{ key: 'count', label: 'Betriebe', type: 'number' as const, sortable: false, wide: true, className: 'text-muted' }]),
  ]
}

/** Band: the middle half of the group; tick: its middle; dot: the client. */
function Range({ row }: { row: ComparisonRow }) {
  if (row.value === null || row.low === null || row.high === null) return null
  const points = [row.value, row.low, row.high]
  const [min, max] = [Math.min(...points), Math.max(...points)]
  const x = (v: number) => 6 + ((v - min) / (max - min || 1)) * 138
  return (
    <svg viewBox="0 0 150 20" width="150" height="20" className="block" role="img" aria-label={`${words[row.place!]} der Gruppe`}>
      <line x1="6" x2="144" y1="10" y2="10" stroke="var(--line-strong)" />
      <rect x={x(row.low)} width={Math.max(2, x(row.high) - x(row.low))} y="6" height="8" rx="2" fill="var(--line-strong)" />
      <line x1={x(row.mid)} x2={x(row.mid)} y1="4" y2="16" stroke="var(--muted)" strokeWidth="2" />
      <circle cx={x(row.value)} cy="10" r="4.5" fill="var(--c1)" stroke="var(--surface)" strokeWidth="1.5" />
    </svg>
  )
}

export function Comparison() {
  const client = useClient()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [groupId, setGroupId] = useState<number>()
  const { data, error } = api.reports.comparison.use({ clientId: client.id, fiscalYearId: period.year.id, month: period.month, groupId })
  const choose = api.reports.chooseGroup.useMutation({ success: 'Gemerkt. Monatsbericht und Jahresgespräch nehmen jetzt diese Gruppe.', onSuccess: () => setGroupId(undefined) })
  if (error) return <Empty title={error.message} />
  if (!data) return <Spinner />
  const { group, rows } = data
  if (data.groups.length === 0) return <Card><Empty title="Noch keine Vergleichsgruppe" action={<Button href="~/auswertungen?ansicht=gruppen">Gruppe anlegen</Button>}>Eine Gruppe fasst mindestens {leastMembers} Mandanten zusammen oder übernimmt Zahlen aus einem Betriebsvergleich. Danach sehen Sie hier, wo {client.name} steht.</Empty></Card>
  return (
    <>
      <Toolbar>
        <div className="w-64 max-sm:w-full"><Select aria-label="Vergleichsgruppe" value={group?.id} onChange={setGroupId} empty="Gruppe wählen" options={data.groups.map((g) => ({ value: g.id, label: groupLabel(g) }))} /></div>
        {mayWrite && groupId !== undefined && <Button busy={choose.isPending} onClick={() => choose.mutate({ clientId: client.id, groupId })}>Für diesen Mandanten merken</Button>}
        <Spacer />
        {rows.length > 0 && groupId === undefined && <Exports kind="industry" params={{ month: data.month }} />}
      </Toolbar>
      {!group ? (
        <Card><Empty title="Womit soll verglichen werden">Wählen Sie oben eine Gruppe. {client.name} gehört bisher zu keiner.</Empty></Card>
      ) : rows.length === 0 ? (
        <Card><Empty title="Zu wenige Zahlen für einen Vergleich">Mindestens {leastMembers} Mandanten der Gruppe müssen bis {formatMonth(data.month)} gebucht sein, sonst bleibt niemand anonym. Wählen Sie einen früheren Monat oder ergänzen Sie die Gruppe.</Empty></Card>
      ) : (
        <>
          <Card title={comparisonTitle(rows)} flush className="overflow-hidden"><Table rows={rows} columns={comparisonColumns(true)} rowKey={(r) => r.id} /></Card>
          <p className="text-sm text-muted max-w-3xl">
            {group.kind === 'own' ? `${group.members} Mandanten der Kanzlei, ohne Namen` : `Quelle: ${group.source}, ${group.year}`}. Stand {formatMonth(data.month)}, seit Jahresanfang. Im unteren Viertel liegt ein Viertel der Betriebe, im oberen ein weiteres. Prozentwerte beziehen sich auf die Gesamtleistung.{' '}
            Die Richtsätze des Bundesfinanzministeriums stehen in der <Link href="/analyse" className="text-accent hover:underline">Datenanalyse</Link>.
          </p>
        </>
      )}
    </>
  )
}
