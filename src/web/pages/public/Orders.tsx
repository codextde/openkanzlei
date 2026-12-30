import { FileText, FilePlus2, Plus } from 'lucide-react'
import { useState } from 'react'
import { addDays, formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { under } from '~/core/public/accounts.ts'
import { purchaseVat, salesVat, taxed, type TownVat } from '~/core/public/vat.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useMe } from '../../context.tsx'
import { AccountInput, Button, Callout, Card, confirm, DateInput, Empty, Facts, Field, Fields, MoneyInput, Segmented, Select, Sheet, Spacer, Table, TextInput, Toolbar } from '../../kit/index.ts'
import { FundsHint } from './FundsHint.tsx'
import { FormDialog, hasRole, MeasureInput, orderStates, PersonInput, type PersonValue, ProductInput, Reference, type TownScope } from './shared.tsx'

type Order = Out<'public', 'orders'>[number]
const vatNames: Record<string, string> = { ...salesVat, ...purchaseVat }
export function Orders(scope: TownScope) {
  const { clientId, year } = scope
  const [direction, setDirection] = useState<'both' | 'in' | 'out'>('both')
  const { data } = api.public.orders.use({ clientId, year, direction })
  const [shown, setShown] = useState<number | null>(null)
  const [editing, setEditing] = useState<Order | 'new' | null>(null)
  const mayWrite = useCan('rewe:write')
  const order = data?.find((o) => o.id === shown)
  return (
    <>
      <Toolbar>
        <Segmented value={direction} onChange={setDirection} label="Richtung" items={[{ value: 'both', label: 'Alle' }, { value: 'out', label: 'Auszahlung' }, { value: 'in', label: 'Annahme' }]} />
        <Spacer />
        {mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing('new')}>Anordnung schreiben</Button>}
      </Toolbar>
      <Card flush>
        <Table<Order>
          rows={data} rowKey={(o) => o.id} onRow={(o) => setShown(o.id)} height={640}
          columns={[
            { key: 'nr', label: 'Nr.', width: 60, wide: true }, { key: 'date', label: 'Datum', type: 'date', wide: true },
            { key: 'text', label: 'Grund', render: (o) => <span className="block py-1">{o.text}<span className="block text-sm text-muted">{o.name}</span></span> },
            { key: 'account', label: 'Produkt und Konto', wide: true, value: (o) => `${o.product} ${o.account}`, render: (o) => `${o.product}, ${o.account} ${o.accountName}` },
            { key: 'amount', label: 'Betrag', type: 'money', value: (o) => (o.direction === 'out' ? -o.amount : o.amount), render: (o) => formatEuro(o.direction === 'out' ? -o.amount : o.amount) },
            { key: 'status', label: 'Stand', render: (o) => orderStates[o.status] },
          ]}
          empty={<Empty icon={FilePlus2} title="Noch keine Anordnungen" action={mayWrite && <Button onClick={() => setEditing('new')}>Anordnung schreiben</Button>}>Jede Einzahlung und Auszahlung beginnt mit einer Anordnung. Erst danach darf die Kasse handeln.</Empty>}
        />
      </Card>
      {order && <OrderSheet scope={scope} order={order} onEdit={() => { setEditing(order); setShown(null) }} onClose={() => setShown(null)} />}
      {editing && <OrderDialog scope={scope} order={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

function OrderSheet({ scope: { clientId, year, info }, order: o, onEdit, onClose }: { scope: TownScope; order: Order; onEdit: () => void; onClose: () => void }) {
  const me = useMe()
  const mayWrite = useCan('rewe:write')
  const [returning, setReturning] = useState(false)
  const [note, setNote] = useState('')
  const determine = api.public.determineOrder.useMutation({ success: 'Richtigkeit festgestellt' })
  const approve = api.public.approveOrder.useMutation({ success: 'Angeordnet und gebucht' })
  const back = api.public.returnOrder.useMutation({ success: 'Zurückgegeben', onSuccess: () => setReturning(false) })
  const cancel = api.public.cancelOrder.useMutation({ success: 'Aufgehoben' })
  const mine = o.determinedBy === me.id
  const call = { clientId, id: o.id }
  return (
    <Sheet
      open title={`${o.direction === 'in' ? 'Annahmeanordnung' : 'Auszahlungsanordnung'} ${o.nr}`} onClose={onClose}
      footer={mayWrite && <>
        <Button icon={FileText} href={`/api/public/${clientId}/order/${o.id}`}>PDF</Button>
        {o.status !== 'cancelled' && <Button look="danger" onClick={async () => { if (await confirm({ title: `Anordnung ${o.nr} aufheben?`, text: o.status === 'approved' ? 'Die Buchung wird storniert.' : undefined, action: 'Aufheben', danger: true })) cancel.mutate(call) }}>Aufheben</Button>}
        {o.status === 'draft' && <Button onClick={onEdit}>Bearbeiten</Button>}
        {o.status === 'determined' && <Button onClick={() => setReturning(true)}>Zurückgeben</Button>}
        {o.status === 'draft' && <Button look="primary" busy={determine.isPending} onClick={() => determine.mutate(call)}>Sachlich und rechnerisch richtig</Button>}
        {o.status === 'determined' && hasRole(info, 'order') && !mine && <Button look="primary" busy={approve.isPending} onClick={() => approve.mutate(call)}>Anordnen</Button>}
      </>}
    >
      <div className="flex flex-col gap-4">
        {o.note && <Callout tone="warn" title="Zurückgegeben">{o.note}</Callout>}
        <Facts items={[['Stand', orderStates[o.status]], ['Betrag', <b key="a" className="tabular-nums">{formatEuro(o.amount)}</b>], [o.direction === 'in' ? 'Zahlt' : 'Bekommt', o.name], ['Grund', o.text], ...(o.invoice ? [['Rechnung', o.invoice] as [string, string]] : []), ['Kassenzeichen', <Reference key="r" nr={o.reference} />], ['Fällig', formatDate(o.due)], ['Produkt', `${o.product} ${info.products.find((p) => p.nr === o.product)?.name ?? ''}`], ['Konto', `${o.account} ${o.accountName}`], ...(o.measure ? [['Maßnahme', o.measure] as [string, string]] : []), ...(o.vat ? [['Umsatzsteuer', vatNames[o.vat]!], ...(o.share !== null ? [['Davon abziehbar', `${o.share.toLocaleString('de-DE')} %`]] : []), [o.direction === 'in' ? 'Ertrag ohne Steuer' : 'Belastet den Haushalt mit', formatEuro(o.cost ?? o.amount)]] as [string, string][] : []), ['Erfasst', o.createdName], ['Richtig festgestellt', o.determinedName || 'Noch nicht'], ['Angeordnet', o.approvedName || 'Noch nicht'], ...(o.status === 'approved' ? [['Noch offen', formatEuro(Math.abs(o.open))] as [string, string]] : [])]} />
        {o.direction === 'out' && o.status !== 'approved' && o.status !== 'cancelled' && <FundsHint clientId={clientId} year={year} product={o.product} account={o.account} measure={o.measure} amount={o.status === 'draft' ? o.amount : 0} />}
        {o.status === 'determined' && (mine || !hasRole(info, 'order')) && <Callout>Anordnen muss eine Person mit Anordnungsbefugnis, die die Richtigkeit nicht selbst festgestellt hat.</Callout>}
      </div>
      {returning && <FormDialog size="sm" title="Zurückgeben" action="Zurückgeben" busy={back.isPending} onClose={() => setReturning(false)} onSubmit={() => back.mutate({ ...call, note })}><Field label="Was ist zu ändern?"><TextInput autoFocus value={note} onChange={setNote} /></Field></FormDialog>}
    </Sheet>
  )
}

/** What the choice makes of the amount; the key of the product decides how much of the input tax counts. */
function vatHint({ direction, vat, amount }: { direction: 'in' | 'out'; vat: TownVat | null; amount: number | null }) {
  if (!vat || !amount) return undefined
  const t = taxed(vat, amount)
  return direction === 'in' ? `${formatEuro(t.cost)} Ertrag und ${formatEuro(t.tax)} Umsatzsteuer` : `${formatEuro(t.whole)} Vorsteuer. Wie viel davon abziehbar ist, sagt der Schlüssel des Produkts.`
}

function OrderDialog({ scope: { clientId, year, day, info }, order, onClose }: { scope: TownScope; order: Order | null; onClose: () => void }) {
  const [person, setPerson] = useState<PersonValue>({ partnerId: order?.partnerId ?? null, person: null })
  const [form, setForm] = useState({ direction: order?.direction ?? ('out' as 'in' | 'out'), date: (order?.date ?? day) as string | null, due: (order?.due ?? addDays(day, 30)) as string | null, amount: order?.amount ?? null, text: order?.text ?? '', invoice: order?.invoice ?? '', product: order?.product ?? '', account: order?.account ?? '', measure: order?.measure ?? '', reservationId: order?.reservationId ?? null, vat: order?.vat ?? null as TownVat | null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const { data } = api.public.reservations.use(form.direction === 'out' ? { clientId, year } : false)
  const save = api.public.saveOrder.useMutation({ success: 'Anordnung gespeichert', onSuccess: onClose })
  const open = data?.reservations.filter((r) => r.status === 'open' && r.payYear === year) ?? []
  const choose = (id: number | null) => {
    const r = open.find((x) => x.id === id)
    set(r ? { reservationId: id, product: r.product, account: r.account, measure: r.measure, text: form.text || r.text } : { reservationId: null })
    if (r?.partnerId) setPerson({ partnerId: r.partnerId, person: null })
  }
  return (
    <FormDialog size="lg" title={order ? `Anordnung ${order.nr}` : 'Anordnung schreiben'} action="Speichern" busy={save.isPending} disabled={!form.date || !form.due || !form.amount || !form.product || !form.account} onClose={onClose} onSubmit={() => save.mutate({ clientId, id: order?.id, ...form, date: form.date!, due: form.due!, amount: form.amount!, invoice: form.invoice || null, ...person })}>
      <div><Segmented value={form.direction} onChange={(direction) => set({ direction, reservationId: null, vat: null })} label="Richtung" items={[{ value: 'out', label: 'Auszahlung' }, { value: 'in', label: 'Annahme' }]} /></div>
      {form.direction === 'out' && open.length > 0 && <Field label="Zu Auftrag oder Vormerkung"><Select value={form.reservationId} onChange={choose} empty="Ohne" options={open.map((r) => ({ value: r.id, label: `${r.nr}: ${r.text}, noch ${formatEuro(r.amount - r.used)}` }))} /></Field>}
      <PersonInput value={person} onChange={setPerson} withIban={form.direction === 'out'} />
      <Fields columns={3}>
        <Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
        <Field label="Datum"><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
        <Field label="Fällig"><DateInput value={form.due} onChange={(due) => set({ due })} /></Field>
      </Fields>
      <Fields>
        <Field label="Grund"><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
        {form.direction === 'out' && <Field label="Rechnungsnummer"><TextInput value={form.invoice} onChange={(invoice) => set({ invoice })} /></Field>}
        <Field label="Produkt"><ProductInput info={info} value={form.product} onChange={(product) => set({ product })} /></Field>
        <Field label="Konto" hint={form.direction === 'out' ? `Aufwand beginnt mit ${info.classes.expense.join(', ')}, auch Anlage oder Kredit` : `Ertrag beginnt mit ${info.classes.income.join(', ')}, auch Sonderposten oder Kredit`}><AccountInput only="ledger" value={form.account} onChange={(account) => set({ account })} /></Field>
        {info.config.vat && <Field label="Umsatzsteuer" hint={vatHint(form)}><Select<TownVat> value={form.vat} empty="Ohne" onChange={(vat) => set({ vat: vat || null })} options={form.direction === 'in' ? salesVat : purchaseVat} /></Field>}
        {under([...info.classes.asset, ...info.classes.liability], form.account) && <Field label="Maßnahme"><MeasureInput info={info} value={form.measure} onChange={(measure) => set({ measure })} /></Field>}
      </Fields>
      {form.direction === 'out' && !form.reservationId && <FundsHint clientId={clientId} year={year} product={form.product} account={form.account} measure={form.measure} amount={form.amount ?? 0} />}
    </FormDialog>
  )
}
