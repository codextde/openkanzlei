import { useState } from 'react'
import { Plus, Receipt, Trash2 } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Callout, Card, Checkbox, DateInput, Dialog, downloadCsv, Empty, Field, Fields, Form, MoneyInput, Output, Spacer, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { ClientInput, ClientName, EngagementSelect } from './parts.tsx'

type Expense = Out<'practice', 'expenses'>[number]

/** What the firm laid out for its clients. */
export function Expenses({ onInvoice }: { onInvoice: (id: number) => void }) {
  const mayWrite = useCan('kanzlei:write')
  const [all, setAll] = useState(false)
  const [editing, setEditing] = useState<Expense | 'new' | null>(null)
  const { data } = api.practice.expenses.use({ state: all ? 'all' : 'open' })
  return (
    <>
      <Toolbar>
        <Checkbox label="Auch abgerechnete" checked={all} onChange={setAll} />
        <Spacer />
        <Output files={[{ label: 'CSV', onSelect: () => data && downloadCsv(`Auslagen ${today()}.csv`, ['Datum', 'Mandant', 'Name', 'Auslage', 'Auftrag', 'Netto', 'Rechnung'], data.map((x) => [formatDate(x.date), x.clientNumber, x.clientName, x.text, x.engagement, x.amount / 100, x.invoiceNumber])) }]} />
        {mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Auslage eintragen</Button>}
      </Toolbar>
      <Card flush>
        <Table rows={data} rowKey={(x) => x.id} height="calc(100dvh - 230px)" onRow={(x) => (x.invoiceId ? onInvoice(x.invoiceId) : mayWrite && setEditing(x))}
          empty={<Empty icon={Receipt} title="Keine offenen Auslagen">Registerauszüge, Beglaubigungen oder Reisekosten tragen Sie ein, sobald sie anfallen. Sie kommen auf die nächste Rechnung des Mandanten.</Empty>}
          columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 105, wide: true }, { key: 'clientNumber', label: 'Mandant', render: (x) => <span className="block truncate max-w-[min(30ch,46vw)]"><ClientName name={x.clientName} number={x.clientNumber} /><span className="md:hidden block text-sm text-muted truncate pb-1">{x.text}</span></span> },
            { key: 'text', label: 'Auslage', wide: true, render: (x) => <span className="block truncate max-w-[40ch]">{x.text}</span> }, { key: 'engagement', label: 'Auftrag', wide: true, className: 'text-muted', render: (x) => <span className="block truncate max-w-[26ch]">{x.engagement}</span> }, { key: 'amount', label: 'Netto', type: 'money', total: true },
            ...(all ? [{ key: 'state', label: 'Stand', width: 150, value: (x: Expense) => x.invoiceNumber ?? '', render: (x: Expense) => (x.invoiceStatus === 'issued' ? <span className="text-muted">{x.invoiceNumber}</span> : x.invoiceStatus === 'draft' ? <Badge tone="accent">Im Entwurf</Badge> : <Badge>Offen</Badge>) }] : []),
          ]} />
      </Card>
      {editing && <ExpenseForm expense={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

export function ExpenseForm({ expense: x, onClose }: { expense?: Expense; onClose: () => void }) {
  const [form, setForm] = useState({ clientId: x?.clientId ?? (null as number | null), engagementId: x?.engagementId ?? (null as number | null), date: (x?.date ?? today()) as string | null, text: x?.text ?? '', amount: x?.amount ?? (null as number | null) })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveExpense.useMutation({ success: x ? 'Auslage geändert.' : 'Auslage vorgemerkt. Sie kommt auf die nächste Rechnung.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.practice.removeExpense.useMutation({ success: 'Auslage gelöscht.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const wrong = (field: string) => error?.field === field && error.message
  const submit = () => {
    if (!form.clientId) return setError({ field: 'clientId', message: 'Bitte einen Mandanten wählen.' })
    if (!form.date) return setError({ field: 'date', message: 'Datum fehlt.' })
    if (!form.amount) return setError({ field: 'amount', message: 'Betrag fehlt.' })
    save.mutate({ id: x?.id, ...form, clientId: form.clientId, date: form.date, amount: form.amount })
  }
  return (
    <Dialog open onClose={onClose} title={x ? 'Auslage ändern' : 'Auslage eintragen'} footer={<>{x && <Button look="danger" icon={Trash2} busy={remove.isPending} onClick={() => remove.mutate({ id: x.id })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="expense" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="expense" onSubmit={submit} className="grid gap-3.5">
        {error && !['clientId', 'date', 'amount', 'text'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Field label="Mandant" error={wrong('clientId')}><ClientInput value={form.clientId} onChange={(clientId) => set({ clientId, engagementId: null })} /></Field>
        <Field label="Wofür" error={wrong('text')}><TextInput value={form.text} onChange={(text) => set({ text })} placeholder="Beglaubigter Registerauszug" /></Field>
        <Fields>
          <Field label="Datum" error={wrong('date')}><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
          <Field label="Betrag netto" error={wrong('amount')}><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
        </Fields>
        <Field label="Auftrag"><EngagementSelect clientId={form.clientId} value={form.engagementId} onChange={(engagementId) => set({ engagementId })} /></Field>
      </Form>
    </Dialog>
  )
}
