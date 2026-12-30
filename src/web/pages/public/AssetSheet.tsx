import { Hammer, LogOut, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { under } from '~/core/public/accounts.ts'
import { api } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { AccountInput, Button, Card, confirm, DateInput, Empty, Facts, Field, Fields, Menu, MoneyInput, Select, Sheet, Table, TextInput } from '../../kit/index.ts'
import { AssetDialog, LifeFields, lifeOf, type LifeValue } from './AssetDialog.tsx'
import { type Asset, type MissingOrder, years } from './Assets.tsx'
import { FormDialog, PersonInput, type PersonValue, type TownScope } from './shared.tsx'

type Step = 'edit' | 'grant' | 'dispose' | 'extend' | 'finish'
export function AssetSheet({ scope, asset: a, missing, onClose }: { scope: TownScope; asset: Asset; missing: MissingOrder[]; onClose: () => void }) {
  const { clientId, info } = scope
  const [step, setStep] = useState<Step | null>(null)
  const mayWrite = useCan('rewe:write')
  const removeGrant = api.public.removeGrant.useMutation({ success: 'Sonderposten gelöscht' })
  const remove = api.public.removeAsset.useMutation({ success: 'Anlage gelöscht', onSuccess: onClose })
  const building = under(info.building, a.account)
  const done = () => setStep(null)
  return (
    <Sheet
      open title={a.name} hint={`Anlage ${a.nr}`} onClose={onClose}
      footer={mayWrite && !a.disposedOn && <>
        <Menu trigger={(p) => <Button {...p}>Mehr</Button>} items={[
          building && { label: 'Nachträgliche Kosten', icon: Plus, onSelect: () => setStep('extend') }, { label: 'Abgang eintragen', icon: LogOut, onSelect: () => setStep('dispose') },
          { label: 'Löschen', icon: Trash2, danger: true, onSelect: async () => { if (await confirm({ title: 'Anlage löschen?', text: 'Das geht nur, solange nichts gebucht ist. Sonst tragen Sie einen Abgang ein.', action: 'Löschen', danger: true })) remove.mutate({ clientId, id: a.id }) } },
        ]} />
        {building && <Button icon={Hammer} onClick={() => setStep('finish')}>Fertigstellen</Button>}
        <Button look="primary" icon={Pencil} onClick={() => setStep('edit')}>Bearbeiten</Button>
      </>}
    >
      <div className="flex flex-col gap-4">
        <Facts items={[
          ['Konto', `${a.account} ${a.accountName}`], ['Produkt', `${a.product} ${info.products.find((p) => p.nr === a.product)?.name ?? ''}`], ['Zugang', formatDate(a.acquired)], ['Kosten', formatEuro(a.cost)],
          ...(building ? [] : [['Nutzung seit', formatDate(a.start)], ['Nutzungsdauer', years(a.months)]] as [string, string][]), ...(a.lifeReason ? [['Abweichung begründet', a.lifeReason] as [string, string]] : []),
          ['Abschreibung im Jahr', formatEuro(a.wear)], ['Buchwert', formatEuro(a.value)], ...(a.location ? [['Standort', a.location] as [string, string]] : []), ...(a.disposedOn ? [['Abgang', `${formatDate(a.disposedOn)}, ${a.disposalNote ?? ''}`] as [string, string]] : []), ...(a.note ? [['Notiz', a.note] as [string, string]] : []),
        ]} />
        <Card title="Sonderposten" flush actions={mayWrite && !a.disposedOn && <Button size="sm" icon={Plus} onClick={() => setStep('grant')}>Eintragen</Button>}>
          <Table rows={a.grants} rowKey={(g) => g.id} columns={[{ key: 'name', label: 'Zuwendung oder Beitrag' }, { key: 'amount', label: 'Erhalten', type: 'money', wide: true }, { key: 'value', label: 'Rest', type: 'money' }, { key: 'x', label: '', width: 50, sortable: false, render: (g) => mayWrite && <Button size="sm" look="quiet" icon={Trash2} aria-label="Sonderposten löschen" onClick={() => removeGrant.mutate({ clientId, id: g.id })} /> }]} empty={<Empty title="Keine Zuwendungen">Zuwendungen und Beiträge lösen sich über dieselbe Dauer auf wie die Anlage.</Empty>} />
        </Card>
      </div>
      {step === 'edit' && <AssetDialog scope={scope} asset={a} onClose={done} />}
      {step === 'grant' && <GrantDialog scope={scope} asset={a} onClose={done} />}
      {step === 'dispose' && <DisposeDialog scope={scope} asset={a} onClose={done} />}
      {step === 'extend' && <ExtendDialog scope={scope} asset={a} missing={missing} onClose={done} />}
      {step === 'finish' && <FinishDialog scope={scope} asset={a} onClose={done} />}
    </Sheet>
  )
}
interface StepProps {
  scope: TownScope
  asset: Asset
  onClose: () => void
}

function GrantDialog({ scope: { clientId, info }, asset, onClose }: StepProps) {
  const [form, setForm] = useState({ name: '', account: '', amount: null as number | null, start: asset.start as string | null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.saveGrant.useMutation({ success: 'Sonderposten gespeichert', onSuccess: onClose })
  return (
    <FormDialog title="Sonderposten eintragen" action="Speichern" busy={save.isPending} disabled={!form.name || !form.account || !form.amount || !form.start} onClose={onClose} onSubmit={() => save.mutate({ clientId, assetId: asset.id, ...form, amount: form.amount!, start: form.start! })}>
      <Field label="Bezeichnung"><TextInput value={form.name} onChange={(name) => set({ name })} placeholder="Landeszuwendung Straßenbau" /></Field>
      <Field label="Konto" hint={`Sonderposten beginnen mit ${info.grants.join(', ')}. Das Geld selbst kommt über eine Annahmeanordnung auf dieses Konto.`}><AccountInput only="ledger" value={form.account} onChange={(account) => set({ account })} /></Field>
      <Fields>
        <Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} /></Field>
        <Field label="Auflösung ab"><DateInput value={form.start} onChange={(start) => set({ start })} /></Field>
      </Fields>
    </FormDialog>
  )
}

function DisposeDialog({ scope: { clientId, day }, asset, onClose }: StepProps) {
  const [form, setForm] = useState({ date: day as string | null, note: '', proceeds: null as number | null })
  const [person, setPerson] = useState<PersonValue>({ partnerId: null, person: null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.dispose.useMutation({ success: 'Abgang gebucht', onSuccess: onClose })
  return (
    <FormDialog title="Abgang eintragen" hint="Gewinn oder Verlust geht direkt in die allgemeine Rücklage, nicht in das Jahresergebnis." action="Buchen" busy={save.isPending} disabled={!form.date || form.note.trim().length < 3 || Boolean(form.proceeds && !person.partnerId && !person.person?.name)} onClose={onClose} onSubmit={() => save.mutate({ clientId, id: asset.id, date: form.date!, note: form.note, proceeds: form.proceeds ?? 0, ...person })}>
      <Fields>
        <Field label="Datum"><DateInput value={form.date} onChange={(date) => set({ date })} /></Field>
        <Field label="Verkaufspreis" hint="Leer, wenn nichts dafür kommt"><MoneyInput value={form.proceeds} onChange={(proceeds) => set({ proceeds })} /></Field>
      </Fields>
      <Field label="Grund"><TextInput value={form.note} onChange={(note) => set({ note })} placeholder="Verkauft, verschrottet, zerstört" /></Field>
      {Boolean(form.proceeds) && <PersonInput value={person} onChange={setPerson} />}
    </FormDialog>
  )
}

function ExtendDialog({ scope: { clientId, day }, asset, missing, onClose }: StepProps & { missing: MissingOrder[] }) {
  const orders = missing.filter((m) => m.account === asset.account)
  const [form, setForm] = useState({ date: day as string | null, amount: null as number | null, orderId: null as number | null })
  const save = api.public.extend.useMutation({ success: 'Kosten ergänzt', onSuccess: onClose })
  return (
    <FormDialog size="sm" title="Nachträgliche Kosten" hint="Alles, was bis zur Fertigstellung dazukommt." action="Ergänzen" busy={save.isPending} disabled={!form.date || !form.amount} onClose={onClose} onSubmit={() => save.mutate({ clientId, id: asset.id, date: form.date!, amount: form.amount!, orderId: form.orderId })}>
      {orders.length > 0 && <Field label="Anordnung"><Select value={form.orderId} empty="Ohne" onChange={(id) => { const o = orders.find((x) => x.id === id); setForm(o ? { date: o.date, amount: o.amount, orderId: o.id } : { ...form, orderId: null }) }} options={orders.map((o) => ({ value: o.id, label: `${o.nr}: ${o.text}` }))} /></Field>}
      <Fields>
        <Field label="Datum"><DateInput value={form.date} onChange={(date) => setForm({ ...form, date })} /></Field>
        <Field label="Betrag"><MoneyInput value={form.amount} onChange={(amount) => setForm({ ...form, amount })} /></Field>
      </Fields>
    </FormDialog>
  )
}

function FinishDialog({ scope: { clientId, day }, asset, onClose }: StepProps) {
  const [form, setForm] = useState({ date: day as string | null, account: '' })
  const [life, setLife] = useState<LifeValue>({ lifeKey: '', life: null, lifeReason: '' })
  const save = api.public.finish.useMutation({ success: 'Anlage in Betrieb genommen', onSuccess: onClose })
  return (
    <FormDialog title="Fertigstellen" hint={`${asset.name}, bisher ${formatEuro(asset.cost)}`} action="Umbuchen" busy={save.isPending} disabled={!form.date || !form.account} onClose={onClose} onSubmit={() => save.mutate({ clientId, id: asset.id, date: form.date!, account: form.account, ...lifeOf(life) })}>
      <Fields>
        <Field label="In Betrieb seit"><DateInput value={form.date} onChange={(date) => setForm({ ...form, date })} /></Field>
        <Field label="Endgültiges Konto"><AccountInput only="ledger" value={form.account} onChange={(account) => setForm({ ...form, account })} /></Field>
      </Fields>
      <LifeFields clientId={clientId} value={life} onChange={setLife} />
    </FormDialog>
  )
}
