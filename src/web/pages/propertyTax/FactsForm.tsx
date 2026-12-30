import { type ReactNode, useEffect } from 'react'
import { Plus, X } from 'lucide-react'
import type { Reading } from '~/core/input.ts'
import { parseDecimal } from '~/core/money.ts'
import type { State } from '~/core/tax/est.ts'
import { buildingType, KEY_YEAR, sizeClass, T } from '~/core/tax/property/tables.ts'
import type { Parcel } from '~/core/tax/property/form.ts'
import { type Building, emptyBuilding, type Facts, isHousing, isShared, modelOf, type Zone } from '~/core/tax/property/types.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Checkbox, Details, Field, Fields, MoneyInput, NumberInput, ParsedInput, Select, Switch, TextInput } from '../../kit/index.ts'
import { FarmForm } from './FarmForm.tsx'
import { LandPriceButton } from './LandPrices.tsx'

const LEVELS = T.levels.map((change, i) => ({ value: i + 1, label: `Stufe ${i + 1} (${change > 0 ? '+' : ''}${change} %)` }))
const TYPES = T.buildings.map((b) => ({ value: b.key, label: `${b.key} ${b.name}` }))
const whole = (set: (n: number) => void) => (n: number | null) => set(Math.max(0, Math.round(n ?? 0)))
/** A field for whole numbers that shows nothing instead of 0. */
export const Count = ({ value, onChange }: { value: number; onChange: (n: number) => void }) => <NumberInput digits={0} value={value || null} onChange={whole(onChange)} />
interface Part { numerator: number; denominator: number }
const shown = (n: number) => n.toLocaleString('de-DE')
function readShare(text: string): Reading<Part> {
  const [numerator, denominator, ...more] = text.replace(/\s/g, '').split('/').map(parseDecimal)
  if (!numerator || !denominator || more.length) return { problem: 'Bitte als Bruch eingeben, zum Beispiel 62/1.000.' }
  return numerator > denominator ? { problem: 'Der Anteil ist größer als das Ganze.' } : { value: { numerator, denominator } }
}
/** A share such as 62/1.000 in one field. */
export const Share = ({ value, onChange }: { value: Part; onChange: (part: Part) => void }) => (
  <ParsedInput<Part> placeholder="1/2" value={value} onChange={(part) => part && onChange(part)} format={(p) => `${shown(p.numerator)}/${shown(p.denominator)}`} read={readShare} missing="Bitte einen Anteil eingeben, zum Beispiel 1/1." />
)
export const Section = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => (
  <section className="grid gap-3">
    <div className="flex items-center justify-between gap-3 border-b border-line pb-1"><h3 className="font-semibold">{title}</h3>{action}</div>
    {children}
  </section>
)

/** Rent level of the municipality from the regulation; a new property takes it over by itself. */
function LevelField({ state, place, value, fresh, onChange }: { state: State; place: string; value: number; fresh?: boolean; onChange: (level: number) => void }) {
  const client = useClient()
  const { data } = api.propertyTax.places.use(place.length > 1 ? { clientId: client.id, state, query: place } : false)
  const found = data?.find((p) => p.name === place || p.name.startsWith(`${place},`))
  const level = found?.level
  useEffect(() => { if (fresh && level) onChange(level) }, [fresh, level])
  const hint = !place || !data ? undefined : found ? (
    found.level === value ? `${found.name}: Stufe ${found.level} laut Verordnung` : <button type="button" className="text-accent text-left" onClick={() => onChange(found.level)}>{found.name}: Stufe {found.level} übernehmen</button>
  ) : 'Nicht in der Verordnung genannt: Stufe 3'
  return <Field label="Mietniveaustufe" hint={hint}><Select value={value} onChange={onChange} options={LEVELS} /></Field>
}

function Zones({ state, facts, parcels, set }: { state: State; facts: Facts; parcels: Parcel[]; set: (change: Partial<Facts>) => void }) {
  const model = modelOf(state)
  const priced = model !== 'by' && model !== 'hh'
  const change = (i: number, c: Partial<Zone>) => set({ zones: facts.zones.map((z, n) => (n === i ? { ...z, ...c } : z)) })
  const staged = model === 'bund' && facts.kind === 'vacant'
  const separable = model === 'bund' && isHousing(facts.kind)
  const total = facts.zones.reduce((n, z) => n + z.area, 0)
  return (
    <Section title="Grund und Boden" action={priced && <div className="flex gap-2"><LandPriceButton state={state} parcel={parcels[0]} date={`${KEY_YEAR}-01-01`} fixedDate onTake={({ price, area }) => set({ zones: facts.zones.map((z, i) => (i ? z : { ...z, price, area: z.area || area })) })} /><Button size="sm" icon={Plus} onClick={() => set({ zones: [...facts.zones, { area: 0, price: facts.zones[0]?.price ?? 0, stage: 'ready', separate: false }] })}>Fläche</Button></div>}>
      {facts.zones.map((z, i) => (
        <div key={i} className="flex flex-wrap items-end gap-3">
          <Field label={isShared(facts.kind) ? 'Fläche des ganzen Grundstücks in m²' : 'Fläche in m²'} className="flex-1 min-w-32"><Count value={z.area} onChange={(area) => change(i, { area })} /></Field>
          {priced && <Field label="Bodenrichtwert je m²" className="flex-1 min-w-32"><MoneyInput value={z.price} onChange={(price) => change(i, { price: price ?? 0 })} /></Field>}
          {staged && <Field label="Entwicklung" className="flex-1 min-w-40"><Select value={z.stage} onChange={(stage) => change(i, { stage })} options={{ ready: 'Baureif', raw: 'Rohbauland (50 %)', planned: 'Bauerwartungsland (25 %)' }} /></Field>}
          {separable && i > 0 && <div className="pb-1"><Checkbox checked={z.separate} onChange={(separate) => change(i, { separate })} label="Selbständig nutzbar" /></div>}
          {facts.zones.length > 1 && <Button look="quiet" icon={X} aria-label="Fläche entfernen" onClick={() => set({ zones: facts.zones.filter((_, n) => n !== i) })} />}
        </div>
      ))}
      <Fields columns={3}>
        {isShared(facts.kind) && <Field label="Miteigentumsanteil"><Share value={facts} onChange={set} /></Field>}
        {(model === 'he' || model === 'ni') && <Field label="Durchschnitt der Gemeinde je m²" hint={model === 'he' ? 'Liste im Staatsanzeiger' : 'Aus dem Grundsteuer-Viewer'}><MoneyInput value={facts.average} onChange={(average) => set({ average: average || null })} /></Field>}
      </Fields>
      {model === 'he' && <Switch checked={facts.rural} onChange={(rural) => set({ rural })} label="Im Außenbereich" hint="Dann zählen 10 % des Durchschnitts (§ 7 Abs. 2 HGrStG)." />}
      {(model === 'by' || model === 'hh' || model === 'ni') && total > 10_000 && <Switch checked={facts.open} onChange={(open) => set({ open })} label={model === 'hh' ? 'Mindestens 90 % sind nicht bebaut' : 'Mindestens 90 % sind weder bebaut noch befestigt'} />}
    </Section>
  )
}

function BuildingFields({ state, facts, value: b, set }: { state: State; facts: Facts; value: Building; set: (change: Partial<Building>) => void }) {
  const model = modelOf(state)
  const housing = isHousing(facts.kind)
  const oneHome = facts.kind === 'single' || facts.kind === 'flat'
  const living = b.homes.reduce((n, h) => n + h.area, 0)
  if (model !== 'bund') return (
    <>
      <Fields columns={2}>
        <Field label="Wohnfläche in m²"><Count value={b.living} onChange={(n) => set({ living: n })} /></Field>
        <Field label="Nutzfläche in m²" hint="Nur, was nicht dem Wohnen dient"><Count value={b.useful} onChange={(useful) => set({ useful })} /></Field>
      </Fields>
      <div className="flex flex-wrap gap-x-6">
        <Checkbox checked={b.monument} onChange={(monument) => set({ monument })} label="Baudenkmal" />
        <Checkbox checked={b.subsidised} onChange={(subsidised) => set({ subsidised })} label="Geförderter Wohnraum" />
        {(model === 'by' || model === 'ni') && <Checkbox checked={b.farmer} onChange={(farmer) => set({ farmer })} label="Wohnung am land- oder forstwirtschaftlichen Betrieb" />}
      </div>
    </>
  )
  const years = (
    <>
      <Field label="Baujahr"><NumberInput digits={0} value={b.year} onChange={(year) => set({ year })} /></Field>
      <Field label="Kernsaniert im Jahr"><NumberInput digits={0} value={b.renewed} onChange={(renewed) => set({ renewed })} /></Field>
      <Field label="Abbruchpflicht im Jahr"><NumberInput digits={0} value={b.demolition} onChange={(demolition) => set({ demolition })} /></Field>
    </>
  )
  if (!housing) return (
    <Fields columns={3}>
      <Field label="Gebäudeart" className="sm:col-span-2" hint={buildingType(b.type ?? '') && `Nutzungsdauer ${buildingType(b.type!)!.span} Jahre`}><Select value={b.type} onChange={(type) => set({ type: type || null })} options={TYPES} /></Field>
      <Field label="Bruttogrundfläche in m²"><Count value={b.gross} onChange={(gross) => set({ gross })} /></Field>
      {years}
    </Fields>
  )
  const home = (i: number, c: Partial<Building['homes'][number]>) => set({ homes: b.homes.map((h, n) => (n === i ? { ...h, ...c } : h)) })
  return (
    <>
      <Fields columns={3}>{years}</Fields>
      {oneHome ? (
        <Fields columns={3}>
          <Field label="Wohnfläche in m²"><Count value={living} onChange={(area) => set({ homes: [0, 1, 2].map((i) => (area && i === sizeClass(area) ? { count: 1, area } : { count: 0, area: 0 })) })} /></Field>
          <Field label="Andere Nutzfläche in m²" hint="Ohne Keller und Abstellräume"><Count value={b.useful} onChange={(useful) => set({ useful })} /></Field>
          <Field label="Garagenstellplätze"><Count value={b.garages} onChange={(garages) => set({ garages })} /></Field>
        </Fields>
      ) : (
        <>
          <div className="grid grid-cols-[1fr_84px_120px] gap-x-3 gap-y-2 items-center">
            <span className="text-sm text-muted">Wohnungen nach Größe</span><span className="text-sm text-muted text-right">Anzahl</span><span className="text-sm text-muted text-right">m² zusammen</span>
            {['Unter 60 m²', '60 bis unter 100 m²', 'Ab 100 m²'].map((label, i) => [
              <span key={label}>{label}</span>,
              <NumberInput key={`${label}n`} digits={0} aria-label={`${label}, Anzahl`} value={b.homes[i]!.count || null} onChange={whole((count) => home(i, { count }))} />,
              <NumberInput key={`${label}a`} digits={0} aria-label={`${label}, Fläche`} value={b.homes[i]!.area || null} onChange={whole((area) => home(i, { area }))} />,
            ])}
          </div>
          <Fields columns={3}>
            <Field label="Andere Nutzfläche in m²" hint="Büro, Laden, ohne Keller"><Count value={b.useful} onChange={(useful) => set({ useful })} /></Field>
            <Field label="Garagenstellplätze"><Count value={b.garages} onChange={(garages) => set({ garages })} /></Field>
          </Fields>
        </>
      )}
    </>
  )
}

/** What the value depends on. The questions follow the model of the state and the kind of property. */
export function FactsForm({ state, place, facts, parcels, fresh, onChange }: { state: State; place: string; facts: Facts; parcels: Parcel[]; fresh?: boolean; onChange: (facts: Facts) => void }) {
  const model = modelOf(state)
  const set = (change: Partial<Facts>) => onChange({ ...facts, ...change })
  if (facts.kind === 'farm') return <div className="grid gap-6"><FarmForm farm={facts.farm!} onChange={(farm) => set({ farm })} /><Split facts={facts} set={set} /></div>
  const built = facts.kind !== 'vacant'
  const byArea = model !== 'bund' && model !== 'bw'
  const building = (i: number, change: Partial<Building>) => set({ buildings: facts.buildings.map((b, n) => (n === i ? { ...b, ...change } : b)) })
  return (
    <div className="grid gap-6">
      <Zones state={state} facts={facts} parcels={parcels} set={set} />
      {model === 'bw' && built && <Switch checked={facts.living} onChange={(living) => set({ living })} label="Dient überwiegend dem Wohnen" hint="Dann sinkt die Messzahl um 30 % (§ 40 Abs. 3 LGrStG). Die Gebäude selbst zählen in Baden-Württemberg nicht." />}
      {built && model !== 'bw' && (
        <Section title="Gebäude" action={<Button size="sm" icon={Plus} onClick={() => set({ buildings: [...facts.buildings, emptyBuilding(`Gebäude ${facts.buildings.length + 1}`)] })}>Gebäude</Button>}>
          {model === 'bund' && isHousing(facts.kind) && <Fields columns={3}><LevelField state={state} place={place} fresh={fresh} value={facts.level} onChange={(level) => set({ level })} /></Fields>}
          {facts.buildings.map((b, i) => (
            <div key={i} className="grid gap-3 rounded-md border border-line p-3">
              {facts.buildings.length > 1 && <div className="flex items-end gap-2"><Field label="Bezeichnung" className="flex-1"><TextInput value={b.name} onChange={(name) => building(i, { name })} /></Field><Button look="quiet" icon={X} aria-label="Gebäude entfernen" onClick={() => set({ buildings: facts.buildings.filter((_, n) => n !== i) })} /></div>}
              <BuildingFields state={state} facts={facts} value={b} set={(change) => building(i, change)} />
            </div>
          ))}
          {byArea && <Fields columns={2}>
            {model !== 'he' && <Field label="Garagen zur Wohnung in m²" hint="Bis 50 m² frei"><Count value={facts.garageArea} onChange={(garageArea) => set({ garageArea })} /></Field>}
            <Field label="Nebengebäude zur Wohnung in m²" hint={model === 'he' ? 'Jedes unter 30 m² bleibt frei und fehlt hier' : 'Bis 30 m² frei'}><Count value={facts.shedArea} onChange={(shedArea) => set({ shedArea })} /></Field>
          </Fields>}
          {model === 'hh' && <Switch checked={facts.normal} onChange={(normal) => set({ normal })} label="Normale Wohnlage" hint="Laut Verzeichnis der Wohnlagen; senkt die Messzahl für Wohnflächen um 25 %." />}
        </Section>
      )}
      {!byArea && (
        <Details label="Ermäßigungen und niedrigerer Wert" open={Boolean(facts.social || facts.company || facts.monument || facts.proven !== null)}>
          <Fields columns={2}>
            {(model === 'bw' || isHousing(facts.kind)) && <Field label="Geförderter Wohnraum in % der Fläche"><NumberInput value={facts.social || null} onChange={(n) => set({ social: n ?? 0 })} /></Field>}
            {(model === 'bw' || isHousing(facts.kind)) && <Field label="Begünstigte Wohnungsgesellschaft in % der Fläche"><NumberInput value={facts.company || null} onChange={(n) => set({ company: n ?? 0 })} /></Field>}
            {built && <Field label="Baudenkmal in % der Fläche"><NumberInput value={facts.monument || null} onChange={(n) => set({ monument: n ?? 0 })} /></Field>}
            <Field label="Nachgewiesener Verkehrswert" hint={model === 'bw' ? 'Gutachten; zählt nur bei mehr als 30 % Abweichung' : 'Gutachten oder Kaufpreis; zählt nur, wenn der Grundsteuerwert mindestens 40 % darüber liegt'}><MoneyInput value={facts.proven} onChange={(proven) => set({ proven })} /></Field>
          </Fields>
        </Details>
      )}
      <Split facts={facts} set={set} />
    </div>
  )
}

function Split({ facts, set }: { facts: Facts; set: (change: Partial<Facts>) => void }) {
  const shares = facts.shares ?? []
  const farm = facts.kind === 'farm'
  const start = { place: '', size: farm ? 0 : facts.zones.reduce((n, z) => n + z.area, 0) }
  const change = (index: number, c: Partial<(typeof shares)[number]>) => set({ shares: shares.map((s, i) => (i === index ? { ...s, ...c } : s)) })
  return (
    <Details label="Mehrere Gemeinden" open={facts.split < 100 || shares.length > 0}>
      <div className="grid gap-3">
        {shares.map((s, i) => (
          <div key={i} className="grid grid-cols-[minmax(0,1fr)_150px_34px] gap-2 items-end">
            <Field label={i ? 'Andere Gemeinde' : 'Diese Gemeinde'}><TextInput value={s.place} onChange={(place) => change(i, { place })} /></Field>
            <Field label={farm ? 'Reinertrag in €' : 'Fläche in m²'}><NumberInput value={s.size || null} onChange={(n) => change(i, { size: n ?? 0 })} /></Field>
            <Button look="quiet" icon={X} aria-label="Gemeinde entfernen" onClick={() => set({ shares: i ? shares.filter((_, n) => n !== i) : [] })} />
          </div>
        ))}
        <div><Button size="sm" icon={Plus} onClick={() => set({ shares: shares.length ? [...shares, { place: '', size: 0 }] : [start, { place: '', size: 0 }], split: 100 })}>{shares.length ? 'Gemeinde' : 'Selbst zerlegen'}</Button></div>
        {shares.length > 0 ? <p className="text-sm text-muted">{farm ? 'Zerlegt wird nach dem Anteil am Grundsteuerwert.' : 'Zerlegt wird nach der Fläche.'} Ein Anteil unter 25 € geht an die Gemeinde mit dem größten Anteil (§ 22 Abs. 4 GrStG).</p>
          : <Fields columns={2}><Field label="Anteil dieser Gemeinde am Messbetrag in %" hint="Aus dem Zerlegungsbescheid oder nach einer Einigung (§ 22 Abs. 3 Satz 2 GrStG)"><NumberInput min={0.01} max={100} value={facts.split} onChange={(n) => set({ split: n ?? 100 })} /></Field></Fields>}
      </div>
    </Details>
  )
}
