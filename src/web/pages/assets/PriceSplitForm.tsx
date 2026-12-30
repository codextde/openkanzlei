import { useState } from 'react'
import { buildingKinds, priceSplitSource, type PropertyInput } from '~/core/assets/priceSplit.ts'
import { today } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Checkbox, DateInput, Details, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Segmented, Select, TextInput } from '../../kit/index.ts'
import { SplitResult } from './PriceSplits.tsx'

type Split = Out<'assets', 'priceSplits'>[number]
type Gaps<T> = { [K in keyof T]: T[K] extends number ? number | null : T[K] }
/** The form keeps all three procedures, so that switching loses nothing. */
interface Draft {
  name: string
  kind: string
  method: PropertyInput['method']
  price: number | null
  contract: string
  built: number | null
  area: number | null
  land: { area: number | null; value: number | null }[]
  share: [number | null, number | null]
  totalLife: number | null
  remainingLife: number | null
  comparison: Gaps<NonNullable<PropertyInput['comparison']>>
  income: Gaps<NonNullable<PropertyInput['income']>>
  cost: Gaps<NonNullable<PropertyInput['cost']>>
}
const flats = buildingKinds.find((k) => k.id === 'flats')!
const draftOf = (s?: Split): Draft => ({
  name: s?.name ?? '', kind: s ? '' : flats.id, method: s?.input.method ?? 'income', price: s?.input.price ?? null, contract: s?.input.contract ?? today(), built: s?.input.built ?? null, area: s?.input.area ?? null,
  land: [s?.input.land[0] ?? { area: null, value: null }, s?.input.land[1] ?? { area: null, value: null }], share: s?.input.share ?? [1, 1], totalLife: s?.input.totalLife ?? flats.life, remainingLife: s?.input.remainingLife ?? null,
  comparison: s?.input.comparison ?? { perMetre: null, extras: null },
  income: s?.input.income ?? { rent: null, units: 1, condominium: false, business: false, garages: null, interest: flats.interest },
  cost: s?.input.cost ?? { perMetre: null, conversion: null, outdoor: 3, index: null, regional: 1, market: 1, extras: null },
})
/** What the server takes, or null while something needed is missing. */
function inputOf(d: Draft): PropertyInput | null {
  const { comparison: v, income: r, cost: c } = d
  if (!d.price || !d.built || !d.area || !d.land[0]?.area || !d.land[0].value || !d.share[0] || !d.share[1] || !d.totalLife) return null
  const land = d.land.flatMap((l) => (l.area && l.value ? [{ area: l.area, value: l.value }] : []))
  const base = { method: d.method, price: d.price, contract: d.contract, built: d.built, area: d.area, land, share: [d.share[0], d.share[1]] as [number, number], totalLife: d.totalLife, remainingLife: d.remainingLife || null, comparison: null, income: null, cost: null }
  if (d.method === 'comparison') return v.perMetre ? { ...base, comparison: { perMetre: v.perMetre, extras: v.extras ?? 0 } } : null
  if (d.method === 'income') return r.rent && r.units && r.interest !== null ? { ...base, income: { ...r, rent: r.rent, units: r.units, garages: r.garages ?? 0, interest: r.interest } } : null
  return c.perMetre && c.conversion && c.index && c.regional && c.market ? { ...base, cost: { perMetre: c.perMetre, conversion: c.conversion, outdoor: c.outdoor ?? 0, index: c.index, regional: c.regional, market: c.market, extras: c.extras ?? 0 } } : null
}
const hints: Record<PropertyInput['method'], string> = {
  comparison: 'Für Eigentumswohnungen, Ein- und Zweifamilienhäuser, wenn der Gutachterausschuss Vergleichsfaktoren veröffentlicht.',
  income: 'Für Mietwohnhäuser, Geschäftshäuser und gemischt genutzte Grundstücke.',
  cost: 'Wenn weder Vergleichswerte noch eine übliche Miete vorliegen. Die Werte stehen in Anlage 4 der ImmoWertV und beim Statistischen Bundesamt.',
}

export function PriceSplitForm({ split, onClose, onSaved }: { split?: Split; onClose: () => void; onSaved: (id: number) => void }) {
  const client = useClient()
  const [d, setDraft] = useState(() => draftOf(split))
  const set = (change: Partial<Draft>) => setDraft({ ...d, ...change })
  const input = inputOf(d)
  const { data, error } = api.assets.previewPriceSplit.use(input ? { clientId: client.id, input } : false)
  const save = api.assets.savePriceSplit.useMutation({ success: 'Gespeichert', onSuccess: ({ id }) => onSaved(id) })
  const setLand = (n: number, change: Partial<Draft['land'][number]>) => set({ land: d.land.map((l, i) => (i === n ? { ...l, ...change } : l)) })
  const income = (change: Partial<Draft['income']>) => set({ income: { ...d.income, ...change } })
  const cost = (change: Partial<Draft['cost']>) => set({ cost: { ...d.cost, ...change } })
  const setKind = (id: string) => {
    const kind = buildingKinds.find((k) => k.id === id)
    if (kind) set({ kind: id, totalLife: kind.life, income: { ...d.income, interest: kind.interest, condominium: id === 'condominium', business: id === 'shop' || id === 'office' } })
  }
  return (
    <Dialog open size="lg" onClose={onClose} title={split ? split.name : 'Kaufpreis aufteilen'} hint={`Rechnet wie die ${priceSplitSource}`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="split" busy={save.isPending} disabled={!input || Boolean(error) || d.name.trim().length < 2}>Speichern</Button></>}>
      <Form id="split" className="grid grid-cols-1 gap-5" onSubmit={() => input && save.mutate({ clientId: client.id, id: split?.id, name: d.name, input })}>
        <Fields columns={3}>
          <Field label="Bezeichnung oder Adresse" className="sm:col-span-2"><TextInput value={d.name} onChange={(name) => set({ name })} placeholder="Etwa Musterstraße 1" autoFocus={!split} /></Field>
          <Field label="Kaufvertrag vom"><DateInput value={d.contract} onChange={(contract) => contract && set({ contract })} /></Field>
          <Field label="Kaufpreis" hint="Mit Nebenkosten wie Notar und Grunderwerbsteuer"><MoneyInput value={d.price} onChange={(price) => set({ price })} /></Field>
          <Field label="Art des Gebäudes"><Select value={d.kind} onChange={setKind} empty={split ? 'Unverändert' : undefined} options={buildingKinds.map((k) => ({ value: k.id, label: k.name }))} /></Field>
          <Field label="Baujahr" hint="Nach einer Kernsanierung ein späteres"><NumberInput digits={0} value={d.built} onChange={(built) => set({ built })} /></Field>
          <Field label="Wohn- oder Nutzfläche in m²"><NumberInput value={d.area} onChange={(area) => set({ area })} /></Field>
          <Field label="Grundstück in m²"><NumberInput value={d.land[0]!.area} onChange={(area) => setLand(0, { area })} /></Field>
          <Field label="Bodenrichtwert je m²" hint="Aus dem Portal BORIS des Landes, zum Tag des Kaufs"><MoneyInput value={d.land[0]!.value} onChange={(value) => setLand(0, { value })} /></Field>
        </Fields>
        <Details label="Miteigentum, zweite Fläche, Nutzungsdauer" open={Boolean(split && (d.share[0] !== d.share[1] || d.land[1]!.area || d.remainingLife))}>
          <Fields columns={3}>
            <Field label="Miteigentumsanteil" hint="Etwa 125 von 1000"><div className="flex items-center gap-2"><NumberInput aria-label="Anteil" value={d.share[0]} onChange={(v) => set({ share: [v, d.share[1]] })} /><span className="text-muted">von</span><NumberInput aria-label="Gesamte Anteile" value={d.share[1]} onChange={(v) => set({ share: [d.share[0], v] })} /></div></Field>
            <Field label="Weitere Fläche in m²" hint="Etwa Gartenland"><NumberInput value={d.land[1]!.area} onChange={(area) => setLand(1, { area })} /></Field>
            <Field label="Wert je m² dieser Fläche"><MoneyInput value={d.land[1]!.value} onChange={(value) => setLand(1, { value })} /></Field>
            <Field label="Gesamtnutzungsdauer in Jahren" hint="Anlage 1 ImmoWertV"><NumberInput digits={0} value={d.totalLife} onChange={(totalLife) => set({ totalLife })} /></Field>
            <Field label="Kürzere Restnutzungsdauer" hint="Nur mit Gutachten (§ 7 Abs. 4 Satz 2 EStG)"><NumberInput digits={0} value={d.remainingLife} onChange={(remainingLife) => set({ remainingLife })} /></Field>
          </Fields>
        </Details>
        <section className="grid grid-cols-1 gap-3">
          <h3 className="font-semibold">Verfahren</h3>
          <div><Segmented value={d.method} onChange={(method) => set({ method })} label="Verfahren" items={[{ value: 'comparison', label: 'Vergleichswert' }, { value: 'income', label: 'Ertragswert' }, { value: 'cost', label: 'Sachwert' }]} /></div>
          <p className="text-sm text-muted">{hints[d.method]}</p>
          {d.method === 'comparison' && (
            <Fields>
              <Field label="Vergleichswert je m² mit Boden"><MoneyInput value={d.comparison.perMetre} onChange={(perMetre) => set({ comparison: { ...d.comparison, perMetre } })} /></Field>
              <Field label="Wert der Stellplätze"><MoneyInput value={d.comparison.extras} onChange={(extras) => set({ comparison: { ...d.comparison, extras } })} /></Field>
            </Fields>
          )}
          {d.method === 'income' && (
            <>
              <Fields columns={4}>
                <Field label="Übliche Miete im Monat" hint="Kalt, ohne Umlagen"><MoneyInput value={d.income.rent} onChange={(rent) => income({ rent })} /></Field>
                <Field label="Wohnungen oder Einheiten"><NumberInput digits={0} value={d.income.units} onChange={(units) => income({ units })} /></Field>
                <Field label="Garagen und Stellplätze"><NumberInput digits={0} value={d.income.garages} onChange={(garages) => income({ garages })} /></Field>
                <Field label="Liegenschaftszins in Prozent" hint="Vom Gutachterausschuss, sonst der Wert für die Art des Gebäudes"><NumberInput value={d.income.interest} onChange={(interest) => income({ interest })} /></Field>
              </Fields>
              <div className="flex flex-wrap gap-x-6">
                <Checkbox checked={d.income.condominium} onChange={(condominium) => income({ condominium })} label="Eigentumswohnung" />
                <Checkbox checked={d.income.business} onChange={(business) => income({ business })} label="Gewerblich vermietet" />
              </div>
            </>
          )}
          {d.method === 'cost' && (
            <Fields columns={3}>
              <Field label="Normalherstellungskosten je m²" hint="Bruttogrundfläche, Preisstand 2010"><MoneyInput value={d.cost.perMetre} onChange={(perMetre) => cost({ perMetre })} /></Field>
              <Field label="Umrechnung auf Wohnfläche" hint="Bruttogrundfläche geteilt durch Wohnfläche"><NumberInput value={d.cost.conversion} onChange={(conversion) => cost({ conversion })} /></Field>
              <Field label="Baupreisindex" hint="Zum Tag des Kaufs, 2010 = 100"><NumberInput value={d.cost.index} onChange={(index) => cost({ index })} /></Field>
              <Field label="Außenanlagen in Prozent"><NumberInput value={d.cost.outdoor} onChange={(outdoor) => cost({ outdoor })} /></Field>
              <Field label="Regionalfaktor"><NumberInput value={d.cost.regional} onChange={(regional) => cost({ regional })} /></Field>
              <Field label="Sachwertfaktor" hint="Vom Gutachterausschuss"><NumberInput value={d.cost.market} onChange={(market) => cost({ market })} /></Field>
              <Field label="Wert der Stellplätze"><MoneyInput value={d.cost.extras} onChange={(extras) => cost({ extras })} /></Field>
            </Fields>
          )}
        </section>
        {error ? <Callout tone="bad" title={error.message} /> : input && data ? <SplitResult result={data} price={input.price} /> : <p className="text-sm text-faint border-t border-line pt-3">Die Aufteilung erscheint, sobald alle Werte feststehen.</p>}
      </Form>
    </Dialog>
  )
}
