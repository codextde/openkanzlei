import { useState } from 'react'
import { Plus, ReceiptText, Trash2 } from 'lucide-react'
import { Link, useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro, round, sum } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, confirm, DateInput, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Select, Table, TextInput } from '../../kit/index.ts'
import { StateBadge } from './shared.tsx'

type View = NonNullable<Out<'invoicing', 'projectPlan'>>
type State = View['instalments'][number]['state']
export interface Instalment {
  id?: number
  kind: 'advance' | 'part'
  name: string
  percent: number | null
  amount: number | null
  milestone: boolean
  due: string | null
  lineId: number | null
}
export interface Plan {
  price: number | null
  rate: number
  orderId: number | null
  instalments: Instalment[]
}
export const emptyPlan: Plan = { price: null, rate: 19, orderId: null, instalments: [] }
export const planFrom = (view: View): Plan => ({
  price: view.price, rate: view.rate, orderId: view.order?.id ?? null, instalments: view.instalments.map(({ id, kind, name, percent, amount, milestone, due, lineId }) => ({ id, kind, name, percent, amount, milestone, due, lineId })),
})
const valueOf = (r: Instalment, price: number | null) => r.amount ?? round(((price ?? 0) * (r.percent ?? 0)) / 100)

const Stand = ({ state }: { state: State }) =>
  state === 'later' ? <span className="text-muted">geplant</span> : state === 'due' ? <Badge tone="warn">fällig</Badge> : state === 'included' ? <span className="text-muted">in der Schlussrechnung</span> : <StateBadge state={state} />
export const dueText = (r: { milestone: boolean; due: string | null; reachedAt?: string | null }) =>
  r.milestone ? (r.reachedAt ? `erreicht am ${formatDate(r.reachedAt)}` : `Meilenstein${r.due ? `, geplant ${formatDate(r.due)}` : ''}`) : formatDate(r.due)

/** Fixed price with its instalments: what is planned, what is on an invoice, and the next one in a click. */
export function ProjectPlan({ projectId, partnerId, plan, view, touched, error, onChange }: { projectId?: number; partnerId: number | null; plan: Plan; view: View | null; /** Not saved yet: nothing can be billed. */ touched: boolean; error?: string | false; onChange: (plan: Plan) => void }) {
  const client = useClient()
  const [, navigate] = useLocation()
  const mayWrite = useCan('auftrag:write')
  const basis = (view?.gross ?? api.invoicing.settings.use({ clientId: client.id }).data?.grossPrices) ? 'brutto' : 'netto'
  const orders = api.invoicing.planOrders.use(partnerId && !view?.order ? { clientId: client.id, partnerId } : false).data ?? []
  const order = view?.order ?? orders.find((o) => o.id === plan.orderId) ?? null
  const [open, setOpen] = useState<number | 'new' | null>(null)
  const [reached, setReached] = useState<View['instalments'][number] | null>(null)
  const written = ({ id }: { id: number }) => navigate(`/rechnungen/${id}`)
  const bill = api.invoicing.billInstalment.useMutation({ onSuccess: written })
  const final = api.invoicing.billFinal.useMutation({ onSuccess: written })
  const busy = bill.isPending || final.isPending
  const price = order?.price ?? plan.price
  const saved = (r: Instalment) => (touched ? null : (view?.instalments.find((v) => v.id === r.id) ?? null))
  const rest = (price ?? 0) - sum(plan.instalments.map((r) => saved(r)?.value ?? valueOf(r, price)))
  const locked = (r: Instalment) => view?.instalments.find((v) => v.id === r.id)?.doc ?? null
  const put = (row: Instalment | null) => {
    const list = [...plan.instalments]
    if (open === 'new') list.push(row!)
    else if (row) list[open as number] = row
    else list.splice(open as number, 1)
    onChange({ ...plan, instalments: list })
    setOpen(null)
  }
  const ask = async () => {
    const left = view!.instalments.filter((r) => !r.doc)
    if (left.length === 0 || (await confirm({ title: 'Schlussrechnung schreiben?', text: `${left.length === 1 ? `„${left[0]!.name}“ ist` : `${left.length} Raten sind`} noch nicht berechnet. ${left.length === 1 ? 'Der Betrag steht' : 'Die Beträge stehen'} dann mit in der Schlussrechnung.`, action: 'Schlussrechnung schreiben' }))) final.mutate({ clientId: client.id, projectId: projectId! })
  }
  return (
    <div className="grid gap-3">
      <Fields columns={3}>
        <Field label={`Festpreis ${basis}`} hint={view?.order && <>Steht im Auftrag <Link className="text-accent" href={`/auftrag/angebote/${view.order.id}`}>{view.order.number}</Link>.</>}><MoneyInput value={price} min={1} disabled={Boolean(order)} onChange={(v) => onChange({ ...plan, price: v || null })} /></Field>
        {!order && <Field label="Umsatzsteuer"><Select value={plan.rate} options={[19, 7, 0].map((r) => ({ value: r, label: `${r} %` }))} onChange={(rate) => onChange({ ...plan, rate })} /></Field>}
        {!view?.order && orders.length > 0 && <Field label="Auftrag" hint={!order && 'Leer: entsteht mit der ersten Rechnung.'}><Select value={plan.orderId ?? 0} options={[{ value: 0, label: 'Neuer Auftrag' }, ...orders.map((o) => ({ value: o.id, label: `${o.number}, ${formatEuro(o.price)}` }))]}
          onChange={(id) => onChange({ ...plan, orderId: id || null, price: orders.find((o) => o.id === id)?.price ?? plan.price, instalments: plan.instalments.map((r) => (r.kind === 'part' ? { ...r, lineId: null } : r)) })} /></Field>}
      </Fields>
      <div className="rounded-lg border border-line overflow-hidden">
        <Table rows={plan.instalments.map((r, i) => ({ ...r, i }))} rowKey={(r) => r.i} onRow={mayWrite ? (r) => (locked(r) ? navigate(`/rechnungen/${locked(r)!.id}`) : setOpen(r.i)) : undefined}
          empty={<Empty title="Noch keine Raten">Ohne Raten geht der ganze Festpreis auf eine Rechnung.</Empty>} columns={[
            { key: 'name', label: 'Rate', sortable: false, render: (r) => <>{r.name}<span className="block text-sm text-muted">{r.kind === 'part' ? 'Teilrechnung' : 'Abschlag'}{r.percent ? ` ${String(r.percent).replace('.', ',')} %` : ''}, {dueText(saved(r) ?? r)}</span></> },
            { key: 'value', label: 'Betrag', type: 'money', width: 116, sortable: false, value: (r) => saved(r)?.value ?? valueOf(r, price) },
            { key: 'state', label: 'Stand', width: 190, sortable: false, render: (r) => {
              const s = saved(r)
              if (!s) return locked(r) ? <Badge>berechnet</Badge> : null
              if (s.doc || s.state === 'included' || !mayWrite) return <><Stand state={s.state} />{s.doc?.number && <span className="block text-sm text-muted">{s.doc.number}</span>}</>
              return <Button size="sm" look={s.state === 'due' ? 'primary' : 'plain'} disabled={busy} onClick={(e) => { e.stopPropagation(); if (s.milestone && !s.reachedAt) setReached(s); else bill.mutate({ clientId: client.id, id: s.id }) }}>{s.milestone && !s.reachedAt ? 'Erreicht' : 'Rechnung schreiben'}</Button>
            } },
          ]} />
        {price !== null && <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-3 py-2">
          <span className="flex-1 min-w-[180px]">{view?.final && !touched ? `Schlussrechnung${view.final.number ? ` ${view.final.number}` : ''}` : rest < 0 ? <span className="text-bad">Die Raten sind {formatEuro(-rest)} zu hoch.</span> : plan.instalments.length ? <>Bleibt für die Schlussrechnung: <b className="font-semibold">{formatEuro(rest)}</b></> : 'Eine Rechnung über den ganzen Preis'}</span>
          {view?.final && !touched ? <Link href={`/rechnungen/${view.final.id}`}><Stand state={view.final.state} /></Link>
            : view && !touched && mayWrite && (rest > 0 || plan.instalments.some((r) => r.kind === 'advance')) && <Button size="sm" icon={ReceiptText} disabled={busy} onClick={ask}>{plan.instalments.length ? 'Schlussrechnung schreiben' : 'Rechnung schreiben'}</Button>}
        </div>}
      </div>
      {error && <p className="text-sm text-bad">{error}</p>}
      {mayWrite && !view?.final && <div className="flex flex-wrap items-center gap-3"><Button size="sm" icon={Plus} onClick={() => setOpen('new')}>Rate hinzufügen</Button>{touched && <span className="text-sm text-muted">Rechnungen schreiben Sie nach dem Speichern.</span>}</div>}
      {open !== null && <InstalmentDialog row={open === 'new' ? null : plan.instalments[open]!} order={order} basis={basis} onClose={() => setOpen(null)} onSave={put} />}
      {reached && <MilestoneDialog row={reached} onClose={() => setReached(null)} onBill={(id) => bill.mutate({ clientId: client.id, id })} />}
    </div>
  )
}

function InstalmentDialog({ row, order, basis, onClose, onSave }: { row: Instalment | null; order: View['order']; basis: string; onClose: () => void; onSave: (row: Instalment | null) => void }) {
  const [form, setForm] = useState<Instalment>(row ?? { kind: 'advance', name: '', percent: null, amount: null, milestone: false, due: today(), lineId: null })
  const [share, setShare] = useState(form.amount === null)
  const set = (change: Partial<Instalment>) => setForm({ ...form, ...change })
  const line = order && form.kind === 'part'
  const ready = form.name.trim() && (line ? form.lineId : share ? form.percent : form.amount) && (form.milestone || form.due)
  const submit = () => ready && onSave({ ...form, name: form.name.trim(), percent: line || !share ? null : form.percent, amount: line ? order.lines.find((l) => l.id === form.lineId)!.value : share ? null : form.amount, lineId: line ? form.lineId : null })
  return (
    <Dialog open title={row ? 'Rate ändern' : 'Rate hinzufügen'} onClose={onClose} footer={<>
      {row && <Button look="danger" icon={Trash2} className="mr-auto" onClick={() => onSave(null)}>Entfernen</Button>}
      <Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="instalment" disabled={!ready}>Übernehmen</Button>
    </>}>
      <Form id="instalment" onSubmit={submit} className="grid gap-4">
        <Field label="Art" hint={form.kind === 'advance' ? 'Zahlung vor dem Ende der Arbeit. Die Umsatzsteuer entsteht mit dem Geld, die Schlussrechnung zieht den Abschlag ab.' : 'Ein fertiger Teil mit eigenem Preis, den der Kunde abgenommen hat. Die Umsatzsteuer entsteht sofort, in der Schlussrechnung steht er nicht mehr.'}>
          <Segmented value={form.kind} onChange={(kind) => set({ kind })} items={[{ value: 'advance', label: 'Abschlag' }, { value: 'part', label: 'Teilrechnung' }]} />
        </Field>
        {line && <Field label={`Position im Auftrag ${order.number}`}><Select value={form.lineId} options={order.lines.map((l) => ({ value: l.id, label: `${l.name}, ${formatEuro(l.value)}` }))} onChange={(lineId) => set({ lineId, name: form.name || order.lines.find((l) => l.id === lineId)!.name })} /></Field>}
        <Field label="Bezeichnung" hint="Steht auf der Rechnung."><TextInput value={form.name} maxLength={200} onChange={(name) => set({ name })} placeholder={form.kind === 'advance' ? 'Bei Auftrag' : 'Theke, geliefert und montiert'} /></Field>
        {!line && <Fields>
          <Field label="Höhe"><Segmented value={share ? 'percent' : 'amount'} onChange={(v) => setShare(v === 'percent')} items={[{ value: 'percent', label: 'Anteil am Preis' }, { value: 'amount', label: 'Betrag' }]} /></Field>
          {share ? <Field label="Anteil in Prozent"><NumberInput value={form.percent} min={0} max={100} digits={2} onChange={(percent) => set({ percent })} /></Field> : <Field label={`Betrag ${basis}`}><MoneyInput value={form.amount} min={1} onChange={(amount) => set({ amount })} /></Field>}
        </Fields>}
        <Fields>
          <Field label="Fällig"><Segmented value={form.milestone ? 'milestone' : 'date'} onChange={(v) => set({ milestone: v === 'milestone' })} items={[{ value: 'date', label: 'An einem Tag' }, { value: 'milestone', label: 'Mit Meilenstein' }]} /></Field>
          <Field label={form.milestone ? 'Geplant für' : 'Datum'} hint={form.milestone && 'Freiwillig'}><DateInput value={form.due} onChange={(due) => set({ due })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

function MilestoneDialog({ row, onClose, onBill }: { row: { id: number; name: string; kind: string }; onClose: () => void; onBill: (id: number) => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const reach = api.invoicing.reachMilestone.useMutation()
  const go = (bill: boolean) => void reach.mutateAsync({ clientId: client.id, id: row.id, date }).then(() => (onClose(), bill && onBill(row.id)), () => {})
  return (
    <Dialog open size="sm" title={`„${row.name}“ erreicht`} onClose={onClose} footer={<><Button disabled={!date || reach.isPending} onClick={() => go(false)}>Nur vermerken</Button><Button look="primary" busy={reach.isPending} disabled={!date} onClick={() => go(true)}>Rechnung schreiben</Button></>}>
      <Field label="Erreicht am" hint={row.kind === 'part' ? 'Der Tag steht als Leistungsdatum auf der Rechnung.' : undefined}><DateInput value={date} onChange={setDate} /></Field>
    </Dialog>
  )
}
