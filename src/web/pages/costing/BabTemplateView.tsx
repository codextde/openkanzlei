import { useState } from 'react'
import { formatCents } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, usePeriod } from '../../context.tsx'
import { Badge, Button, Callout, Card, cx, Empty, Sheet, Table } from '../../kit/index.ts'
import { CenterSheet } from './CenterSheet.tsx'
import { Dense, percent, sumRow, useRange, Whole } from './shared.tsx'

type Data = Out<'costing', 'templateBab'>
interface Row {
  id: string
  label: string
  kind: 'cost' | 'account' | 'sum' | 'other'
  values: Record<string, number>
  open: number
  total: number
  account?: string
}
interface Place {
  column: string
  account?: string
}

/** The overhead sheet in the client's own form. */
export function TemplateView({ data, accounts, onAllocate }: { data: Data; accounts: boolean; onAllocate: () => void }) {
  const [place, setPlace] = useState<Place | null>(null)
  const [center, setCenter] = useState<string | null>(null)
  const open = (column: string) => {
    const members = data.columns.find((c) => c.id === column)?.members ?? []
    if (members.length === 1) setCenter(members[0]!.nr)
    else setPlace({ column })
  }
  return (
    <>
      {!data.own && data.monthsWithRun < data.months && <Callout tone="warn" title={data.monthsWithRun === 0 ? 'Für diesen Zeitraum ist noch nichts umgelegt' : `Umgelegt sind ${data.monthsWithRun} von ${data.months} Monaten`} actions={<Button onClick={onAllocate}>Zu den Umlagen</Button>}>Diese Vorlage zeigt die monatlichen Umlageläufe.</Callout>}
      {data.problems.length > 0 && <Callout tone="warn" title="Eine Umlage der Vorlage geht nicht auf" actions={<Button onClick={onAllocate}>Zu den Schlüsseln</Button>}>{data.problems.join(' ')}</Callout>}
      {data.missing.length > 0 && <Callout>Die Vorlage nennt Kostenstellen, die es hier nicht gibt: {data.missing.join(', ')}. Legen Sie sie an, oder nehmen Sie sie aus der Vorlage.</Callout>}
      <Grid data={data} accounts={accounts} onColumn={open} onCell={setPlace} />
      {data.own && <p className="text-muted text-sm">Die Umlagen rechnet diese Vorlage selbst, über den ganzen Zeitraum. Gebucht wird dabei nichts.</p>}
      {place && <Entries data={data} place={place} onClose={() => setPlace(null)} onCenter={setCenter} />}
      {center && <CenterSheet dimension={1} nr={center} onClose={() => setCenter(null)} />}
    </>
  )
}

function Grid({ data, accounts, onColumn, onCell }: { data: Data; accounts: boolean; onColumn: (id: string) => void; onCell: (place: Place) => void }) {
  const rows: Row[] = [
    ...data.rows.flatMap((r): Row[] => [r, ...(accounts ? r.accounts.filter((a) => a.total !== 0).map((a): Row => ({ ...a, id: `a${a.id}`, label: `${a.id} ${a.label}`, kind: 'account', account: a.id })) : [])]),
    { ...data.primary, kind: 'sum' },
    ...data.allocations.map((a): Row => ({ ...a, id: `u${a.id}`, kind: 'other' })),
    ...(data.allocations.length ? [{ ...data.final, kind: 'sum' as const }] : []),
    { ...data.direct.wages, kind: 'other', label: 'Einzelkosten: Fertigungslöhne' },
    ...(data.direct.other.total ? [{ ...data.direct.other, kind: 'other' as const, label: 'Einzelkosten: übrige' }] : []),
  ]
  const cell = (r: Row, column: string, cents: number) => (r.account && cents ? <button type="button" className="hover:text-accent" onClick={() => onCell({ column, account: r.account })}><Whole cents={cents} /></button> : <Whole cents={cents} />)
  return (
    <Card flush className="overflow-hidden">
      <Dense>
        <Table<Row>
          rows={rows} rowKey={(r) => r.id} rowClass={(r) => (r.kind === 'sum' ? sumRow : r.kind === 'account' ? 'text-muted' : undefined)}
          columns={[
            { key: 'label', label: 'Gemeinkosten in Euro', sortable: false, render: (r) => <span className={cx('block max-w-[250px] truncate', r.kind === 'account' && 'pl-3')} title={r.label}>{r.label}</span> },
            ...data.columns.map((c) => ({
              key: c.id, type: 'number' as const, sortable: false,
              label: <button type="button" className="text-right font-medium hover:text-accent" onClick={() => onColumn(c.id)}>{c.label}<span className="block max-w-[160px] truncate font-normal text-faint">{c.members.map((m) => m.nr).join(', ') || 'nicht angelegt'}</span></button>,
              render: (r: Row) => cell(r, c.id, r.values[c.id] ?? 0),
            })),
            { key: 'open', label: 'Ohne Kostenstelle', type: 'number', sortable: false, render: (r) => <span className={r.open ? 'text-warn' : ''}>{cell(r, 'open', r.open)}</span> },
            { key: 'total', label: 'Gesamt', type: 'number', sortable: false, render: (r) => <b><Whole cents={r.total} /></b> },
          ]}
        />
      </Dense>
    </Card>
  )
}

function Entries({ data, place, onClose, onCenter }: { data: Data; place: Place; onClose: () => void; onCenter: (nr: string) => void }) {
  const range = useRange()
  const period = usePeriod()
  const { data: entries } = api.costing.templateEntries.use({ ...range, template: data.id, ...place })
  const column = data.columns.find((c) => c.id === place.column)
  return (
    <Sheet open size="lg" onClose={onClose} title={column?.label ?? 'Ohne Kostenstelle'} hint={`${place.account ? `Konto ${place.account}, ` : 'Gemeinkosten, '}${period.label}`}>
      {column && column.members.length > 0 && <div className="flex flex-wrap gap-2 pb-3">{column.members.map((m) => <Button key={m.nr} size="sm" onClick={() => onCenter(m.nr)}>{m.nr} {m.name}</Button>)}</div>}
      <div className="-mx-3">
        <Table
          rows={entries} rowKey={(e) => `${e.id}-${e.account}-${e.cost}-${e.amount}`} height="calc(100dvh - 190px)" empty={<Empty title="Keine Buchungen in diesem Zeitraum" />}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 100 },
            { key: 'text', label: 'Text', render: (e) => <span className="flex items-baseline gap-2"><span className="block max-w-[230px] max-md:max-w-[105px] truncate" title={e.text ?? undefined}>{e.text ?? e.accountName}</span>{e.share !== null && <span className="max-md:hidden"><Badge>{percent(e.share)}</Badge></span>}<span className="text-faint text-sm">{e.cost}</span></span> },
            { key: 'account', label: 'Konto', wide: true, render: (e) => <span title={e.accountName}>{e.account}</span> },
            { key: 'doc1', label: 'Beleg', wide: true },
            { key: 'amount', label: 'Betrag', type: 'money', total: true },
          ]}
        />
      </div>
    </Sheet>
  )
}

export function TemplateRates({ data }: { data: Data }) {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const settings = api.costing.settings.use({ clientId })
  const save = api.costing.saveSettings.useMutation({ success: 'Sätze für Kalkulation und Projekte übernommen' })
  const usable = data.rates.filter((r) => r.use && r.rate !== null)
  const take = () => settings.data && save.mutate({ clientId, ...settings.data, rates: { ...settings.data.rates, ...Object.fromEntries(usable.map((r) => [r.use!, r.rate!])) } })
  const rest = data.unrated ? [{ id: 'rest', label: 'In keinem Satz', overhead: data.unrated, onLabel: '', base: null, quantity: null, unit: null, rate: null, unitCost: null }] : []
  return (
    <Card title="Zuschlagssätze" flush className="overflow-hidden" actions={mayWrite && usable.length > 0 && <Button size="sm" disabled={!settings.data} busy={save.isPending} onClick={take}>Für Kalkulation übernehmen</Button>}>
      {data.rates.length === 0 ? <Empty title="Kein Satz in dieser Vorlage">Tragen Sie in der Vorlage ein, welche Spalten auf welche Basis gerechnet werden.</Empty> : (
        <Table
          rows={[...data.rates, ...rest]} rowKey={(r) => r.id} rowClass={(r) => (r.id === 'rest' ? 'text-muted' : undefined)}
          columns={[
            { key: 'label', label: 'Gemeinkosten', sortable: false, render: (r) => <span className="whitespace-nowrap">{r.label} {r.onLabel && <span className="text-muted max-md:hidden">auf {r.onLabel}</span>}</span> },
            { key: 'overhead', label: 'Betrag', type: 'number', sortable: false, render: (r) => <Whole cents={r.overhead} /> },
            { key: 'base', label: 'Basis', type: 'number', sortable: false, render: (r) => (r.quantity !== null ? <span className="text-muted whitespace-nowrap">{r.quantity.toLocaleString('de-DE')} {r.unit}</span> : <Whole cents={r.base} muted />) },
            { key: 'rate', label: 'Satz', type: 'number', sortable: false, render: (r) => (r.id === 'rest' ? null : <b className="whitespace-nowrap">{r.unitCost !== null ? `${formatCents(r.unitCost)} € je ${r.unit ?? 'Einheit'}` : percent(r.rate, 2)}</b>) },
          ]}
        />
      )}
    </Card>
  )
}
