import { ClipboardList, Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Badge, Button, Callout, Card, Dialog, Empty, Field, Fields, Form, Menu, Money, MoneyInput, NumberInput, Select, Spacer, Spinner, Table, TextInput, Toolbar } from '../../../kit/index.ts'
import { EditFooter, Notices, num, Tools, useYear } from './shared.tsx'

type View = Out<'industry', 'farmStock'>
type Row = View['rows'][number]
type Kind = View['kinds'][number]

export default function Stock() {
  const { clientId, fiscalYearId, year } = useYear()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.farmStock.use({ clientId, fiscalYearId })
  const [row, setRow] = useState<Row | Kind['kind'] | null>(null)
  const take = api.industry.farmStockFrom.useMutation({ success: 'Positionen übernommen' })
  const book = api.industry.farmBookStock.useMutation({ success: 'Bestandsveränderung gebucht' })
  if (!data) return <Spinner />
  const edit = mayWrite && !data.closed
  const from = (source: 'herds' | 'lastYear') => take.mutate({ clientId, fiscalYearId, source })
  const add = edit && <Button look="primary" icon={Plus} onClick={() => setRow('animals')}>Position anlegen</Button>
  const menu = edit && <Menu trigger={(p) => <Button busy={take.isPending} {...p}>Übernehmen</Button>} items={[{ label: 'Tiere aus dem Register', onSelect: () => from('herds') }, { label: 'Positionen des Vorjahres', onSelect: () => from('lastYear') }]} />
  const shown = data.kinds.filter((k) => k.waived || k.booked !== 0 || data.rows.some((r) => r.kind === k.kind))
  const empty = data.rows.length === 0 && data.kinds.every((k) => k.booked === 0)
  return (
    <>
      <Toolbar><p className="text-muted">Bestand am {formatDate(data.day)}</p><Spacer /><Tools report="inventar" />{!empty && menu}{!empty && add}</Toolbar>
      <Notices tab="inventur" />
      {!data.books && <Callout title="Nur zur Information">Der Mandant ermittelt den Gewinn mit der Einnahmenüberschussrechnung. Bestände werden dort nicht gebucht. Die Liste hilft beim Wechsel zur Bilanz und bei der Versicherung.</Callout>}
      {empty ? (
        <Card><Empty icon={ClipboardList} title={`Noch keine Inventur ${year.name}`} action={<>{menu}{add}</>}>Übernehmen Sie die Tiere aus dem Register oder die Positionen des Vorjahres und prüfen Sie dann Mengen und Werte.</Empty></Card>
      ) : shown.map((k) => (
        <Card key={k.kind} flush title={k.label} actions={<State kind={k} books={data.books} mayBook={edit} busy={book.isPending} onBook={() => book.mutate({ clientId, fiscalYearId, kind: k.kind })} />}>
          {k.waived ? <p className="px-4 pb-4 text-muted">Auf die Bewertung wird für den ganzen Betrieb verzichtet (R 14 Abs. 3 EStR). Das lässt sich in den Einstellungen ändern.</p> : (
            <Table<Row>
              rows={data.rows.filter((r) => r.kind === k.kind)} rowKey={(r) => r.id} onRow={edit ? setRow : undefined}
              empty={<p className="px-4 pb-4 text-muted">Keine Positionen. Beim Buchen wird das Konto auf null gestellt.</p>}
              columns={[
                { key: 'name', label: 'Position', total: 'Summe' },
                { key: 'quantity', label: 'Menge', type: 'number', render: (r) => `${num(r.quantity, 3)} ${r.unit}` },
                { key: 'value', label: 'Wert je Einheit', type: 'money', wide: true },
                { key: 'total', label: 'Wert', type: 'money', total: <Money cents={k.total} /> },
              ]}
            />
          )}
        </Card>
      ))}
      {row && <RowDialog data={data} row={typeof row === 'string' ? null : row} kind={typeof row === 'string' ? row : row.kind} onClose={() => setRow(null)} />}
    </>
  )
}

function State({ kind: k, books, mayBook, busy, onBook }: { kind: Kind; books: boolean; mayBook: boolean; busy: boolean; onBook: () => void }) {
  if (!books) return null
  if (k.open === 0) return k.total !== 0 || k.booked !== 0 ? <Badge tone="good">Gebucht auf {k.account}</Badge> : null
  return (
    <>
      <span className="text-sm text-muted max-sm:hidden">Konto {k.account}: {formatEuro(k.booked)}</span>
      {mayBook && <Button size="sm" busy={busy} onClick={onBook}>{k.open > 0 ? '+' : '−'}{formatEuro(Math.abs(k.open))} buchen</Button>}
    </>
  )
}

function RowDialog({ data, row, kind, onClose }: { data: View; row: Row | null; kind: Kind['kind']; onClose: () => void }) {
  const { clientId, fiscalYearId } = useYear()
  const [f, setF] = useState({ kind, name: row?.name ?? '', quantity: row?.quantity ?? null as number | null, unit: row?.unit ?? 'Stück', value: row?.value ?? null as number | null })
  const set = (change: Partial<typeof f>) => setF({ ...f, ...change })
  const save = api.industry.farmSaveStock.useMutation({ success: 'Position gespeichert', onSuccess: onClose })
  const remove = api.industry.farmRemoveStock.useMutation({ success: 'Position gelöscht', onSuccess: onClose })
  const total = Math.round((f.quantity ?? 0) * (f.value ?? 0))
  const units = { animals: 'Stück', field: 'ha', goods: 't' }
  return (
    <Dialog open title={row ? row.name : 'Neue Position'} onClose={onClose} footer={<EditFooter form="farm-stock" busy={save.isPending} onClose={onClose} what="Position" onDelete={row ? () => remove.mutate({ clientId, id: row.id }) : undefined} />}>
      <Form id="farm-stock" className="grid gap-4" onSubmit={() => save.mutate({ clientId, fiscalYearId, ...(row ? { id: row.id } : {}), row: { ...f, quantity: f.quantity ?? 0, value: f.value ?? 0 } })}>
        <Fields>
          <Field label="Art"><Select value={f.kind} onChange={(next) => set({ kind: next, unit: units[next] })} options={data.kinds.filter((k) => !k.waived).map((k) => ({ value: k.kind, label: k.label }))} /></Field>
          {f.kind === 'animals' && (
            <Field label="Richtwert der Finanzverwaltung" hint="Gruppenwert, BMF vom 14.11.2001">
              <Select value="" empty="Wert übernehmen" onChange={(key) => { const v = data.values.find((x) => x.key === key); if (v) set({ value: v.value, unit: 'Stück', name: f.name || v.label }) }} options={data.values.map((v) => ({ value: v.key, label: `${v.label}: ${formatEuro(v.value)}` }))} />
            </Field>
          )}
        </Fields>
        <Field label="Bezeichnung"><TextInput autoFocus required maxLength={80} value={f.name} onChange={(name) => set({ name })} /></Field>
        <Fields columns={3}>
          <Field label="Menge"><NumberInput required digits={3} value={f.quantity} onChange={(quantity) => set({ quantity })} /></Field>
          <Field label="Einheit"><TextInput required maxLength={12} value={f.unit} onChange={(unit) => set({ unit })} /></Field>
          <Field label="Wert je Einheit"><MoneyInput required value={f.value} onChange={(value) => set({ value })} /></Field>
        </Fields>
        <p className="text-right font-semibold"><Money cents={total} euro /></p>
      </Form>
    </Dialog>
  )
}
