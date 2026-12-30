import { useState } from 'react'
import { Link } from 'wouter'
import { rateNames } from '~/core/audit/series.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { Badge, Callout, Card, Combobox, Empty, Field, NumberInput, Segmented, Spinner, Table } from '../../kit/index.ts'
import { Late, percent } from './shared.tsx'

type Data = Out<'audit', 'structure'>
type Rate = NonNullable<Data['trade']>['rows'][number]

export function StructureTab() {
  const client = useClient()
  const { year } = usePeriod()
  const { data, error } = api.audit.structure.use({ clientId: client.id, fiscalYearId: year.id })
  const [only, setOnly] = useState<'odd' | 'all'>('odd')
  if (error) return <Callout tone="bad">{error.message}</Callout>
  if (!data) return <Spinner />
  const odd = data.rows.filter((r) => r.odd)
  const rows = only === 'odd' ? odd : data.rows
  return (
    <>
      <TradeCard data={data} />
      <Card flush title="Kosten in Prozent der Erlöse" actions={data.before && <Segmented label="Auswahl" value={only} onChange={setOnly} items={[{ value: 'odd', label: `Verändert ${odd.length}` }, { value: 'all', label: `Alle ${data.rows.length}` }]} />}>
        <Table rows={data.before ? rows : data.rows} rowKey={(r) => r.account} empty={<Empty title="Keine großen Verschiebungen">Kein Konto hat seinen Anteil an den Erlösen um mehr als ein Drittel und einen Prozentpunkt verändert.</Empty>} columns={[
          { key: 'account', label: 'Konto', render: (r) => <Link href={`/konten/${r.account}`} className="hover:underline"><span className="text-muted mr-2">{r.account}</span>{r.name}</Link> },
          { key: 'now', label: year.name, type: 'money' },
          { key: 'share', label: 'Anteil', type: 'number', width: 90, render: (r) => percent(r.share) },
          ...(data.before ? [{ key: 'before', label: data.before, type: 'money' as const, wide: true }, { key: 'shareBefore', label: 'Anteil', type: 'number' as const, width: 90, render: (r: (typeof rows)[number]) => percent(r.shareBefore) }] : []),
        ]} />
      </Card>
    </>
  )
}

function TradeCard({ data }: { data: Data }) {
  const client = useClient()
  const mayWrite = useCan('beratung:write')
  const save = api.audit.saveSettings.useMutation()
  const { trade, source } = data
  const state = { below: ['warn', 'Darunter'], inside: ['good', 'Im Rahmen'], above: ['accent', 'Darüber'] } as const
  return (
    <Card title="Vergleich mit den amtlichen Richtsätzen">
      <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)] items-start">
        <div className="grid gap-3.5">
          <Field label="Branche" hint={trade?.suggested ? `Vorschlag nach dem Gewerbe „${client.industry}“` : undefined}>
            <Combobox value={trade?.name ?? ''} disabled={!mayWrite} placeholder="Branche suchen" options={data.trades.map((t) => ({ value: t, label: t }))} onChange={(v) => data.trades.includes(v) && v !== trade?.name && save.mutate({ clientId: client.id, trade: v })} />
          </Field>
          {trade?.makes && <Field label="Anteil der Löhne in der Fertigung" hint="In Prozent. Der Rest zählt zu Verwaltung und Verkauf."><Late<number | null> required value={data.production} onSave={(v) => save.mutate({ clientId: client.id, production: Math.min(100, Math.max(0, v!)) })}>{(f) => <NumberInput digits={0} disabled={!mayWrite} {...f} />}</Late></Field>}
          {trade && <p className="text-sm text-muted">Umsatzklasse: {[trade.rate.from !== undefined && `über ${trade.rate.from.toLocaleString('de-DE')} €`, trade.rate.to !== undefined && `bis ${trade.rate.to.toLocaleString('de-DE')} €`].filter(Boolean).join(' ') || 'alle Größen'}.{data.running && ` Das Jahr ist bis ${data.running} gebucht, Abschlussbuchungen fehlen noch.`}{trade.bosses > 0 && ` Gehälter der Geschäftsführung über ${formatEuro(trade.bosses)} sind herausgerechnet, weil die Sätze für Einzelunternehmen gelten.`}</p>}
        </div>
        {trade ? (
          <div className="-mx-4 lg:mx-0 lg:border lg:border-line lg:rounded-lg">
            <Table rows={trade.rows} rowKey={(r) => r.key} columns={[
              { key: 'key', label: 'Kennzahl', sortable: false, value: (r) => rateNames[r.key] },
              { key: 'own', label: 'Betrieb', type: 'number', sortable: false, width: 84, render: (r) => <span className="font-medium">{percent(r.own)}</span> },
              { key: 'range', label: 'Rahmen', sortable: false, wide: true, render: (r) => <Range row={r} /> },
              { key: 'middle', label: 'Mittel', type: 'number', sortable: false, width: 76, render: (r) => `${r.middle} %` },
              { key: 'state', label: '', width: 100, render: (r) => r.low !== null && <Badge tone={state[r.state][0]}>{state[r.state][1]}</Badge> },
            ]} />
          </div>
        ) : <Empty title="Keine Branche gewählt">Die Sammlung kennt {data.trades.length} Branchen. Praxen, Büros und Dienstleister ohne eigene Sätze lassen sich damit nicht vergleichen.</Empty>}
      </div>
      <p className="text-sm text-muted mt-4">Quelle: <a className="text-accent hover:underline" href={source.url} target="_blank" rel="noreferrer">{source.title}</a>, Schreiben des {source.publisher.replace('Bundesministerium', 'Bundesministeriums')} vom {formatDate(source.date)}. Der Bundesfinanzhof zweifelt daran, dass sich die Sammlung für Schätzungen eignet (Urteil vom 18.06.2025, X R 19/21). Sie zeigt, was eine Betriebsprüfung vermutlich fragen wird.</p>
    </Card>
  )
}

/** The span between lower and upper rate, and where the business stands. */
function Range({ row }: { row: Rate }) {
  if (row.low === null || row.high === null) return <span className="text-faint">nur Mittelsatz</span>
  const start = Math.min(row.low, row.own, 0)
  const end = Math.max(row.high, row.own) * 1.05 || 1
  const at = (v: number) => `${((v - start) / (end - start)) * 100}%`
  return (
    <div className="flex items-center gap-2.5 min-w-[220px]">
      <span className="text-sm text-muted w-14 text-right">{row.low} %</span>
      <div className="relative flex-1 h-1.5 rounded-full bg-sunken" role="img" aria-label={`${percent(row.own)}, Rahmen ${row.low} bis ${row.high} %`}>
        <div className="absolute inset-y-0 rounded-full bg-line-strong" style={{ left: at(row.low), width: `calc(${at(row.high)} - ${at(row.low)})` }} />
        <div className="absolute -top-1 h-3.5 w-[3px] -ml-px rounded-full bg-accent" style={{ left: at(row.own) }} />
      </div>
      <span className="text-sm text-muted w-14">{row.high} %</span>
    </div>
  )
}
