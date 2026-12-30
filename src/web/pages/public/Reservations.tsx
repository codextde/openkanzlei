import { BookmarkCheck, Plus } from 'lucide-react'
import { useState } from 'react'
import { formatEuro } from '~/core/money.ts'
import { under } from '~/core/public/accounts.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { AccountInput, Badge, Button, Card, confirm, DateInput, Empty, Field, Fields, MoneyInput, Select, Spacer, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { FundsHint } from './FundsHint.tsx'
import { FormDialog, MeasureInput, ProductInput, type TownScope } from './shared.tsx'

type Row = Out<'public', 'reservations'>['reservations'][number]
export function Reservations(scope: TownScope) {
  const { clientId, year } = scope
  const { data } = api.public.reservations.use({ clientId, year })
  const [adding, setAdding] = useState(false)
  const mayWrite = useCan('rewe:write')
  const close = api.public.closeReservation.useMutation({ success: 'Rest freigegeben' })
  return (
    <>
      <Toolbar><Spacer />{mayWrite && <Button look="primary" icon={Plus} onClick={() => setAdding(true)}>Mittel binden</Button>}</Toolbar>
      <Card flush>
        <Table<Row>
          rows={data?.reservations} rowKey={(r) => r.id}
          columns={[
            { key: 'nr', label: 'Nr.', width: 60 }, { key: 'date', label: 'Datum', type: 'date', wide: true },
            { key: 'text', label: 'Zweck', render: (r) => <span className="block py-1">{r.text}<span className="block text-sm text-muted">{[r.kind === 'order' ? 'Auftrag' : 'Vormerkung', r.name, r.payYear !== year && `Zahlung ${r.payYear}`].filter(Boolean).join(', ')}</span></span> },
            { key: 'account', label: 'Produkt und Konto', wide: true, value: (r) => `${r.product} ${r.account}`, render: (r) => `${r.product}, ${r.account} ${r.accountName}` },
            { key: 'amount', label: 'Gebunden', type: 'money' }, { key: 'used', label: 'Abgerufen', type: 'money', wide: true },
            { key: 'status', label: 'Stand', render: (r) => (r.status === 'open' ? <Badge tone="accent">Offen</Badge> : <Badge>Erledigt</Badge>) },
            { key: 'action', label: '', sortable: false, width: 130, render: (r) => mayWrite && r.status === 'open' && <Button size="sm" onClick={async () => { if (await confirm({ title: 'Rest freigeben?', text: `${formatEuro(r.amount - r.used)} werden wieder verfügbar.`, action: 'Freigeben' })) close.mutate({ clientId, id: r.id }) }}>Freigeben</Button> },
          ]}
          empty={<Empty icon={BookmarkCheck} title="Noch nichts gebunden" action={mayWrite && <Button look="primary" onClick={() => setAdding(true)}>Mittel binden</Button>}>Merken Sie Mittel vor, bevor Sie einen Auftrag erteilen. Dann kann niemand sie doppelt ausgeben.</Empty>}
        />
      </Card>
      {data && data.commitments.length > 0 && (
        <Card title="Verpflichtungsermächtigungen" flush>
          <Table rows={data.commitments} rowKey={(c) => `${c.product}${c.account}${c.measure}${c.year}`} columns={[{ key: 'year', label: 'Zahlung in', width: 100 }, { key: 'account', label: 'Konto', render: (c) => <span>{c.product}, {c.account} {c.accountName} {c.measure && <Badge>{c.measure}</Badge>}</span> }, { key: 'planned', label: 'Ermächtigt', type: 'money', wide: true }, { key: 'used', label: 'Verpflichtet', type: 'money' }, { key: 'left', label: 'Noch frei', type: 'money', value: (c) => c.planned - c.used, render: (c) => formatEuro(c.planned - c.used) }]} />
        </Card>
      )}
      {adding && <ReservationDialog scope={scope} onClose={() => setAdding(false)} />}
    </>
  )
}

function ReservationDialog({ scope: { clientId, year, day, info }, onClose }: { scope: TownScope; onClose: () => void }) {
  const [form, setForm] = useState({ kind: 'note' as 'note' | 'order', date: day as string | null, payYear: year, product: '', account: '', measure: '', amount: null as number | null, text: '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.saveReservation.useMutation({ success: 'Mittel gebunden', onSuccess: onClose })
  return (
    <FormDialog title="Mittel binden" action="Binden" busy={save.isPending} disabled={!form.date || !form.product || !form.account || !form.amount || !form.text} onClose={onClose} onSubmit={() => save.mutate({ clientId, ...form, date: form.date!, amount: form.amount! })}>
      <Fields>
        <Field label="Art"><Select value={form.kind} onChange={(kind) => set({ kind: kind ?? 'note' })} options={{ note: 'Vormerkung', order: 'Auftrag erteilt' }} /></Field>
        <Field label="Datum"><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
        <Field label="Produkt"><ProductInput info={info} value={form.product} onChange={(product) => set({ product })} /></Field>
        <Field label="Konto" hint="Aufwand oder Anlagekonto"><AccountInput only="ledger" value={form.account} onChange={(account) => set({ account })} /></Field>
        {under(info.classes.asset, form.account) && <Field label="Maßnahme"><MeasureInput info={info} value={form.measure} onChange={(measure) => set({ measure })} /></Field>}
        <Field label="Zahlung im Jahr" hint={form.payYear > year ? `Braucht eine Verpflichtungsermächtigung (${info.texts.commitmentLaw}).` : undefined}><Select value={form.payYear} onChange={(payYear) => set({ payYear: payYear ?? year })} options={[0, 1, 2, 3].map((k) => ({ value: year + k, label: String(year + k) }))} /></Field>
      </Fields>
      <Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
      <Field label="Zweck"><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
      {form.payYear === year && <FundsHint clientId={clientId} year={year} product={form.product} account={form.account} measure={form.measure} amount={form.amount ?? 0} />}
    </FormDialog>
  )
}
