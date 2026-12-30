import { useMemo, useState } from 'react'
import { under } from '~/core/public/accounts.ts'
import { api } from '../../api.ts'
import { AccountInput, Callout, Combobox, DateInput, Field, Fields, MoneyInput, NumberInput, TextArea, TextInput } from '../../kit/index.ts'
import type { Asset, MissingOrder } from './Assets.tsx'
import { FormDialog, ProductInput, type TownScope } from './shared.tsx'

export interface LifeValue {
  lifeKey: string
  /** Years; null for land and art, which do not wear out. */
  life: number | null
  lifeReason: string
}
export const lifeOf = (v: LifeValue) => ({ lifeKey: v.lifeKey || null, months: v.life ? Math.round(v.life * 12) : null, lifeReason: v.lifeReason || null })

/** Useful life from the table of the state; other lives need a reason. */
export function LifeFields({ clientId, value, onChange }: { clientId: number; value: LifeValue; onChange: (value: LifeValue) => void }) {
  const { data } = api.public.lives.use({ clientId })
  const options = useMemo(() => (data?.lives ?? []).map((l) => ({ value: l.key, label: l.name, note: `${l.group || l.section}, ${l.from === l.to ? l.from : `${l.from} bis ${l.to}`} Jahre` })), [data])
  const life = data?.lives.find((l) => l.key === value.lifeKey)
  const outside = life && value.life !== null && (value.life < life.from || value.life > life.to)
  return (
    <>
      {options.length > 0 && <Field label="Art nach der Tabelle" hint={data?.source}><Combobox value={value.lifeKey} onChange={(lifeKey) => { const l = data?.lives.find((x) => x.key === lifeKey); onChange({ ...value, lifeKey, life: l ? l.to : value.life }) }} placeholder="Zum Beispiel Straße, Löschfahrzeug" options={options} /></Field>}
      <Field label="Nutzungsdauer in Jahren" hint={life ? `Die Tabelle sieht ${life.from === life.to ? life.from : `${life.from} bis ${life.to}`} Jahre vor.` : 'Leer lassen, wenn sich die Anlage nicht abnutzt, etwa Grund und Boden.'}><NumberInput value={value.life} onChange={(n) => onChange({ ...value, life: n })} /></Field>
      {outside && <Field label="Begründung der Abweichung" hint={`Steht im Anhang, ${data?.law}.`}><TextInput value={value.lifeReason} onChange={(lifeReason) => onChange({ ...value, lifeReason })} /></Field>}
    </>
  )
}

export function AssetDialog({ scope: { clientId, day, info }, asset, order, onClose }: { scope: TownScope; asset?: Asset; order?: MissingOrder; onClose: () => void }) {
  const [form, setForm] = useState({ name: asset?.name ?? order?.text ?? '', account: asset?.account ?? order?.account ?? '', product: asset?.product ?? order?.product ?? '', acquired: (asset?.acquired ?? order?.date ?? day) as string | null, start: (asset?.start ?? order?.date ?? day) as string | null, cost: asset?.cost ?? order?.amount ?? null, location: asset?.location ?? '', note: asset?.note ?? '' })
  const [life, setLife] = useState<LifeValue>({ lifeKey: asset?.lifeKey ?? '', life: asset?.months ? asset.months / 12 : null, lifeReason: asset?.lifeReason ?? '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const building = under(info.building, form.account)
  const save = api.public.saveAsset.useMutation({ success: 'Anlage gespeichert', onSuccess: onClose })
  const submit = () => save.mutate({ clientId, id: asset?.id, ...form, acquired: form.acquired!, start: building ? form.acquired! : form.start!, cost: form.cost!, location: form.location || null, note: form.note || null, orderId: asset?.orderId ?? order?.id ?? null, ...(building ? { lifeKey: null, months: null, lifeReason: null } : lifeOf(life)) })
  return (
    <FormDialog title={asset ? 'Anlage bearbeiten' : 'Anlage erfassen'} hint={order && `Anordnung ${order.nr}`} action="Speichern" busy={save.isPending} disabled={!form.name || !form.account || !form.product || !form.cost || !form.acquired || (!building && !form.start)} onClose={onClose} onSubmit={submit}>
      <Field label="Bezeichnung"><TextInput value={form.name} onChange={(name) => set({ name })} /></Field>
      <Fields>
        <Field label="Konto" hint="Beginnt mit 0"><AccountInput only="ledger" value={form.account} onChange={(account) => set({ account })} /></Field>
        <Field label="Produkt"><ProductInput info={info} value={form.product} onChange={(product) => set({ product })} /></Field>
        <Field label="Anschaffungs- oder Herstellungskosten"><MoneyInput value={form.cost} onChange={(cost) => set({ cost })} /></Field>
        <Field label="Zugang"><DateInput value={form.acquired} onChange={(acquired) => set({ acquired, start: form.start && acquired && form.start < acquired ? acquired : form.start })} /></Field>
        {!building && <Field label="Nutzung seit"><DateInput value={form.start} onChange={(start) => set({ start })} /></Field>}
        <Field label="Standort"><TextInput value={form.location} onChange={(location) => set({ location })} /></Field>
      </Fields>
      {building ? <Callout>Anlagen im Bau werden noch nicht abgeschrieben. Nach der Fertigstellung ziehen Sie sie auf ihr Konto um.</Callout> : <LifeFields clientId={clientId} value={life} onChange={setLife} />}
      <Field label="Notiz"><TextArea rows={2} value={form.note} onChange={(note) => set({ note })} /></Field>
    </FormDialog>
  )
}
