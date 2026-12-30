import { useState } from 'react'
import { api } from '../../api.ts'
import { Button, Combobox, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import type { GroupData } from './GroupView.tsx'
import { memberOn } from './StepForm.tsx'

export const Footer = ({ form, busy, ready, onClose, onRemove }: { form: string; busy: boolean; ready: boolean; onClose: () => void; onRemove?: () => void }) => (
  <>
    {onRemove && <Button look="danger" className="mr-auto" onClick={onRemove}>Entfernen</Button>}
    <Button onClick={onClose}>Abbrechen</Button>
    <Button look="primary" type="submit" form={form} disabled={!ready} busy={busy}>Speichern</Button>
  </>
)
const companyOptions = (group: GroupData) => group.companies.map((c) => ({ value: c.id, label: c.name }))

export function LinkForm({ group, onClose }: { group: GroupData; onClose: () => void }) {
  const [form, setForm] = useState({ clientId: group.companies[0]!.id, account: '', otherId: group.companies[1]?.id ?? group.companies[0]!.id })
  const accounts = api.costing.linkAccounts.use({ groupId: group.id, clientId: form.clientId })
  const save = api.costing.saveLink.useMutation({ success: 'Konto verknüpft', onSuccess: onClose })
  return (
    <Dialog open title="Konto verknüpfen" hint="Personenkonto oder ein Sachkonto für verbundene Unternehmen" onClose={onClose} footer={<Footer form="link" busy={save.isPending} ready={Boolean(form.account)} onClose={onClose} />}>
      <Form id="link" onSubmit={() => save.mutate({ groupId: group.id, ...form })}>
        <Fields>
          <Field label="In den Büchern von"><Select value={form.clientId} onChange={(clientId) => setForm({ ...form, clientId, account: '' })} options={companyOptions(group)} /></Field>
          <Field label="Konto"><Combobox value={form.account} onChange={(account) => setForm({ ...form, account })} options={(accounts.data ?? []).map((a) => ({ value: a.nr, label: a.name }))} /></Field>
          <Field label="Steht für"><Select value={form.otherId} onChange={(otherId) => setForm({ ...form, otherId })} options={companyOptions(group)} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

const stockPositions = { 'aktiva.B.I.1': 'Roh-, Hilfs- und Betriebsstoffe', 'aktiva.B.I.2': 'Unfertige Erzeugnisse', 'aktiva.B.I.3': 'Fertige Erzeugnisse und Waren', 'aktiva.A.II.2': 'Technische Anlagen und Maschinen', 'aktiva.A.II.3': 'Betriebs- und Geschäftsausstattung' }

export function StockForm({ group: all, end, stock, positions = stockPositions, onClose }: { group: GroupData; end: string; stock: GroupData['stocks'][number] | null; positions?: Record<string, string>; onClose: () => void }) {
  // Companies at cost and those that are sold have no part in the profits of the group.
  const apart = new Set(all.members.map((m) => memberOn(m, stock?.year ?? end)).filter((m) => m.method === 'cost' || m.share === 0).map((m) => m.clientId))
  const group = { ...all, companies: all.companies.filter((c) => !apart.has(c.id)) }
  const [form, setForm] = useState(() => ({ year: stock?.year ?? end, sellerId: stock?.sellerId ?? group.companies[1]?.id ?? group.companies[0]!.id, buyerId: stock?.buyerId ?? group.companies[0]!.id, position: stock?.position ?? ('aktiva.B.I.3' in positions ? 'aktiva.B.I.3' : Object.keys(positions)[0]!), amount: (stock?.amount ?? null) as number | null, margin: (stock?.margin ?? null) as number | null }))
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.costing.saveStock.useMutation({ success: 'Bestand gespeichert', onSuccess: onClose })
  const remove = api.costing.removeStock.useMutation({ success: 'Bestand gelöscht', onSuccess: onClose })
  return (
    <Dialog open title={stock ? 'Bestand ändern' : 'Bestand eintragen'} hint="Ware aus dem Konzern, die am Stichtag noch da ist. Bei at equity bewerteten Unternehmen zählt der Anteil des Konzerns." onClose={onClose} footer={<Footer form="stock" busy={save.isPending} ready={Boolean(form.amount && form.margin)} onClose={onClose} onRemove={stock ? () => remove.mutate({ groupId: group.id, id: stock.id }) : undefined} />}>
      <Form id="stock" onSubmit={() => form.amount && form.margin && save.mutate({ groupId: group.id, id: stock?.id, year: form.year, sellerId: form.sellerId, buyerId: form.buyerId, position: form.position, amount: form.amount, margin: form.margin })}>
        <Fields>
          <Field label="Verkauft von"><Select value={form.sellerId} onChange={(sellerId) => set({ sellerId })} options={companyOptions(group)} /></Field>
          <Field label="Liegt bei"><Select value={form.buyerId} onChange={(buyerId) => set({ buyerId })} options={companyOptions(group)} /></Field>
          <Field label="Position"><Select value={form.position} onChange={(position) => set({ position })} options={positions} /></Field>
          <Field label="Wert zum Preis des Verkäufers"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
          <Field label="Gewinn darin in Prozent" hint="Anteil am Verkaufspreis, nicht Aufschlag auf die Kosten."><NumberInput value={form.margin} onChange={(margin) => set({ margin })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}

export function AdjustmentForm({ group, end, onClose }: { group: GroupData; end: string; onClose: () => void }) {
  const [form, setForm] = useState({ text: '', debit: '', credit: '', amount: null as number | null })
  const positions = api.costing.positionList.use()
  const options = (positions.data ?? []).map((p) => ({ value: p.id, label: p.label }))
  const save = api.costing.saveAdjustment.useMutation({ success: 'Anpassung gespeichert', onSuccess: onClose })
  const ready = Boolean(form.text.trim() && form.debit && form.credit && form.amount)
  return (
    <Dialog open title="Anpassung eintragen" hint="Gilt nur im Konzernabschluss dieses Jahres" onClose={onClose} footer={<Footer form="adjustment" busy={save.isPending} ready={ready} onClose={onClose} />}>
      <Form id="adjustment" onSubmit={() => form.amount && save.mutate({ groupId: group.id, year: end, text: form.text, debit: form.debit, credit: form.credit, amount: form.amount })}>
        <Fields columns={1}>
          <Field label="Text"><TextInput value={form.text} onChange={(text) => setForm({ ...form, text })} autoFocus /></Field>
          <Field label="Soll"><Select value={form.debit || null} onChange={(debit) => setForm({ ...form, debit })} options={options} /></Field>
          <Field label="Haben"><Select value={form.credit || null} onChange={(credit) => setForm({ ...form, credit })} options={options} /></Field>
          <Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => setForm({ ...form, amount })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
