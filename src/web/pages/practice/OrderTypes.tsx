import { useState } from 'react'
import { Plus, Shapes, Trash2 } from 'lucide-react'
import { monthNames } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { activities, lawLabel, type PlannedService } from '~/core/practice/fee.ts'
import { type Billing, billingKinds, type EngagementKind, engagementKinds } from '~/server/modules/practice/kinds.ts'
import { api, type Out } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Badge, Button, Callout, Card, Combobox, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Select, Spinner, Switch, Table, TextInput } from '../../kit/index.ts'

export type OrderType = Out<'practice', 'orderTypes'>[number]
const activityOptions = activities.filter((a) => !a.time).map((a) => ({ value: a.id, label: `${lawLabel(a.id)}  ${a.label}` }))

export function OrderTypes() {
  const me = useMe()
  const { data } = api.practice.orderTypes.use()
  const plan = api.practice.renewalPlan.use()
  const procedures = api.practice.procedures.use()
  const saveRenewal = api.practice.saveRenewal.useMutation({ success: 'Gespeichert.' })
  const [editing, setEditing] = useState<OrderType | 'new' | null>(null)
  if (!data || !plan.data) return <Spinner />
  return (
    <>
      <Card title="Jahresübernahme">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span>Aufträge mit dem Vermerk „Jedes Jahr von selbst“ entstehen neu ab</span>
          <Select aria-label="Monat der Übernahme" className="w-36!" disabled={!me.chief} value={plan.data.month} onChange={(month) => saveRenewal.mutate({ month })} options={monthNames.map((m, n) => ({ value: n + 1, label: m }))} />
          <span className="text-muted">für das folgende Jahr. {plan.data.marked === 0 ? 'Zurzeit ist keiner vermerkt.' : `Das nächste Mal am ${plan.data.next}, dann ${plan.data.marked === 1 ? 'einer' : plan.data.marked}.`}</span>
        </div>
        <p className="text-sm text-muted mt-2">Pauschalen und Stundensätze bleiben gleich. Wer endet oder abgelegt ist, bekommt keinen neuen Auftrag.</p>
      </Card>
      <Card flush title="Eigene Auftragsarten" actions={me.chief && <Button size="sm" icon={Plus} onClick={() => setEditing('new')}>Auftragsart</Button>}>
        <Table rows={data} rowKey={(t) => t.id} onRow={me.chief ? setEditing : undefined} rowClass={(t) => (t.archived ? 'opacity-50' : undefined)}
          empty={<Empty icon={Shapes} title="Noch keine eigene Auftragsart">Für Arbeit, die immer gleich beginnt: mit Stunden, Gebühren, Termin und dem passenden Ablauf aus dem Handbuch.</Empty>}
          columns={[
            { key: 'name', label: 'Auftragsart', render: (t) => <><span className="block">{t.name}</span><span className="md:hidden block text-sm text-muted pb-1">{billingKinds[t.billing]}</span></> }, { key: 'kind', label: 'Gehört zu', wide: true, value: (t) => engagementKinds[t.kind] },
            { key: 'procedureKey', label: 'Ablauf', wide: true, value: (t) => procedures.data?.find((p) => p.key === t.procedureKey)?.name ?? '' }, { key: 'budgetMinutes', label: 'Stunden', type: 'number', width: 90, render: (t) => (t.budgetMinutes ? Math.round(t.budgetMinutes / 60) : '–') },
            { key: 'billing', label: 'Abrechnung', wide: true, value: (t) => `${billingKinds[t.billing]}${t.fee && t.billing !== 'stbvv' ? `, ${formatEuro(t.fee)}` : t.hourlyRate ? `, ${formatEuro(t.hourlyRate)}` : ''}` }, { key: 'renews', label: '', sortable: false, wide: true, render: (t) => (t.archived ? <Badge>Stillgelegt</Badge> : t.renews ? <Badge tone="accent">Jedes Jahr</Badge> : null) },
          ]} />
      </Card>
      {editing && <OrderTypeForm type={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

/** With what the program finds where nothing is entered. */
export type EditedService = PlannedService & { auto?: number | null; autoHectares?: number | null }
/** Fees after StBVV with value, tenths and number. */
export function ServicesEditor({ services, onChange }: { services: EditedService[]; onChange: (services: EditedService[]) => void }) {
  const change = (n: number, next: Partial<PlannedService>) => onChange(services.map((s, i) => (i === n ? { ...s, ...next } : s)))
  return (
    <div className="grid gap-2">
      {services.map((s, n) => {
        const a = activities.find((x) => x.id === s.service)
        return (
          <div key={n} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_130px_90px_80px_auto] items-start">
            <Combobox aria-label="Gebühr" options={activityOptions} value={s.service} onChange={(service) => change(n, { service, rate: null })} />
            <MoneyInput aria-label="Gegenstandswert" disabled={!a?.table} value={s.value} onChange={(value) => change(n, { value })} placeholder={s.auto ? formatEuro(s.auto) : 'Wert'} />
            {a?.per ? <MoneyInput aria-label={`Betrag je ${a.per}`} title={`Betrag je ${a.per}`} value={s.rate} onChange={(rate) => change(n, { rate })} placeholder="Betrag" /> : <NumberInput aria-label="Zehntel" title={a ? `Rahmen ${a.min} bis ${a.max} Zehntel` : undefined} value={s.rate} onChange={(rate) => change(n, { rate })} placeholder={a ? `${a.min}–${a.max}/10` : '/10'} />}
            <NumberInput aria-label="Anzahl" title={a?.per ? `Anzahl ${a.per}` : 'Anzahl'} value={s.quantity} onChange={(q) => change(n, { quantity: q ?? 1 })} />
            <Button look="quiet" icon={Trash2} aria-label="Gebühr entfernen" onClick={() => onChange(services.filter((_, i) => i !== n))} />
            {(a?.table === 'D' || a?.table === 'Da') && <Field label="Hektar nach § 39 Abs. 6" className="sm:col-start-2 sm:col-span-2"><NumberInput value={s.hectares ?? null} onChange={(hectares) => change(n, { hectares })} placeholder={s.autoHectares ? String(s.autoHectares).replace('.', ',') : 'Betriebsfläche'} /></Field>}
          </div>
        )
      })}
      <div><Button size="sm" icon={Plus} onClick={() => onChange([...services, { service: '', value: null, rate: null, quantity: 1 }])}>Gebühr</Button></div>
    </div>
  )
}
export const plain = (services: PlannedService[]) => services.filter((s) => s.service).map(({ service, value, rate, quantity, hectares }) => ({ service, value, rate, quantity, ...(hectares ? { hectares } : {}) }))

function OrderTypeForm({ type: t, onClose }: { type?: OrderType; onClose: () => void }) {
  const procedures = api.practice.procedures.use()
  const [form, setForm] = useState({ name: t?.name ?? '', kind: (t?.kind ?? 'advice') as EngagementKind, dueMonths: t?.dueMonths ?? 0, hours: t ? t.budgetMinutes / 60 : null, billing: (t?.billing ?? 'hours') as Billing, fee: t?.fee ?? null, hourlyRate: t?.hourlyRate ?? null, procedureKey: t?.procedureKey ?? null, renews: t?.renews ?? false, archived: t?.archived ?? false })
  const [services, setServices] = useState<PlannedService[]>(t?.services ?? [])
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (change: Partial<typeof form>) => (setForm({ ...form, ...change }), setError(null))
  const save = api.practice.saveOrderType.useMutation({ success: 'Auftragsart gespeichert.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const { hours, ...rest } = form
  const wrong = (field: string) => error?.field === field && error.message
  return (
    <Dialog open size="lg" onClose={onClose} title={t ? t.name : 'Neue Auftragsart'} hint="Neue Aufträge dieser Art beginnen damit. Bestehende bleiben, wie sie sind." footer={<><Button onClick={onClose}>Abbrechen</Button><Button type="submit" form="orderType" look="primary" busy={save.isPending}>Speichern</Button></>}>
      <Form id="orderType" className="grid gap-4" onSubmit={() => save.mutate({ id: t?.id, ...rest, budgetMinutes: Math.round((hours ?? 0) * 60), services: plain(services) })}>
        {error && !['name', 'fee'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
        <Fields columns={3}>
          <Field label="Name" error={wrong('name')}><TextInput autoFocus value={form.name} onChange={(name) => set({ name })} placeholder="Betriebsprüfung" /></Field>
          <Field label="Gehört zu"><Select value={form.kind} onChange={(kind) => set({ kind })} options={engagementKinds} /></Field>
          <Field label="Fertig bis"><Select value={form.dueMonths} onChange={(dueMonths) => set({ dueMonths })} options={[{ value: 0, label: 'Ende des Jahres' }, ...[3, 6, 9, 12, 14].map((n) => ({ value: n, label: `${n} Monate danach` }))]} /></Field>
          <Field label="Geplante Stunden"><NumberInput value={form.hours} onChange={(h) => set({ hours: h })} /></Field>
          <Field label="Abrechnung"><Select value={form.billing} onChange={(billing) => set({ billing })} options={billingKinds} /></Field>
          {(form.billing === 'flat' || form.billing === 'monthly') && <Field label={form.billing === 'flat' ? 'Pauschale netto' : 'Pauschale netto im Monat'} error={wrong('fee')}><MoneyInput value={form.fee} onChange={(fee) => set({ fee })} /></Field>}
          {form.billing === 'hours' && <Field label="Stundensatz netto" hint="Leer: Satz der Person"><MoneyInput value={form.hourlyRate} onChange={(hourlyRate) => set({ hourlyRate })} /></Field>}
          <Field label="Ablauf mit den Schritten" hint="Aus dem Handbuch, startet mit dem Auftrag."><Select value={form.procedureKey ?? undefined} empty="Keiner" onChange={(key) => set({ procedureKey: key || null })} options={(procedures.data ?? []).filter((p) => !p.archived).map((p) => ({ value: p.key, label: p.name }))} /></Field>
        </Fields>
        {form.billing === 'stbvv' && <div><div className="text-sm font-medium text-muted mb-1">Gebühren nach StBVV</div><ServicesEditor services={services} onChange={setServices} /></div>}
        <div>
          <Switch checked={form.renews} onChange={(renews) => set({ renews })} label="Jedes Jahr von selbst" hint="Der Auftrag des nächsten Jahres entsteht ohne Zutun." />
          {t && <Switch checked={form.archived} onChange={(archived) => set({ archived })} label="Stillgelegt" hint="Wird nicht mehr angeboten." />}
        </div>
      </Form>
    </Dialog>
  )
}
