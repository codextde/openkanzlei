import { useState } from 'react'
import { Stethoscope } from 'lucide-react'
import { Link } from 'wouter'
import { type IncomeKindId, incomeKindIds, kindLabel } from '~/core/industry/health/kinds.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Money, Select, Sheet, Spinner, Stat, Stats, Table } from '../../../kit/index.ts'
import { percent, sumRow, useRange } from '../../costing/shared.tsx'
import { branch } from '../place.ts'
import type { HealthSettings } from './Overview.tsx'

type Row = Out<'industry', 'healthIncome'>['rows'][number]

export function Income({ settings }: { settings: HealthSettings }) {
  const range = useRange()
  const { data } = api.industry.healthIncome.use(range)
  const [shown, setShown] = useState<Row | null>(null)
  if (!data) return <Spinner />
  const of = (part: number) => (data.total > 0 ? percent((part / data.total) * 100) : '–')
  const statutory = data.rows.filter((r) => r.kind === 'kv' || r.kind === 'direkt').reduce((n, r) => n + r.amount, 0)
  const privately = data.rows.filter((r) => r.kind === 'privat' || r.kind === 'abrechnung').reduce((n, r) => n + r.amount, 0)
  const sum = { kind: null, label: 'Summe', group: null, amount: data.total, previous: data.previous, share: null, count: data.rows.reduce((n, r) => n + r.count, 0), total: true }
  return (
    <>
      {data.open.count > 0 && (
        <Callout tone="warn" title={`${data.open.count === 1 ? 'Eine Einnahme' : `${data.open.count} Einnahmen`} ohne Zuordnung`} actions={<Button size="sm" onClick={() => setShown(data.rows.find((r) => r.kind === null)!)}>Ansehen</Button>}>
          Zusammen {formatEuro(data.open.amount)}. Eine Regel nach Konto oder Buchungstext genügt, die Buchung bleibt.
        </Callout>
      )}
      <Stats>
        <Stat label="Einnahmen" value={formatEuro(data.total)} delta={data.hasPrevious ? `Vorjahr ${formatEuro(data.previous)}` : undefined} />
        <Stat label="Gesetzliche Kassen" value={of(statutory)} delta={formatEuro(statutory)} />
        <Stat label="Privat" value={of(privately)} delta={formatEuro(privately)} />
        <Stat label="Material und Labor" value={of(data.material)} delta={formatEuro(data.material)} />
        {data.eur && <Stat label={`Überschuss ${data.eur.year}`} value={formatEuro(data.eur.profit)} delta="Laut EÜR" href={`/m/${range.clientId}/euer`} />}
      </Stats>
      <Card flush>
        <Table<Row & { total?: boolean }>
          rows={data.rows.length ? [...data.rows, sum] : []} rowKey={(r) => (r.total ? 'total' : (r.kind ?? 'open'))} rowClass={(r) => (r.total ? sumRow : undefined)} onRow={(r) => !r.total && setShown(r)}
          empty={<Empty icon={Stethoscope} title="Keine Einnahmen in diesem Zeitraum" />}
          columns={[
            { key: 'label', label: 'Art der Einnahme', sortable: false, render: (r) => <span className="inline-flex flex-wrap items-center gap-2 py-1">{r.label}{r.group === 'taxed' && <Badge tone="accent">Steuerpflichtig</Badge>}{r.group === null && !r.total && <Badge tone="warn">Offen</Badge>}</span> },
            { key: 'count', label: 'Buchungen', type: 'number', wide: true, sortable: false },
            { key: 'share', label: 'Anteil', type: 'number', sortable: false, render: (r) => (r.total ? null : percent(r.share)) },
            ...(data.hasPrevious ? [{ key: 'previous', label: 'Vorjahr', type: 'money' as const, wide: true, sortable: false }] : []),
            { key: 'amount', label: 'Betrag', type: 'money', sortable: false },
          ]}
        />
      </Card>
      <p className="text-sm text-muted">Beträge ohne Umsatzsteuer. Zugeordnet wird nach Buchungstext oder Konto, siehe <Link className="text-accent" href={`${branch(range.clientId, 'health', 'auswertung')}&teil=zuordnung`}>Zuordnung</Link>.</p>
      {shown && <Lines row={shown} settings={settings} onClose={() => setShown(null)} />}
    </>
  )
}

/** Bookings of one kind; the open ones can get a rule right here. */
function Lines({ row, settings, onClose }: { row: Row; settings: HealthSettings; onClose: () => void }) {
  const range = useRange()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.healthIncomeLines.use({ clientId: range.clientId, from: range.from, to: range.to, kind: row.kind })
  const save = api.industry.healthSaveRule.useMutation({ success: 'Regel gespeichert' })
  const kinds = incomeKindIds.map((value) => ({ value, label: kindLabel(value, settings.house) }))
  const rule = (l: NonNullable<typeof data>[number], kind: IncomeKindId) => save.mutate({ clientId: range.clientId, account: l.text ? null : l.account, text: l.text?.slice(0, 60) || null, kind })
  return (
    <Sheet open size="lg" title={row.label} hint={row.kind === null && mayWrite ? 'Die Wahl gilt für alle Buchungen mit demselben Text.' : `${row.count} Buchungen`} onClose={onClose}>
      <div className="-mx-3">
        <Table
          rows={data} rowKey={(l) => `${l.entryId}:${l.account}`} empty={<Empty title="Alles zugeordnet" />}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 96 },
            { key: 'text', label: 'Text', render: (l) => <span className="block py-1">{l.text || 'Ohne Text'}<span className="block text-sm text-muted">{l.account} {l.name}</span></span> },
            ...(row.kind === null && mayWrite ? [{ key: 'kind', label: 'Art', sortable: false, render: (l: NonNullable<typeof data>[number]) => <Select aria-label="Art der Einnahme" value={null} onChange={(kind: IncomeKindId) => kind && rule(l, kind)} options={kinds} /> }] : []),
            { key: 'amount', label: 'Betrag', type: 'money', render: (l) => <Money cents={l.amount} /> },
          ]}
        />
      </div>
    </Sheet>
  )
}
