import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { bwaRow, costRows } from '~/core/costing/bwa.ts'
import { formatDate } from '~/core/dates.ts'
import { allocate, formatCents, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, usePeriod } from '../../context.tsx'
import { Badge, Button, Chart, Empty, Facts, MoneyInput, Sheet, Spinner, Table, Tabs } from '../../kit/index.ts'
import { CenterForm } from './CenterForm.tsx'
import { KeysDialog } from './KeysDialog.tsx'
import { Deviation, percent, RangeExport, sumRow, useRange } from './shared.tsx'

type Data = Out<'costing', 'sheet'>

/** Kostenstellenblatt or the sheet of a cost unit: figures, entries, plan. */
export function CenterSheet({ dimension, nr, onClose, account: initial }: { dimension: 1 | 2; nr: string; onClose: () => void; account?: string }) {
  const range = useRange()
  const period = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [tab, setTab] = useState<'figures' | 'entries' | 'plan'>(initial ? 'entries' : 'figures')
  const [account, setAccount] = useState<string | undefined>(initial)
  const [editing, setEditing] = useState(false)
  const [moving, setMoving] = useState<Out<'costing', 'sheetEntries'>[number] | null>(null)
  const { data } = api.costing.sheet.use({ ...range, dimension, nr })
  const entries = api.costing.sheetEntries.use(tab === 'entries' && { ...range, dimension, nr, account })
  const list = api.costing.centers.use({ clientId: range.clientId, dimension })
  const own = list.data?.find((c) => c.nr === nr)
  if (!data) return <Sheet open size="lg" onClose={onClose} title={nr}><Spinner /></Sheet>
  const allocated = sum(data.allocations.map((a) => a.amount))
  const lines = [
    ...data.output, ...(data.output.length ? [data.outputTotal] : []), ...data.cost, data.costTotal,
    ...data.allocations.map((a) => ({ id: a.label, label: a.label, kind: 'row' as const, actual: a.amount, plan: null, before: 0 })),
    ...(data.output.length || data.allocations.length ? [{ id: 'end', label: data.output.length ? 'Ergebnis' : 'Kosten nach Umlage', kind: 'sum' as const, actual: data.output.length ? data.outputTotal.actual - data.costTotal.actual : data.costTotal.actual + allocated, plan: null, before: data.output.length ? data.outputTotal.before - data.costTotal.before : 0 }] : []),
  ]
  const output = new Set([...data.output, data.outputTotal].map((r) => r.id))
  return (
    <Sheet
      open size="lg" onClose={onClose} title={<>{nr} {data.center.name}</>} hint={`${period.label}${data.members.length > 1 ? `, mit ${data.members.filter((m) => m !== nr).join(', ')}` : ''}`}
      footer={<><RangeExport report="blatt" params={{ dimension, nr }} />{mayWrite && own && <Button icon={Pencil} onClick={() => setEditing(true)}>Stammdaten</Button>}</>}
    >
      <Tabs value={tab} onChange={setTab} items={[{ value: 'figures', label: dimension === 1 ? 'Kostenstellenblatt' : 'Auswertung' }, { value: 'entries', label: 'Buchungen' }, { value: 'plan', label: `Plan ${period.year.name}` }]} />
      <div className="pt-4">
        {tab === 'figures' && (
          <div className="grid gap-5">
            {own && <Facts columns={2} items={dimension === 1 ? [['Verantwortlich', own.responsible], ['Art', own.type], ['Fläche', own.space && `${own.space.toLocaleString('de-DE')} m²`], ['Mitarbeiter', own.staff?.toLocaleString('de-DE')]] : [['Kunde', own.partner], ['Stand', own.status], ['Geplanter Erlös', own.planRevenue && formatCents(own.planRevenue)], ['Geplante Kosten', own.planCost && formatCents(own.planCost)]]} />}
            <div className="-mx-3">
              <Table
                rows={lines} rowKey={(r) => r.id}
                rowClass={(r) => (r.kind === 'sum' ? sumRow : r.kind === 'row' ? 'font-medium' : 'text-muted')}
                columns={[
                  { key: 'label', label: 'Kostenart', sortable: false, render: (r) => (r.kind === 'account' ? <button type="button" className="pl-4 text-left hover:text-accent" onClick={() => (setAccount(r.id), setTab('entries'))}>{r.id} {r.label}</button> : r.label) },
                  { key: 'actual', label: 'Ist', type: 'money', sortable: false },
                  { key: 'plan', label: 'Plan', type: 'money', sortable: false, wide: true, value: (r) => r.plan || null },
                  { key: 'deviation', label: 'Abweichung', type: 'money', sortable: false, wide: true, render: (r) => (r.plan ? <Deviation actual={r.actual} plan={r.plan} cost={!output.has(r.id)} /> : null) },
                  { key: 'before', label: 'Vorjahr', type: 'money', sortable: false, className: 'text-muted' },
                ]}
              />
            </div>
            <div>
              <h3 className="font-semibold mb-2">Kosten je Monat</h3>
              <Chart height={180} labels={data.months.map((m) => m.month.slice(5))} series={[{ label: 'Ist', values: data.months.map((m) => m.actual) }, ...(data.months.some((m) => m.plan) ? [{ label: 'Plan', values: data.months.map((m) => m.plan) }] : [])]} />
            </div>
          </div>
        )}
        {tab === 'entries' && (
          <>
            {account && <div className="mb-3 flex items-center gap-2 text-muted">Nur Konto {account}<Button size="sm" onClick={() => setAccount(undefined)}>Alle Buchungen</Button></div>}
            <div className="-mx-3">
              <Table
                rows={entries.data} rowKey={(e) => `${e.id}-${e.account}-${e.cost}-${e.amount}`} height="calc(100dvh - 250px)" onRow={mayWrite ? setMoving : undefined}
                empty={<Empty title="Keine Buchungen in diesem Zeitraum" />}
                columns={[
                  { key: 'date', label: 'Datum', type: 'date', width: 100 },
                  { key: 'text', label: 'Text', render: (e) => <span className="flex items-baseline gap-2"><span className="block max-w-[290px] max-md:max-w-[130px] truncate" title={e.text ?? undefined}>{e.text ?? e.accountName}</span>{e.share !== null && <Badge>{percent(e.share)}</Badge>}{data.members.length > 1 && <span className="text-faint text-sm">{e.cost}</span>}</span> },
                  { key: 'account', label: 'Konto', wide: true, render: (e) => <span title={e.accountName}>{e.account}</span> },
                  { key: 'doc1', label: 'Beleg', wide: true },
                  { key: 'amount', label: 'Betrag', type: 'money', total: true },
                ]}
              />
            </div>
          </>
        )}
        {tab === 'plan' && <CenterPlan key={`${nr}-${range.fiscalYearId}`} dimension={dimension} nr={nr} data={data} />}
      </div>
      {editing && own && <CenterForm dimension={dimension} center={own} onClose={() => setEditing(false)} onRemoved={onClose} />}
      {moving && <KeysDialog dimension={dimension} entries={[moving.id]} title="Zuordnung ändern" hint={`${moving.text ?? moving.accountName}, ${formatDate(moving.date)}`} onClose={() => setMoving(null)} onDone={() => setMoving(null)} />}
    </Sheet>
  )
}

/** Yearly plan per cost type, spread evenly, or in the rhythm it had when a figure per month exists. */
function CenterPlan({ dimension, nr, data }: { dimension: 1 | 2; nr: string; data: Data }) {
  const { clientId, fiscalYearId } = useRange()
  const mayWrite = useCan('rewe:write')
  const length = data.months.length
  const rows = dimension === 1 ? costRows.filter((r) => r !== 'material') : costRows
  const [plan, setPlan] = useState<Record<string, number[]>>(data.planRows)
  const save = api.costing.savePlan.useMutation({ success: 'Plan gespeichert' })
  const total = (id: string) => sum(plan[id] ?? [])
  const setYear = (id: string, amount: number | null) => setPlan({ ...plan, [id]: allocate(amount ?? 0, total(id) > 0 ? plan[id]! : Array(length).fill(1)) })
  return (
    <div className="max-w-[520px]">
      <table className="grid-table">
        <thead><tr><th>Kostenart</th><th className="text-right!">Plan im Jahr</th></tr></thead>
        <tbody>
          {rows.map((id) => (
            <tr key={id}>
              <td>{bwaRow(id)!.label}</td>
              <td className="w-44 py-0.5!"><MoneyInput aria-label={bwaRow(id)!.label} disabled={!mayWrite} value={total(id) || null} onChange={(v) => setYear(id, v)} /></td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td>Summe</td><td className="text-right pr-5!">{formatCents(sum(rows.map(total)))}</td></tr></tfoot>
      </table>
      {mayWrite && <div className="flex justify-end mt-4"><Button look="primary" busy={save.isPending} onClick={() => save.mutate({ clientId, fiscalYearId, dimension, nr, rows: plan })}>Plan speichern</Button></div>}
    </div>
  )
}
