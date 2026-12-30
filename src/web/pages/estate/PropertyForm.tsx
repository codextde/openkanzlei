import { Plus, Trash2 } from 'lucide-react'
import data from '~/data/steuer/erbschaft-bewertung.json'
import type { IsoDate } from '~/core/dates.ts'
import type { PropertyResult } from '~/core/tax/estate/rights.ts'
import { type Building, buildingTypes, landKinds, landMethods, landRights, type Property, type Rent, sampleBuilding } from '~/core/tax/estate/property.ts'
import { Button, Card, Checkbox, Details, Field, Fields, NumberInput, Select } from '../../kit/index.ts'
import { Cash, Num } from '../advisory/shared.tsx'
import { LandPriceButton } from '../propertyTax/LandPrices.tsx'
import { Day, Maybe, newId, replaced, Text } from './shared.tsx'

const types = [...buildingTypes.values()].map((t) => ({ value: t.code, label: `${t.code} ${t.name}` }))
const upkeep = types.filter((t) => Number(t.value) > 5)
const Remove = ({ onClick }: { onClick: () => void }) => <div><Button size="sm" look="quiet" icon={Trash2} onClick={onClick}>Entfernen</Button></div>
const Box = ({ children }: { children: React.ReactNode }) => <div className="border border-line rounded-lg p-4 grid gap-3.5">{children}</div>

/** "Musterstadt, Flur 2, Flurstück 311/7" as people write it into one field. */
const parcelIn = (register: string) => {
  const found = /^([^,]+),\s*(?:Flur\s*(\d+),?\s*)?Flurst(?:ück|\.)\s*(\d+(?:\/\d+)?)/i.exec(register.trim())
  return { district: found?.[1]?.trim() ?? '', field: found?.[2] ?? '', parcel: found?.[3] ?? '' }
}
interface Props {
  p: Property
  date: IsoDate | null
  r: PropertyResult
  locked: boolean
  onChange: (change: Partial<Property>) => void
}
export function PropertyForm({ p, date, r, locked, onChange }: Props) {
  const built = p.kind !== 'undeveloped'
  const flat = p.kind === 'condo' || p.kind === 'partOwnership'
  const { method } = r
  const rented = method === 'income' || ['rental', 'commercial', 'mixed'].includes(p.kind)
  const comparable = built && (method === 'comparison' || flat || p.kind === 'house')
  return (
    <fieldset disabled={locked} className="grid gap-4 min-w-0">
      <Card title="Grundstück">
        <Fields>
          <Text label="Bezeichnung" value={p.name} onChange={(name) => onChange({ name })} />
          <Field label="Grundstücksart"><Select value={p.kind} onChange={(kind) => onChange({ kind })} options={landKinds} /></Field>
          <Text label="Straße, Postleitzahl, Ort" value={p.place} onChange={(place) => onChange({ place })} />
          <Text label="Gemarkung, Flurstück, Aktenzeichen" value={p.register} onChange={(register) => onChange({ register })} />
          <Text label="Lagefinanzamt" value={p.taxOffice} onChange={(taxOffice) => onChange({ taxOffice })} />
          {built && <Field label="Verfahren" hint="§ 182 BewG"><Select value={p.method} onChange={(m) => onChange({ method: m })} options={landMethods} /></Field>}
        </Fields>
      </Card>
      <Card title="Boden" actions={!locked && <LandPriceButton parcel={parcelIn(p.register)} date={date} onTake={(found) => onChange({ landValue: found.price, landValueDate: found.date, area: p.area || found.area })} />}>
        <Fields>
          <Num label="Fläche, m²" value={p.area} onChange={(area) => onChange({ area })} />
          <Cash label="Bodenrichtwert je m²" hint="zuletzt vor dem Stichtag ermittelt (§ 179 BewG)" value={p.landValue} onChange={(landValue) => onChange({ landValue })} />
          <Day label="Bodenrichtwert vom" value={p.landValueDate} onChange={(landValueDate) => onChange({ landValueDate })} />
          <Num label="Umrechnungskoeffizient" hint="1, wenn das Richtwertgrundstück passt" digits={4} value={p.landFactor} onChange={(landFactor) => onChange({ landFactor: landFactor || 1 })} />
          {flat && <><Num label="Miteigentumsanteil, Zähler" digits={4} value={p.shareNum} onChange={(shareNum) => onChange({ shareNum })} /><Num label="Miteigentumsanteil, Nenner" digits={4} value={p.shareDen} onChange={(n) => onChange({ shareDen: n || 1 })} /></>}
          {method === 'income' && <Num label="Selbständig nutzbare Teilfläche, m²" hint="ohne Bodenwertverzinsung (§ 185 Abs. 2 Satz 3 BewG)" value={p.extraArea} onChange={(extraArea) => onChange({ extraArea })} />}
        </Fields>
      </Card>
      {comparable && (
        <Card title="Vergleichswert, § 183 BewG">
          <Fields>
            <Cash label="Vergleichspreis oder -faktor je m²" hint="vom Gutachterausschuss; leer: Sachwertverfahren" value={p.comparison.price} onChange={(price) => onChange({ comparison: { ...p.comparison, price } })} />
            <Num label="Wohn- oder Nutzfläche, m²" value={p.comparison.area} onChange={(area) => onChange({ comparison: { ...p.comparison, area } })} />
            <Field label="Zu- oder Abschlag, %" hint="nach den Vorgaben des Gutachterausschusses"><NumberInput value={p.comparison.adjust} onChange={(n) => onChange({ comparison: { ...p.comparison, adjust: n ?? 0 } })} /></Field>
          </Fields>
          <Checkbox checked={p.comparison.withLand} onChange={(withLand) => onChange({ comparison: { ...p.comparison, withLand } })} label="Der Wert enthält den Boden" />
        </Card>
      )}
      {built && method !== 'comparison' && <Buildings p={p} cost={method === 'cost'} locked={locked} onChange={onChange} />}
      {built && rented && method !== 'comparison' && <Rents p={p} locked={locked} onChange={onChange} />}
      {method === 'cost' && <Outside p={p} locked={locked} onChange={onChange} />}
      {built && method !== 'comparison' && (
        <Card title="Angaben des Gutachterausschusses">
          <Fields>
            {method === 'income' && <Maybe label="Liegenschaftszinssatz, %" hint="§ 188 BewG" value={p.interest} onChange={(interest) => onChange({ interest })} />}
            {method === 'cost' && <Maybe label="Sachwertfaktor" digits={4} hint="§ 191 BewG" value={p.costFactor} onChange={(costFactor) => onChange({ costFactor })} />}
            {method === 'cost' && <Maybe label="Regionalfaktor" digits={4} hint="§ 190 Abs. 5 BewG; ohne Angabe 1,0" value={p.regionFactor} onChange={(regionFactor) => onChange({ regionFactor })} />}
          </Fields>
        </Card>
      )}
      <Rights p={p} onChange={onChange} />
      <Card title="Niedrigerer Wert, § 198 BewG">
        <Fields>
          <Field label="Nachweis"><Select value={p.lower.proof} onChange={(proof) => onChange({ lower: { ...p.lower, proof } })} options={{ none: 'keiner', report: 'Gutachten', price: 'Kaufpreis binnen eines Jahres' }} /></Field>
          {p.lower.proof !== 'none' && <Cash label="Nachgewiesener Wert" value={p.lower.value} onChange={(value) => onChange({ lower: { ...p.lower, value } })} />}
          {p.lower.proof === 'price' && <Day label="Kaufvertrag vom" value={p.lower.date} onChange={(date) => onChange({ lower: { ...p.lower, date } })} />}
        </Fields>
        {p.lower.proof !== 'none' && <Checkbox checked={p.lower.burdened} onChange={(burdened) => onChange({ lower: { ...p.lower, burdened } })} label="Ein Nießbrauch oder Wohnrecht ist in diesem Wert schon abgezogen" />}
        {built && <div className="mt-3.5"><Fields><Cash label="Gebäude im Bau: Kosten bis zum Stichtag" hint="§ 196 BewG" value={p.construction} onChange={(construction) => onChange({ construction })} /></Fields></div>}
      </Card>
    </fieldset>
  )
}

function Buildings({ p, cost, locked, onChange }: { p: Property; cost: boolean; locked: boolean; onChange: Props['onChange'] }) {
  const set = (id: string, c: Partial<Building>) => onChange({ buildings: replaced(p.buildings, id, c) })
  return (
    <Card title="Gebäude" actions={!locked && <Button size="sm" icon={Plus} onClick={() => onChange({ buildings: [...p.buildings, { ...sampleBuilding(newId()), code: p.kind === 'rental' ? '4.1' : p.kind === 'commercial' ? '6.1' : p.kind === 'mixed' ? '5.1' : '1.01' }] })}>Gebäude</Button>}>
      <div className="grid gap-3.5">
        {p.buildings.map((b) => (
          <Box key={b.id}>
            <Fields>
              <Text label="Bezeichnung" value={b.label} onChange={(label) => set(b.id, { label })} />
              <Field label="Gebäudeart, Anlage 24 BewG"><Select value={b.code} onChange={(code) => set(b.id, { code })} options={types} /></Field>
              <Num label="Baujahr" digits={0} value={b.year} onChange={(year) => set(b.id, { year: Math.round(year) })} />
              {cost && <Num label={b.living ? 'Wohnfläche, m²' : 'Bruttogrundfläche, m²'} value={b.area} onChange={(area) => set(b.id, { area })} />}
              {cost && <Field label="Standardstufe"><Select value={b.stage} onChange={(stage) => set(b.id, { stage })} options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: `${n}${['', ', einfachst', ', einfach', ', Basis', ', gehoben', ', aufwendig'][n]}` }))} /></Field>}
              <Num label="Punkte für Modernisierung" hint="der letzten zehn Jahre; ab 14 Punkten verlängert sich die Restnutzungsdauer" digits={0} value={b.points} onChange={(n) => set(b.id, { points: Math.min(20, Math.max(0, n)) })} />
              <Field label="Abbruchverpflichtung zum Jahr"><NumberInput digits={0} value={b.removalYear} onChange={(removalYear) => set(b.id, { removalYear })} placeholder="keine" /></Field>
            </Fields>
            {cost && (p.kind === 'condo' || b.living) && <Checkbox checked={b.living} onChange={(living) => set(b.id, { living })} label={`Fläche ist Wohnfläche (Umrechnung mit ${data.condoAreaFactor.toLocaleString('de-DE')} bei Wohnungseigentum in Mehrfamilienhäusern)`} />}
            <Details label="Punkte nachschlagen"><ul className="text-sm grid gap-1">{(data.modernisation.points as [string, string, number][]).map(([key, name, n]) => <li key={key} className="flex justify-between gap-4"><span>{name}</span><span>bis {n}</span></li>)}</ul></Details>
            {cost && (
              <Details label="Standardstufe je Bauteil" open={Object.keys(b.stages).length > 0}>
                <Fields columns={3}>
                  {(data.weights as [string, string, number][]).map(([key, name, weight]) => (
                    <Field key={key} label={`${name}, ${weight} %`}><Select value={b.stages[key] ?? 0} onChange={(n) => { const { [key]: _, ...rest } = b.stages; set(b.id, { stages: n ? { ...rest, [key]: n } : rest }) }} options={[{ value: 0, label: 'wie oben' }, ...[1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }))]} /></Field>
                  ))}
                </Fields>
              </Details>
            )}
            {!locked && <Remove onClick={() => onChange({ buildings: p.buildings.filter((x) => x.id !== b.id) })} />}
          </Box>
        ))}
        {!p.buildings.length && <p className="text-muted">Noch kein Gebäude eingetragen.</p>}
      </div>
    </Card>
  )
}

function Rents({ p, locked, onChange }: { p: Property; locked: boolean; onChange: Props['onChange'] }) {
  const set = (id: string, c: Partial<Rent>) => onChange({ rents: replaced(p.rents, id, c) })
  const add = () => onChange({ rents: [...p.rents, { id: newId(), label: '', use: p.kind === 'commercial' ? 'business' : 'home', area: 0, flats: 1, garages: 0, let: true, monthly: 0, usual: 0, code: '', building: p.buildings[0]?.id ?? '' }] })
  return (
    <Card title="Mieten, § 186 BewG" actions={!locked && <Button size="sm" icon={Plus} onClick={add}>Einheit</Button>}>
      <div className="grid gap-3.5">
        {p.rents.map((x) => (
          <Box key={x.id}>
            <Fields>
              <Text label="Einheit" value={x.label} onChange={(label) => set(x.id, { label })} />
              <Field label="Nutzung"><Select value={x.use} onChange={(use) => set(x.id, { use })} options={{ home: 'Wohnungen', homeRooms: 'Wohnräume ohne eigene Wohnung', business: 'Gewerbe' }} /></Field>
              <Num label="Wohn- oder Nutzfläche, m²" value={x.area} onChange={(area) => set(x.id, { area })} />
              {x.use === 'home' && <Num label="Anzahl der Wohnungen" digits={0} value={x.flats} onChange={(flats) => set(x.id, { flats })} />}
              <Num label="Garagen und Stellplätze" digits={0} value={x.garages} onChange={(garages) => set(x.id, { garages })} />
              <Cash label="Miete im Monat, ohne Umlagen" value={x.monthly} onChange={(monthly) => set(x.id, { monthly })} />
              <Cash label="Übliche Miete im Monat" hint="zählt bei Leerstand, Eigennutzung und mehr als 20 % Abweichung" value={x.usual} onChange={(usual) => set(x.id, { usual })} />
              {x.use === 'business' && <Field label="Gebäudeart für die Instandhaltung" hint="Anlage 23 BewG"><Select value={x.code} empty="volle Kosten" onChange={(code) => set(x.id, { code })} options={upkeep} /></Field>}
              {p.buildings.length > 1 && <Field label="Gebäude"><Select value={x.building} onChange={(building) => set(x.id, { building })} options={p.buildings.map((b, n) => ({ value: b.id, label: b.label || `Gebäude ${n + 1}` }))} /></Field>}
            </Fields>
            <Checkbox checked={x.let} onChange={(on) => set(x.id, { let: on })} label="Am Stichtag vermietet" />
            {!locked && <Remove onClick={() => onChange({ rents: p.rents.filter((y) => y.id !== x.id) })} />}
          </Box>
        ))}
        {!p.rents.length && <p className="text-muted">Noch keine Miete eingetragen.</p>}
        {p.kind === 'mixed' && !p.rents.length && <Fields><Num label="Gewerblicher Anteil, %" value={p.commercialPercent} onChange={(n) => onChange({ commercialPercent: Math.min(100, Math.max(0, n)) })} /></Fields>}
      </div>
    </Card>
  )
}

function Outside({ p, locked, onChange }: { p: Property; locked: boolean; onChange: Props['onChange'] }) {
  const kinds = data.outside as [string, number, number, string][]
  return (
    <Card title="Besondere Außenanlagen" actions={!locked && <Select aria-label="Außenanlage hinzufügen" className="w-56!" value={null} empty="Hinzufügen" onChange={(n: number) => { const k = kinds[n]; if (k) onChange({ outside: [...p.outside, { id: newId(), label: k[0], price: k[1] * 100, amount: 0, life: k[2], year: p.buildings[0]?.year ?? 2000 }] }) }} options={kinds.map((k, n) => ({ value: n, label: `${k[0]}, ${k[1]} € je ${k[3]}` }))} />}>
      <div className="grid gap-3.5">
        {p.outside.map((o) => (
          <Box key={o.id}>
            <span className="font-medium">{o.label}</span>
            <Fields columns={3}>
              <Num label="Menge, m² oder m" value={o.amount} onChange={(amount) => onChange({ outside: replaced(p.outside, o.id, { amount }) })} />
              <Cash label="Kosten 2010 je Einheit" value={o.price} onChange={(price) => onChange({ outside: replaced(p.outside, o.id, { price }) })} />
              <Num label="Baujahr" digits={0} value={o.year} onChange={(year) => onChange({ outside: replaced(p.outside, o.id, { year: Math.round(year) }) })} />
            </Fields>
            {!locked && <Remove onClick={() => onChange({ outside: p.outside.filter((x) => x.id !== o.id) })} />}
          </Box>
        ))}
        {!p.outside.length && <p className="text-muted">Übliche Außenanlagen sind abgegolten. Eintragen, wenn sie mehr als 10 % des Gebäudewerts ausmachen (§ 189 Abs. 4 BewG).</p>}
      </div>
    </Card>
  )
}

function Rights({ p, onChange }: { p: Property; onChange: Props['onChange'] }) {
  const l = p.lease
  const set = (c: Partial<Property['lease']>) => onChange({ lease: { ...l, ...c } })
  const ground = p.right === 'leasehold' || p.right === 'leaseholdLand'
  return (
    <Card title="Erbbaurecht, fremder Boden">
      <Fields>
        <Field label="Eigentum"><Select value={p.right} onChange={(right) => onChange({ right })} options={landRights} /></Field>
        {p.right !== 'none' && <>
          {!l.forever && <Day label="Das Recht endet am" value={l.ends} onChange={(ends) => set({ ends })} />}
          <Cash label={ground ? 'Erbbauzins im Jahr' : 'Nutzungsentgelt im Jahr'} hint="vereinbarter Betrag am Stichtag" value={l.rent} onChange={(rent) => set({ rent })} />
          <Num label="Entschädigung für das Gebäude am Ende, %" value={l.compensation} onChange={(n) => set({ compensation: Math.min(100, Math.max(0, n)) })} />
          <Maybe label="Zinssatz, %" value={l.interest} onChange={(interest) => set({ interest })} />
          {ground && <><Maybe label="Koeffizient des Gutachterausschusses" digits={4} value={l.coefficient} onChange={(coefficient) => set({ coefficient })} /><Maybe label="Marktanpassungsfaktor" digits={4} value={l.factor} onChange={(factor) => set({ factor })} /></>}
        </>}
      </Fields>
      {p.right !== 'none' && <div className="mt-2"><Checkbox checked={l.forever} onChange={(forever) => set({ forever })} label="Unbefristet" /><Checkbox checked={l.removal} onChange={(removal) => set({ removal })} label="Das Gebäude muss am Ende beseitigt werden" /></div>}
    </Card>
  )
}
