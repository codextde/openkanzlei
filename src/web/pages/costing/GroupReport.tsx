import { ArrowRightLeft, FileText, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatCents } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, cx, Details, Dialog, Empty, Field, Fields, Form, Menu, Money, MoneyInput, Segmented, Select, Spacer, Spinner, Table, TextInput, Toolbar, toast } from '../../kit/index.ts'
import { GroupNotes, NoteTable } from './GroupNotes.tsx'
import { GroupSegments } from './GroupSegments.tsx'
import { Dense, sumRow } from './shared.tsx'

type Report = Out<'costing', 'groupReport'>
type Part = 'cash' | 'equity' | 'assets' | 'segments' | 'anhang' | 'lage'
const partNames: Record<Part, string> = { cash: 'Kapitalflussrechnung', equity: 'Eigenkapitalspiegel', assets: 'Anlagenspiegel', segments: 'Segmentbericht', anhang: 'Konzernanhang', lage: 'Konzernlagebericht' }

/** Everything that belongs to group accounts besides balance sheet and income statement, and the one document for all of it. */
export function GroupReport({ id, end }: { id: number; end: string }) {
  const [part, setPart] = useState<Part>('cash')
  const { data, error } = api.costing.groupReport.use({ id, end })
  if (error) return <Callout tone="bad">{error.message}</Callout>
  if (!data) return <Spinner />
  const open = data.checks.filter((c) => !c.ok)
  const pdf = `/api/consolidation/${id}/report?end=${end}`
  return (
    <>
      <Toolbar>
        <div className="max-lg:hidden"><Segmented label="Teil" value={part} onChange={setPart} items={(Object.keys(partNames) as Part[]).map((value) => ({ value, label: partNames[value] }))} /></div>
        <div className="lg:hidden w-52"><Select aria-label="Teil" value={part} onChange={setPart} options={partNames} /></div>
        <Spacer />
        <Menu
          trigger={(p) => <Button look="primary" icon={FileText} {...p}>Konzernabschluss als PDF</Button>}
          items={[{ label: 'Entwurf mit Abstimmung', href: pdf }, data.problem ? { label: 'Endfassung', onSelect: () => toast(data.problem!, 'bad') } : { label: 'Endfassung', href: `${pdf}&final=1` }]}
        />
      </Toolbar>
      <Checks data={data} open={open} />
      {part === 'cash' && <CashFlow id={id} data={data} />}
      {part === 'equity' && <Equity id={id} data={data} />}
      {part === 'assets' && <Card title={`Entwicklung des Anlagevermögens zum ${formatDate(end)}`}>{data.assets.rows!.length > 1 ? <NoteTable table={data.assets} /> : <Empty title="Kein Anlagevermögen">Der Anlagenspiegel entsteht aus den Anlagenverzeichnissen der Unternehmen und der Kapitalkonsolidierung.</Empty>}</Card>}
      {part === 'segments' && <GroupSegments id={id} segments={data.segments} />}
      {(part === 'anhang' || part === 'lage') && <GroupNotes key={part} id={id} end={end} paper={part} />}
    </>
  )
}

function Checks({ data, open }: { data: Report; open: Report['checks'] }) {
  const gaps = data.missing.anhang + data.missing.lage
  return (
    <Card>
      <div className="grid gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={open.length ? 'warn' : 'good'}>{open.length ? `${data.checks.length - open.length} von ${data.checks.length} Prüfungen stimmen` : 'Alle Teile stimmen überein'}</Badge>
          {gaps > 0 && <span className="text-muted">Es fehlen noch {data.missing.anhang} Angaben im Konzernanhang und {data.missing.lage} im Konzernlagebericht.</span>}
        </div>
        {open.map((c) => <p key={c.id} className="max-w-[95ch]"><b className="font-semibold">{c.label}:</b> {c.detail}</p>)}
        <Details label="Was geprüft ist"><ul className="grid gap-1.5">{data.checks.filter((c) => c.ok).map((c) => <li key={c.id}><b className="font-semibold">{c.label}:</b> <span className="text-muted">{c.detail}</span></li>)}</ul></Details>
      </div>
    </Card>
  )
}

function CashFlow({ id, data }: { id: number; data: Report }) {
  const mayWrite = useCan('abschluss:write')
  const [moving, setMoving] = useState(false)
  const label = (line: string) => data.cashLines.find((l) => l.id === line)?.label ?? line
  return (
    <>
      <Card flush className="overflow-hidden" title="Kapitalflussrechnung nach DRS 21, indirekte Methode" actions={mayWrite && <Button size="sm" icon={ArrowRightLeft} onClick={() => setMoving(true)}>Umgliedern</Button>}>
        <Table
          rows={data.cash} rowKey={(r) => r.id} rowClass={(r) => (r.sum ? sumRow : undefined)}
          columns={[
            { key: 'label', label: 'Zeile', sortable: false, render: (r) => <span className={cx('block whitespace-normal py-1', !r.sum && r.section !== 'fund' && 'pl-3')}>{r.label}</span> },
            { key: 'amount', label: formatDate(data.end), type: 'money', sortable: false },
            ...(data.previousEnd ? [{ key: 'previous', label: formatDate(data.previousEnd), type: 'money' as const, sortable: false, wide: true, render: (r: Report['cash'][number]) => <Money cents={r.previous} className="text-muted" /> }] : []),
          ]}
        />
        <p className="px-4 py-3 text-muted max-w-[95ch]">Abgeleitet aus der Konzernbilanz beider Jahre. Zahlungen für Steuern und Zinsen sind Aufwand abzüglich dessen, was noch in Rückstellungen und latenten Steuern steht. Ist etwas nur gebucht und noch nicht bezahlt, gliedern Sie den Betrag um.</p>
      </Card>
      <Moves id={id} end={data.end} kind="cash" moves={data.cashMoves.map((m) => ({ ...m, from: label(m.from), to: label(m.to) }))} />
      {moving && <CashMoveForm id={id} data={data} onClose={() => setMoving(false)} />}
    </>
  )
}

function Equity({ id, data }: { id: number; data: Report }) {
  const mayWrite = useCan('abschluss:write')
  const [moving, setMoving] = useState(false)
  const label = (line: string) => data.equityLines.find((l) => l.id === line)?.label ?? line
  const column = (c: string) => data.equityColumns.find((x) => x.id === c)?.label ?? c
  return (
    <>
      <Card flush className="overflow-hidden" title="Eigenkapitalspiegel nach DRS 22" actions={mayWrite && <Button size="sm" icon={ArrowRightLeft} onClick={() => setMoving(true)}>Umgliedern</Button>}>
        <EquityTable table={data.equity} />
        <p className="px-4 py-3 text-muted max-w-[95ch]">Was aus dem Gewinnvortrag abfließt, gilt als Ausschüttung, was in die Rücklagen geht, als Einstellung. Andere Gründe tragen Sie über „Umgliedern“ ein.</p>
      </Card>
      {data.previousEquity && <Details label="Eigenkapitalspiegel des Vorjahres"><Card flush className="overflow-hidden"><EquityTable table={data.previousEquity} /></Card></Details>}
      <Moves id={id} end={data.end} kind="equity" moves={data.equityMoves.map((m) => ({ ...m, from: `${column(m.column)}, ${label(m.from)}`, to: label(m.to) }))} />
      {moving && <EquityMoveForm id={id} data={data} onClose={() => setMoving(false)} />}
    </>
  )
}
function EquityTable({ table }: { table: Report['equity'] }) {
  type Row = Report['equity']['rows'][number]
  return (
    <Dense>
      <Table<Row>
        rows={table.rows} rowKey={(r) => r.id} rowClass={(r) => (r.id === 'opening' || r.id === 'closing' ? sumRow : undefined)}
        columns={[
          { key: 'label', label: 'In Euro', sortable: false },
          ...table.columns.map((c) => ({
            key: c.id, type: 'number' as const, sortable: false, label: <span className="block whitespace-normal min-w-[84px] py-1">{c.side === 'minority' && <span className="block text-faint">Andere</span>}{c.label}</span>,
            render: (r: Row) => <span className={cx('tabular-nums whitespace-nowrap', c.total && 'font-semibold', r.values[c.id] === 0 && 'text-faint')}>{r.values[c.id] === 0 ? '–' : formatCents(r.values[c.id]!)}</span>,
          })),
        ]}
      />
    </Dense>
  )
}

function Moves({ id, end, kind, moves }: { id: number; end: string; kind: 'cash' | 'equity'; moves: { from: string; to: string; amount: number; text: string }[] }) {
  const mayWrite = useCan('abschluss:write')
  const remove = api.costing.removeGroupMove.useMutation({ success: 'Umgliederung gelöscht' })
  if (moves.length === 0) return null
  return (
    <Card flush className="overflow-hidden" title="Umgliederungen">
      <Table
        rows={moves.map((m, index) => ({ ...m, index }))} rowKey={(m) => m.index}
        columns={[
          { key: 'text', label: 'Grund' }, { key: 'from', label: 'Von', wide: true, render: (m) => <span className="whitespace-normal">{m.from}</span> }, { key: 'to', label: 'Nach', wide: true, render: (m) => <span className="whitespace-normal">{m.to}</span> }, { key: 'amount', label: 'Betrag', type: 'money' },
          { key: 'act', label: '', width: 60, sortable: false, render: (m) => mayWrite && <Button size="sm" look="quiet" icon={Trash2} aria-label="Umgliederung löschen" onClick={() => remove.mutate({ id, end, kind, index: m.index })} /> },
        ]}
      />
    </Card>
  )
}

const footer = (form: string, busy: boolean, ready: boolean, onClose: () => void) => <><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form={form} busy={busy} disabled={!ready}>Speichern</Button></>

function CashMoveForm({ id, data, onClose }: { id: number; data: Report; onClose: () => void }) {
  type Line = Report['cashLines'][number]['id']
  const [form, setForm] = useState({ from: 'liabilities' as Line, to: 'dividendsParent' as Line, amount: null as number | null, text: '' })
  const save = api.costing.saveCashMove.useMutation({ success: 'Umgliederung gespeichert', onSuccess: onClose })
  const options = data.cashLines.map((l) => ({ value: l.id, label: l.label }))
  return (
    <Dialog open title="Betrag umgliedern" hint="Die eine Zeile sinkt um den Betrag, die andere steigt. Der Finanzmittelfonds bleibt gleich." onClose={onClose} footer={footer('cashMove', save.isPending, Boolean(form.amount && form.text.trim().length > 1), onClose)}>
      <Form id="cashMove" onSubmit={() => form.amount && save.mutate({ id, end: data.end, from: form.from, to: form.to, amount: form.amount, text: form.text })}>
        <Fields columns={1}>
          <Field label="Weg aus der Zeile"><Select value={form.from} onChange={(from) => setForm({ ...form, from })} options={options} /></Field>
          <Field label="Hin zur Zeile"><Select value={form.to} onChange={(to) => setForm({ ...form, to })} options={options} /></Field>
          <Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => setForm({ ...form, amount })} /></Field>
          <Field label="Grund"><TextInput value={form.text} onChange={(text) => setForm({ ...form, text })} placeholder="Zum Beispiel: Ausschüttung noch nicht bezahlt" /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

function EquityMoveForm({ id, data, onClose }: { id: number; data: Report; onClose: () => void }) {
  type Line = Report['equityLines'][number]['id']
  const [form, setForm] = useState({ column: 'retained' as Report['equityColumns'][number]['id'], from: 'other' as Line, to: 'dividends' as Line, amount: null as number | null, text: '' })
  const save = api.costing.saveEquityMove.useMutation({ success: 'Umgliederung gespeichert', onSuccess: onClose })
  const options = data.equityLines.map((l) => ({ value: l.id, label: l.label }))
  return (
    <Dialog open title="Betrag umgliedern" hint="Innerhalb einer Spalte von einer Zeile in eine andere" onClose={onClose} footer={footer('equityMove', save.isPending, Boolean(form.amount && form.text.trim().length > 1), onClose)}>
      <Form id="equityMove" onSubmit={() => form.amount && save.mutate({ id, end: data.end, column: form.column, from: form.from, to: form.to, amount: form.amount, text: form.text })}>
        <Fields columns={1}>
          <Field label="Spalte"><Select value={form.column} onChange={(column) => setForm({ ...form, column })} options={data.equityColumns.map((c) => ({ value: c.id, label: c.label }))} /></Field>
          <Field label="Weg aus der Zeile"><Select value={form.from} onChange={(from) => setForm({ ...form, from })} options={options} /></Field>
          <Field label="Hin zur Zeile"><Select value={form.to} onChange={(to) => setForm({ ...form, to })} options={options} /></Field>
          <Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => setForm({ ...form, amount })} /></Field>
          <Field label="Grund"><TextInput value={form.text} onChange={(text) => setForm({ ...form, text })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
