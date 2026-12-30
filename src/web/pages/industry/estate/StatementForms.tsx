import { useState } from 'react'
import { co2Split } from '~/core/industry/estate/co2.ts'
import { type CostKey, costKeys, costKind, costKinds } from '~/core/industry/estate/costs.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { Button, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextInput } from '../../../kit/index.ts'
import type { Data, Loaded } from './Statement.tsx'

interface Props { s: Loaded; saving: boolean; onSave: (data: Data) => void; onClose: () => void }
type Line = Data['lines'][number]
const pick = (keys: CostKey[]) => Object.fromEntries(keys.map((k) => [k, costKeys[k]])) as Record<CostKey, string>

export function LineForm({ s, line, saving, onSave, onClose }: Props & { line: Line | null }) {
  const weg = s.object.kind === 'weg'
  const [form, setForm] = useState<Omit<Line, 'amount'> & { amount: number | null }>(() => line ?? { id: `t${Date.now().toString(36)}`, kind: weg ? null : 1, text: weg ? '' : costKind(1)!.name, amount: null, key: weg ? 'mea' : 'area', unitId: null, services: 0, craftsmen: 0 })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const units = [...new Map(s.parties.map((p) => [p.unitId, p.unit]))].map(([value, label]) => ({ value, label }))
  const others = s.data.lines.filter((l) => l.id !== form.id)
  const choose = (value: string) => {
    const kind = costKind(Number(value))
    set({ kind: kind?.nr ?? null, ...(line ? {} : { text: kind?.name ?? '', key: weg ? 'mea' : (kind?.key ?? 'area') }) })
  }
  return (
    <Dialog
      open title={line ? line.text : 'Kosten hinzufügen'} onClose={onClose}
      footer={<>{line && <Button look="danger" className="mr-auto" onClick={() => onSave({ ...s.data, lines: others })}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="line" busy={saving}>Speichern</Button></>}
    >
      <Form id="line" onSubmit={() => onSave({ ...s.data, lines: line ? s.data.lines.map((l) => (l.id === line.id ? { ...form, amount: form.amount ?? 0 } : l)) : [...s.data.lines, { ...form, amount: form.amount ?? 0 }] })}>
        <Fields>
          <Field label="Kostenart"><Select value={form.kind === null ? '0' : String(form.kind)} onChange={choose} options={[...(weg ? [{ value: '0', label: 'Kosten der Gemeinschaft' }] : []), ...costKinds.map((k) => ({ value: String(k.nr), label: `${k.nr}. ${k.name}` }))]} /></Field>
          <Field label="Text in der Abrechnung"><TextInput value={form.text} onChange={(text) => set({ text })} /></Field>
          <Field label="Betrag mit Umsatzsteuer"><MoneyInput value={form.amount} onChange={(amount) => set({ amount })} autoFocus /></Field>
          <Field label="Verteilung nach" hint={form.key === 'persons' ? 'Leere Wohnungen zählen mit einer Person' : undefined}><Select value={form.key} onChange={(key) => set({ key })} options={weg ? pick(['mea', 'units', 'area', 'heat', 'hotWater', 'water', 'direct']) : pick(['area', 'persons', 'units', 'heat', 'hotWater', 'water', 'direct'])} /></Field>
          {form.key === 'direct' && <Field label="Einheit"><Select value={form.unitId} onChange={(id) => set({ unitId: Number(id) || null })} options={units} empty="Bitte wählen" /></Field>}
          <Field label="Darin Lohn für Dienste" hint="Zum Beispiel Reinigung, Garten, Hauswart"><MoneyInput value={form.services} onChange={(v) => set({ services: v ?? 0 })} /></Field>
          <Field label="Darin Lohn für Handwerker" hint="Zum Beispiel Schornsteinfeger, Wartung"><MoneyInput value={form.craftsmen} onChange={(v) => set({ craftsmen: v ?? 0 })} /></Field>
        </Fields>
        <p className="mt-3 text-muted">{weg ? 'Ohne anderen Beschluss gelten die Miteigentumsanteile (§ 16 Abs. 2 WEG).' : 'Es gilt der Schlüssel aus dem Mietvertrag. Steht dort nichts, gilt die Wohnfläche (§ 556a BGB). Verwaltung und Reparaturen zahlt der Vermieter (§ 1 Abs. 2 BetrKV).'} Den Lohn bekommen die Bewohner für ihre Steuererklärung bescheinigt (§ 35a EStG). Tragen Sie dort nur ein, was überwiesen ist.</p>
      </Form>
    </Dialog>
  )
}

export function Co2Form({ s, saving, onSave, onClose }: Props) {
  const [form, setForm] = useState({ kg: s.data.co2?.kg ?? (null as number | null), cost: s.data.co2?.cost ?? (null as number | null) })
  const area = sum(Object.values(s.areas))
  const split = form.kg && form.cost ? co2Split({ kg: form.kg, cost: form.cost, area, from: s.from, to: s.to, shop: Boolean(s.object.shop), limits: s.object.limits }) : null
  return (
    <Dialog
      open title="CO2-Kosten der Heizung" onClose={onClose}
      footer={<>{s.data.co2 && <Button look="danger" className="mr-auto" onClick={() => onSave({ ...s.data, co2: null })}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="co2" busy={saving} disabled={!split}>Speichern</Button></>}
    >
      <Form id="co2" onSubmit={() => onSave({ ...s.data, co2: { kg: form.kg ?? 0, cost: form.cost ?? 0 } })}>
        <p className="mb-3 text-muted">Beides steht auf der Rechnung des Lieferanten (§ 3 CO2KostAufG).</p>
        <Fields>
          <Field label="CO2 in kg"><NumberInput value={form.kg} onChange={(kg) => setForm({ ...form, kg })} autoFocus /></Field>
          <Field label="CO2-Kosten"><MoneyInput value={form.cost} onChange={(cost) => setForm({ ...form, cost })} /></Field>
        </Fields>
        {split && <p className="mt-3">{split.perArea.toLocaleString('de-DE')} kg je m²: Der Vermieter trägt {split.percent.toLocaleString('de-DE')} %, das sind {formatEuro(split.landlord)}. Die Mieter tragen {formatEuro(split.tenants)}.</p>}
      </Form>
    </Dialog>
  )
}
