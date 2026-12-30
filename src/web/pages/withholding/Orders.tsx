import { useState } from 'react'
import { MoreHorizontal, Plus } from 'lucide-react'
import { today } from '~/core/dates.ts'
import { orderRate } from '~/core/tax/deductions/foreign.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, confirm, DateInput, Dialog, Field, Fields, Form, Menu, NumberInput, Select, Table, TextInput } from '../../kit/index.ts'
import { TaxFields } from '../admin/TaxFields.tsx'
import type { Party } from './List.tsx'

type Order = Party['orders'][number]

/** Deductions that the tax office of a payee has ordered, § 50a Abs. 7 EStG. */
export function OrdersDialog({ party, mayWrite, onClose }: { party: Party; mayWrite: boolean; onClose: () => void }) {
  const client = useClient()
  const [edit, setEdit] = useState<Order | 'new' | null>(null)
  const remove = api.withholding.removeOrder.useMutation({ success: 'Anordnung gelöscht' })
  if (edit) return <OrderDialog party={party} order={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />
  const drop = async (o: Order) => (await confirm({ title: 'Anordnung löschen?', action: 'Löschen', danger: true })) && remove.mutate({ clientId: client.id, id: o.id })
  return (
    <Dialog open size="lg" onClose={onClose} title={`Anordnungen des Finanzamts, ${party.name}`} footer={<>{mayWrite && <Button icon={Plus} onClick={() => setEdit('new')}>Anordnung</Button>}<Button look="primary" onClick={onClose}>Fertig</Button></>}>
      <Table rows={party.orders} rowKey={(o) => o.id} empty={<p className="text-muted py-4">Es liegt keine Anordnung vor. Das Finanzamt des Empfängers kann den Steuerabzug für Einnahmen verlangen, die sonst frei wären, zum Beispiel für einen Grundstückskauf (§ 50a Abs. 7 EStG).</p>} columns={[
        { key: 'income', label: 'Einnahmen', render: (o) => <>{o.income || 'Alle Einnahmen'}{o.number && <span className="block text-sm text-muted">{o.number}</span>}</> },
        { key: 'orderedOn', label: 'Vom', type: 'date' }, { key: 'validTo', label: 'Bis', type: 'date', wide: true },
        { key: 'rate', label: 'Satz', type: 'number', render: (o) => `${(o.rate / 100).toLocaleString('de-DE')} %` }, { key: 'rhythm', label: 'Anmeldung', wide: true, render: (o) => (o.rhythm === 'month' ? 'Monatlich' : 'Vierteljährlich') },
        { key: 'menu', label: '', width: 48, sortable: false, render: (o) => (mayWrite ? <Menu trigger={(t) => <Button size="sm" look="quiet" icon={MoreHorizontal} aria-label="Aktionen" {...t} />} items={[{ label: 'Ändern', onSelect: () => setEdit(o) }, { label: 'Löschen', danger: true, onSelect: () => void drop(o) }]} /> : null) },
      ]} />
    </Dialog>
  )
}

function OrderDialog({ party, order, onClose }: { party: Party; order: Order | null; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState(() => order
    ? { number: order.number, orderedOn: order.orderedOn, validTo: order.validTo, income: order.income, rate: order.rate, rhythm: order.rhythm, state: order.state, taxNumber: order.taxNumber, taxOffice: order.taxOffice }
    : { number: '', orderedOn: today(), validTo: null as string | null, income: '', rate: orderRate(party.form), rhythm: 'quarter' as const, state: client.state, taxNumber: null as string | null, taxOffice: null as string | null })
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }) as typeof form)
  const save = api.withholding.saveOrder.useMutation({ success: 'Anordnung gespeichert', onSuccess: onClose })
  return (
    <Dialog open size="lg" onClose={onClose} title={order ? 'Anordnung ändern' : 'Neue Anordnung'} hint={party.name} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="order" busy={save.isPending}>Speichern</Button></>}>
      <Form id="order" className="grid gap-4" onSubmit={() => save.mutate({ clientId: client.id, id: order?.id, partyId: party.id, ...form })}>
        <Fields columns={3}>
          <Field label="Für welche Einnahmen"><TextInput value={form.income} onChange={(income) => set({ income })} placeholder="Kaufpreis Grundstück" /></Field>
          <Field label="Anordnung vom"><DateInput value={form.orderedOn} onChange={(orderedOn) => orderedOn && set({ orderedOn })} /></Field>
          <Field label="Aktenzeichen"><TextInput value={form.number} onChange={(number) => set({ number })} /></Field>
          <Field label="Steuersatz (%)" hint={`Nach dem Gesetz ${orderRate(party.form) / 100} %. Das Finanzamt darf davon abweichen.`}><NumberInput digits={2} value={form.rate / 100} onChange={(n) => set({ rate: Math.round((n ?? 0) * 100) })} /></Field>
          <Field label="Anmeldung"><Select value={form.rhythm} onChange={(rhythm) => set({ rhythm })} options={{ quarter: 'Vierteljährlich', month: 'Monatlich, wenn angeordnet' }} /></Field>
          <Field label="Gilt bis" hint="Leer, wenn offen"><DateInput value={form.validTo} onChange={(validTo) => set({ validTo })} /></Field>
        </Fields>
        <section className="grid gap-3"><h3 className="font-semibold">Finanzamt der Anordnung und Steuernummer des Empfängers</h3><Fields columns={3}><TaxFields value={form} onChange={(change) => set(change as Partial<typeof form>)} /></Fields></section>
      </Form>
    </Dialog>
  )
}
