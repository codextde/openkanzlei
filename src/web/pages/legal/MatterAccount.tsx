import { ChevronDown, FileText, Landmark, Link2, Plus, Receipt, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import type { AccountLine } from '~/core/legal/account.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type ApiError, fileUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, Checkbox, confirm, DateInput, Dialog, Empty, Field, Fields, Form, Menu, MoneyInput, Segmented, Select, Spinner, Stat, Stats, Table, TextInput } from '../../kit/index.ts'
import { MoneyCard } from './ClientMoney.tsx'
import type { MatterData, TabProps } from './Matter.tsx'

type Account = Out<'legal', 'account'>
type Invoice = Account['invoices'][number]
const rules: { value: number; label: string }[] = [
  { value: 7004, label: 'Bahn, Flug, Taxi (Nr. 7004)' }, { value: 7003, label: 'Fahrt mit eigenem Auto (Nr. 7003)' }, { value: 7005, label: 'Tage- und Abwesenheitsgeld (Nr. 7005)' }, { value: 7006, label: 'Übernachtung, Parken (Nr. 7006)' }, { value: 7000, label: 'Kopien und Ausdrucke (Nr. 7000)' }, { value: 7001, label: 'Post und Telekommunikation (Nr. 7001)' }, { value: 7, label: 'Aktenversendung, Auskünfte, Übersetzung' },
]
type Open = 'expense' | 'outlay' | 'bank' | 'link' | Invoice | null

export function MatterAccount({ matter, mayWrite }: TabProps) {
  const { data } = api.legal.account.use({ matterId: matter.id })
  const [open, setOpen] = useState<Open>(null)
  const removeOutlay = api.legal.removeOutlay.useMutation({ success: 'Auslage entfernt' })
  const removeExpense = api.legal.removeExpense.useMutation({ success: 'Auslage entfernt' })
  if (!data) return <Spinner />
  const close = () => setOpen(null)
  const spent = [
    ...data.outlayRows.map((o) => ({ key: `o${o.id}`, id: o.id, own: false, date: o.date, text: o.text, party: o.party, amount: o.direction === 'out' ? o.amount : -o.amount, state: o.direction === 'in' ? 'erstattet' : o.transactionId ? 'aus der Bank' : 'ohne Umsatzsteuer', fixed: false })),
    ...data.expenses.map((e) => ({ key: `e${e.id}`, id: e.id, own: true, date: e.date, text: e.text, party: '', amount: e.amount, state: e.invoiceId ? 'berechnet' : 'kommt auf die Rechnung', fixed: e.invoiceId !== null })),
  ].sort((a, b) => a.date.localeCompare(b.date))
  return (
    <>
      <Stats>
        <Stat label="Offenes Honorar" value={formatEuro(data.fees)} delta={data.advance ? `Vorschuss vorhanden: ${formatEuro(data.advance)}` : undefined} />
        <Stat label="Verauslagt" value={formatEuro(data.outlays)} delta={data.unbilled ? `dazu ${formatEuro(data.unbilled)} noch nicht berechnet` : undefined} />
        <Stat label={data.due < 0 ? 'Guthaben des Mandanten' : 'Mandant schuldet'} value={formatEuro(Math.abs(data.due))} />
        <Stat label="Fremdgeld" value={formatEuro(data.money)} delta={matter.money.since ? `seit ${formatDate(matter.money.since)}, ${matter.money.days} Tage` : undefined} />
      </Stats>
      <Card title="Aktenkonto" flush actions={<>
        {data.lines.length > 0 && <Button size="sm" icon={FileText} href={fileUrl(`legal/matters/${matter.id}/account/pdf`)}>PDF</Button>}
        {mayWrite && <Menu trigger={(p) => <Button {...p} size="sm" look="primary" icon={ChevronDown}>Eintragen</Button>} items={[
          { label: 'Gerichtskosten und andere durchlaufende Posten', icon: Plus, onSelect: () => setOpen('outlay') }, data.ownBank && { label: 'Aus dem Kontoauszug der Kanzlei', icon: Landmark, onSelect: () => setOpen('bank') },
          { label: 'Reisekosten, Kopien und andere eigene Auslagen', icon: Plus, onSelect: () => setOpen('expense') }, { label: 'Vorhandene Rechnung zuordnen', icon: Link2, onSelect: () => setOpen('link') },
        ]} />}
      </>}>
        <Table<AccountLine> rows={data.lines} rowKey={(l) => l.key} empty={<Empty title="Noch keine Bewegung">Rechnungen entstehen unter Gebühren und Zeiten. Verauslagte Gerichtskosten, Reisekosten und Fremdgeld tragen Sie hier ein.</Empty>} columns={[
          { key: 'date', label: 'Datum', type: 'date', sortable: false, width: 110 }, { key: 'text', label: 'Vorgang', sortable: false }, ...(['fees', 'outlays', 'money'] as const).map((key) => ({ key, label: { fees: 'Honorar', outlays: 'Auslagen', money: 'Fremdgeld' }[key], type: 'money' as const, sortable: false, total: true, value: (l: AccountLine) => l[key] || null })),
        ]} />
      </Card>
      {data.invoices.length > 0 && <Card title="Rechnungen" flush>
        <Table<Invoice> rows={data.invoices} rowKey={(i) => i.id} columns={[
          { key: 'number', label: 'Rechnung', render: (i) => <span className="block py-1"><span className="font-medium">{i.number ?? 'Entwurf'}</span><span className="block text-sm text-muted">{i.title}</span></span> }, { key: 'date', label: 'Datum', type: 'date', wide: true }, { key: 'gross', label: 'Betrag', type: 'money', wide: true }, { key: 'open', label: 'Offen', type: 'money' },
          { key: 'state', label: 'Stand', wide: true, sortable: false, render: (i) => <Badge tone={i.status === 'draft' ? 'warn' : i.open > 0 ? (i.due < today() ? 'bad' : 'plain') : 'good'}>{i.status === 'draft' ? 'Entwurf' : i.kind === 'credit' ? 'Korrektur' : i.open > 0 ? (i.due < today() ? 'überfällig' : 'offen') : 'bezahlt'}</Badge> },
          { key: 'do', label: '', sortable: false, width: 220, render: (i) => <span className="flex justify-end gap-1.5">{mayWrite && i.open > 0 && data.money > 0 && <Button size="sm" onClick={() => setOpen(i)}>Aus Fremdgeld</Button>}<Button size="sm" icon={Receipt} href="/honorare">Honorare</Button></span> },
        ]} />
      </Card>}
      {spent.length > 0 && <Card title="Auslagen" flush>
        <Table<(typeof spent)[number]> rows={spent} rowKey={(s) => s.key} columns={[
          { key: 'date', label: 'Datum', type: 'date', width: 110 }, { key: 'text', label: 'Auslage', render: (s) => <span className="block py-1">{s.text}{s.party && <span className="block text-sm text-muted">{s.party}</span>}</span> }, { key: 'state', label: 'Stand', wide: true, render: (s) => <Badge tone={s.fixed || s.amount < 0 ? 'good' : 'plain'}>{s.state}</Badge> }, { key: 'amount', label: 'Betrag', type: 'money' },
          { key: 'do', label: '', width: 44, sortable: false, render: (s) => mayWrite && !s.fixed && <Button look="quiet" size="sm" icon={Trash2} aria-label={`${s.text} entfernen`} onClick={async () => (await confirm({ title: `„${s.text}“ entfernen?`, text: s.state === 'aus der Bank' ? 'Die Buchung in den Büchern der Kanzlei wird zurückgenommen.' : undefined, action: 'Entfernen', danger: true })) && (s.own ? removeExpense : removeOutlay).mutate({ id: s.id })} /> },
        ]} />
      </Card>}
      <MoneyCard matter={matter} mayWrite={mayWrite} />
      {open === 'expense' && <ExpenseDialog matter={matter} onClose={close} />}
      {open === 'outlay' && <OutlayDialog matter={matter} onClose={close} />}
      {open === 'bank' && <BankDialog matter={matter} onClose={close} />}
      {open === 'link' && <LinkDialog matter={matter} onClose={close} />}
      {open && typeof open === 'object' && <SettleDialog matter={matter} invoice={open} onClose={close} />}
    </>
  )
}

interface DialogProps {
  matter: MatterData
  onClose: () => void
}
function ExpenseDialog({ matter, onClose }: DialogProps) {
  const [form, setForm] = useState({ rule: 7004, date: today() as string, text: '', amount: null as number | null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const add = api.legal.addExpense.useMutation({ success: 'Kommt auf die nächste Rechnung', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Eigene Auslage" hint="Sie gehört zur Vergütung und bekommt auf der Rechnung Umsatzsteuer" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="expense" busy={add.isPending} disabled={!form.amount || form.text.trim().length < 2}>Eintragen</Button></>}>
      <Form id="expense" onSubmit={() => form.amount && add.mutate({ matterId: matter.id, ...form, amount: form.amount })}>
        <Fields>
          <Field label="Art"><Select value={form.rule} onChange={(rule) => set({ rule })} options={rules} /></Field>
          <Field label="Wofür"><TextInput value={form.text} onChange={(text) => set({ text })} placeholder="Bahnfahrt zum Termin" /></Field>
          <Field label="Betrag ohne Umsatzsteuer"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Datum"><DateInput value={form.date} onChange={(d) => d && set({ date: d })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

function OutlayDialog({ matter, onClose }: DialogProps) {
  const [form, setForm] = useState({ direction: 'out' as 'in' | 'out', date: today() as string, text: 'Gerichtskosten', party: matter.court ?? '', amount: null as number | null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const add = api.legal.addOutlay.useMutation({ success: 'Eingetragen', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Durchlaufender Posten" hint="Im Namen des Mandanten gezahlt, ohne Umsatzsteuer (§ 10 Abs. 1 S. 4 UStG)" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="outlay" busy={add.isPending} disabled={!form.amount || form.text.trim().length < 2 || form.party.trim().length < 2}>Eintragen</Button></>}>
      <Form id="outlay" onSubmit={() => form.amount && add.mutate({ matterId: matter.id, ...form, amount: form.amount })} className="grid gap-4">
        <Segmented label="Richtung" value={form.direction} onChange={(direction) => set({ direction, party: direction === 'in' ? matter.clientName : (matter.court ?? ''), text: direction === 'in' ? 'Erstattung' : 'Gerichtskosten' })} items={[{ value: 'out', label: 'Kanzlei hat gezahlt' }, { value: 'in', label: 'Kam zurück' }]} />
        <Fields>
          <Field label="Wofür"><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
          <Field label={form.direction === 'out' ? 'An' : 'Von'}><TextInput value={form.party} onChange={(party) => set({ party })} /></Field>
          <Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Datum"><DateInput value={form.date} onChange={(d) => d && set({ date: d })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

function BankDialog({ matter, onClose }: DialogProps) {
  const { data } = api.legal.bankLines.use()
  const [line, setLine] = useState<Out<'legal', 'bankLines'>[number] | null>(null)
  const [form, setForm] = useState({ text: 'Gerichtskosten', party: '' })
  const add = api.legal.outlayFromBank.useMutation({ success: 'Gebucht und in der Akte', onSuccess: onClose })
  return (
    <Dialog open size="lg" onClose={onClose} title="Zahlung aus dem Kontoauszug" hint={line ? undefined : 'Noch nicht gebuchte Umsätze der Geschäftskonten'} footer={<><Button onClick={line ? () => setLine(null) : onClose}>{line ? 'Zurück' : 'Abbrechen'}</Button>{line && <Button look="primary" type="submit" form="bank" busy={add.isPending}>Buchen</Button>}</>}>
      {!line ? <Table rows={data} rowKey={(t) => t.id} onRow={(t) => (setLine(t), setForm({ text: t.amount < 0 ? 'Gerichtskosten' : 'Erstattung', party: t.name ?? '' }))} empty={<Empty title="Alles gebucht" />} columns={[{ key: 'date', label: 'Datum', type: 'date' }, { key: 'name', label: 'Name', render: (t) => <span className="block py-1">{t.name}<span className="block text-sm text-muted truncate max-w-[46ch]">{t.text}</span></span> }, { key: 'amount', label: 'Betrag', type: 'money' }]} /> : (
        <Form id="bank" onSubmit={() => add.mutate({ matterId: matter.id, transactionId: line.id, ...form })} className="grid gap-4">
          <p>{formatDate(line.date)}, {line.name}, <b>{formatEuro(line.amount)}</b></p>
          <Fields><Field label="Wofür"><TextInput value={form.text} onChange={(text) => setForm({ ...form, text })} /></Field><Field label={line.amount < 0 ? 'An' : 'Von'}><TextInput value={form.party} onChange={(party) => setForm({ ...form, party })} /></Field></Fields>
          <p className="text-muted">Gebucht wird auf durchlaufende Posten mit dem Aktenzeichen {matter.number}.</p>
        </Form>
      )}
    </Dialog>
  )
}

function LinkDialog({ matter, onClose }: DialogProps) {
  const { data } = api.legal.freeInvoices.use({ matterId: matter.id })
  const [ids, setIds] = useState<number[]>([])
  const link = api.legal.linkInvoices.useMutation({ success: 'Zugeordnet', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="Rechnung zuordnen" hint={`Rechnungen an ${matter.clientName}, die zu keiner Akte gehören`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" disabled={!ids.length} busy={link.isPending} onClick={() => link.mutate({ matterId: matter.id, ids })}>Zuordnen</Button></>}>
      {data && !data.length ? <Empty title="Keine freie Rechnung" /> : <div className="grid">{data?.map((i) => <Checkbox key={i.id} checked={ids.includes(i.id)} onChange={(on) => setIds(on ? [...ids, i.id] : ids.filter((x) => x !== i.id))} label={`${i.number ?? 'Entwurf'} vom ${formatDate(i.date)}, ${formatEuro(i.gross)}, ${i.title}`} />)}</div>}
    </Dialog>
  )
}

function SettleDialog({ matter, invoice, onClose }: DialogProps & { invoice: Invoice }) {
  const [amount, setAmount] = useState<number | null>(Math.min(invoice.open, matter.money.balance))
  const [date, setDate] = useState(today() as string)
  const [free, setFree] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const pay = api.legal.payFromMoney.useMutation({ success: 'Verrechnet', onSuccess: onClose, onError: (e) => (setError(e), e.field === 'amount') })
  return (
    <Dialog open size="sm" onClose={onClose} title={`Rechnung ${invoice.number} aus Fremdgeld`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="settle" busy={pay.isPending} disabled={!amount || !free}>Verrechnen</Button></>}>
      <Form id="settle" onSubmit={() => amount && pay.mutate({ matterId: matter.id, invoiceId: invoice.id, amount, date })} className="grid gap-4">
        <Fields><Field label="Betrag" error={error?.field === 'amount' ? error.message : undefined}><MoneyInput value={amount} onChange={setAmount} /></Field><Field label="Datum"><DateInput value={date} onChange={(d) => d && setDate(d)} /></Field></Fields>
        <Checkbox checked={free} onChange={setFree} label="Das Geld steht dem Mandanten zu und ist nicht für andere bestimmt" />
        <Callout tone="warn">Geld, das an andere als den Mandanten gehen soll, darf nicht verrechnet werden (§ 4 Abs. 2 BORA). Die Überweisung vom Anderkonto auf das Geschäftskonto lösen Sie selbst aus.</Callout>
      </Form>
    </Dialog>
  )
}
