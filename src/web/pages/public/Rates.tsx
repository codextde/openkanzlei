import { Percent, Plus } from 'lucide-react'
import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { salesVat, type SalesVat } from '~/core/public/vat.ts'
import { api, type Out } from '../../api.ts'
import { useCan } from '../../context.tsx'
import { Badge, Button, Card, confirm, DateInput, Empty, Field, Fields, NumberInput, Select, Sheet, Table, TextInput } from '../../kit/index.ts'
import { FormDialog, ProductInput, type TownScope } from './shared.tsx'

type RateData = Out<'public', 'rates'>
type Multiplier = RateData['multipliers'][number]
type Tariff = RateData['tariffs'][number]
const levyNames = { hundesteuer: 'Hundesteuer', wasser: 'Wasser', abwasser: 'Abwasser', abfall: 'Abfall', strassenreinigung: 'Straßenreinigung' }
const percent = (n: number) => `${n.toLocaleString('de-DE')} %`
const price = (n: number) => `${(n / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} €`

export function Rates(scope: TownScope) {
  const { clientId } = scope
  const { data } = api.public.rates.use({ clientId })
  const mayWrite = useCan('steuern:write')
  const [shown, setShown] = useState<string | null>(null)
  const [tariff, setTariff] = useState<Tariff | 'new' | null>(null)
  const multiplier = data?.multipliers.find((m) => m.key === shown)
  const charge = data?.tariffs.find((t) => t.key === shown)
  return (
    <>
      <Card title="Hebesätze" flush>
        <Table<Multiplier> rows={data?.multipliers} rowKey={(m) => m.key} onRow={(m) => setShown(m.key)} columns={[{ key: 'name', label: 'Steuer' }, { key: 'since', label: 'Seit', wide: true, value: (m) => m.rates[0]?.validFrom, render: (m) => (m.rates[0] ? formatDate(m.rates[0].validFrom) : '') }, { key: 'now', label: 'Hebesatz heute', type: 'number', render: (m) => (m.now === null ? <Badge>Nicht festgesetzt</Badge> : percent(m.now)) }]} />
      </Card>
      <Card title="Hundesteuer und Gebühren" flush actions={mayWrite && <Button size="sm" icon={Plus} onClick={() => setTariff('new')}>Satz anlegen</Button>}>
        <Table<Tariff>
          rows={data?.tariffs} rowKey={(t) => t.key} onRow={(t) => setShown(t.key)}
          columns={[{ key: 'name', label: 'Satz', render: (t) => <span className="block py-1">{t.name}<span className="block text-sm text-muted">{t.key}</span></span> }, { key: 'levyName', label: 'Abgabe' }, { key: 'mode', label: 'Bemessung', wide: true, value: (t) => (t.mode === 'use' ? `Je ${t.unit || 'Einheit'} Verbrauch` : `Je ${t.unit || 'Einheit'} und Jahr`) }, { key: 'due', label: 'Fällig', wide: true, value: (t) => (t.due === 'quarter' ? 'Vierteljährlich' : t.due.split('-').reverse().join('.') + '.') }, { key: 'now', label: 'Heute', type: 'number', render: (t) => (t.now === null ? <Badge tone="warn">Betrag fehlt</Badge> : price(t.now)) }]}
          empty={<Empty icon={Percent} title="Noch keine Gebührensätze">Legen Sie hier an, was die Satzungen festsetzen: Hundesteuer, Schmutzwasser, Restmüll.</Empty>}
        />
      </Card>
      {(multiplier || charge) && <RateSheet clientId={clientId} name={(multiplier ?? charge)!.name} rateKey={multiplier ? multiplier.key : `tarif:${charge!.key}`} rates={(multiplier ?? charge)!.rates} money={!multiplier} mayWrite={mayWrite} day={scope.day} onEdit={charge ? () => { setTariff(charge); setShown(null) } : undefined} onClose={() => setShown(null)} />}
      {tariff && <TariffDialog scope={scope} tariff={tariff === 'new' ? null : tariff} onClose={() => setTariff(null)} />}
    </>
  )
}

function RateSheet({ clientId, name, rateKey, rates, money, mayWrite, day, onEdit, onClose }: { clientId: number; name: string; rateKey: string; rates: Multiplier['rates']; money: boolean; mayWrite: boolean; day: string; onEdit?: () => void; onClose: () => void }) {
  const [form, setForm] = useState({ validFrom: `${Number(day.slice(0, 4)) + 1}-01-01` as string | null, value: null as number | null, law: '' })
  const [adding, setAdding] = useState(false)
  const save = api.public.saveRate.useMutation({ success: 'Satz eingetragen', onSuccess: () => setAdding(false) })
  const remove = api.public.removeRate.useMutation({ success: 'Gelöscht' })
  return (
    <Sheet open size="sm" title={name} onClose={onClose} footer={mayWrite && <>{onEdit && <Button onClick={onEdit}>Angaben ändern</Button>}<Button look="primary" onClick={() => setAdding(true)}>Neuen Satz eintragen</Button></>}>
      <Table rows={rates} rowKey={(r) => r.id} columns={[{ key: 'validFrom', label: 'Gilt ab', type: 'date' }, { key: 'law', label: 'Grundlage', value: (r) => r.law ?? '' }, { key: 'value', label: 'Satz', type: 'number', render: (r) => (money ? price(r.value) : percent(r.value)) }, { key: 'x', label: '', width: 90, sortable: false, render: (r) => mayWrite && <Button size="sm" look="quiet" onClick={async () => { if (await confirm({ title: 'Satz löschen?', action: 'Löschen', danger: true })) remove.mutate({ clientId, id: r.id }) }}>Löschen</Button> }]} empty={<Empty title="Noch kein Satz">Tragen Sie ein, was der Rat beschlossen hat.</Empty>} />
      {adding && (
        <FormDialog size="sm" title={name} action="Eintragen" busy={save.isPending} disabled={!form.validFrom || form.value === null} onClose={() => setAdding(false)} onSubmit={() => save.mutate({ clientId, key: rateKey, validFrom: form.validFrom!, value: money ? Math.round(form.value! * 10_000) / 100 : form.value!, law: form.law || null })}>
          <Fields>
            <Field label="Gilt ab"><DateInput value={form.validFrom} onChange={(validFrom) => setForm({ ...form, validFrom })} /></Field>
            <Field label={money ? 'Betrag in Euro' : 'Hebesatz in Prozent'}><NumberInput digits={money ? 4 : 0} value={form.value} onChange={(value) => setForm({ ...form, value })} /></Field>
          </Fields>
          <Field label="Satzung" hint="Steht im Bescheid unter Rechtsgrundlagen."><TextInput value={form.law} onChange={(law) => setForm({ ...form, law })} placeholder="Hebesatzsatzung vom 12.12.2025" /></Field>
        </FormDialog>
      )}
    </Sheet>
  )
}

function TariffDialog({ scope: { clientId, info }, tariff, onClose }: { scope: TownScope; tariff: Tariff | null; onClose: () => void }) {
  const [form, setForm] = useState({ key: tariff?.key ?? '', name: tariff?.name ?? '', levy: tariff?.levy ?? ('abwasser' as Tariff['levy']), unit: tariff?.unit ?? '', mode: tariff?.mode ?? ('yearly' as const), due: tariff?.due ?? 'quarter', product: tariff?.product ?? '', law: tariff?.law ?? '', vat: tariff?.vat ?? null as SalesVat | null })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const save = api.public.saveTariff.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  return (
    <FormDialog title={tariff ? 'Satz bearbeiten' : 'Satz anlegen'} action="Speichern" busy={save.isPending} disabled={!form.key || !form.name || !form.product} onClose={onClose} onSubmit={() => save.mutate({ clientId, id: tariff?.id, ...form, law: form.law || null })}>
      <Fields>
        <Field label="Name im Bescheid"><TextInput value={form.name} onChange={(name) => set({ name })} placeholder="Schmutzwasser" /></Field>
        <Field label="Kürzel" hint="Kleinbuchstaben und Ziffern"><TextInput value={form.key} disabled={Boolean(tariff)} onChange={(key) => set({ key })} placeholder="schmutzwasser" /></Field>
        <Field label="Abgabe"><Select value={form.levy} onChange={(levy) => set({ levy: levy ?? 'abwasser' })} options={levyNames} /></Field>
        <Field label="Produkt"><ProductInput info={info} value={form.product} onChange={(product) => set({ product })} /></Field>
        <Field label="Bemessung"><Select value={form.mode} onChange={(mode) => set({ mode: mode ?? 'yearly' })} options={{ yearly: 'Betrag im Jahr', use: 'Nach Verbrauch' }} /></Field>
        <Field label="Einheit"><TextInput value={form.unit} onChange={(unit) => set({ unit })} placeholder={form.mode === 'use' ? 'm³' : 'Tonne'} /></Field>
        <Field label="Fällig"><Select value={form.due} onChange={(due) => set({ due: due ?? 'quarter' })} options={{ quarter: 'Vierteljährlich zur Monatsmitte', '02-15': 'Einmal am 15. Februar', '07-01': 'Einmal am 1. Juli' }} /></Field>
        <Field label="Satzung"><TextInput value={form.law} onChange={(law) => set({ law })} /></Field>
        {info.config.vat && <Field label="Umsatzsteuer" hint="Der Satz enthält sie. Der Bescheid weist sie aus."><Select<SalesVat> value={form.vat} empty="Ohne" onChange={(vat) => set({ vat: vat || null })} options={salesVat} /></Field>}
      </Fields>
    </FormDialog>
  )
}
