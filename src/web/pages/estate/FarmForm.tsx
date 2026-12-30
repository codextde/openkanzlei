import type { ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { classify, type Farm, farmCodes, farmForms, farmGroups, type FarmHome, type FarmResult, farmSizes, type FarmUse, forestAges, livestockUnits, margins, ownProfit, regions } from '~/core/tax/estate/farm.ts'
import { german } from '~/core/tax/estate/params.ts'
import type { Property } from '~/core/tax/estate/property.ts'
import { Button, Card, Checkbox, Combobox, Field, Fields, MoneyInput, Select } from '../../kit/index.ts'
import { Cash, EditRows, Num } from '../advisory/shared.tsx'
import { JointFarm, partnerOptions } from './JointFarm.tsx'
import { newId, replaced, Text } from './shared.tsx'

const marginOptions = margins.map((m) => ({ value: m[0], label: m[1], note: m[3] }))
const animalOptions = livestockUnits.map(([name]) => ({ value: name, label: name }))
const Box = ({ children }: { children: ReactNode }) => <div className="border border-line rounded-lg p-4 grid gap-3.5">{children}</div>
const Area = ({ label, value, onChange }: { label: string; value: number; onChange: (m2: number) => void }) => <Num label={label} digits={4} value={value / 10_000} onChange={(n) => onChange(Math.round(n * 10_000))} />

const wholeYears = ['Letztes Jahr', 'Zweitletztes Jahr', 'Drittletztes Jahr', 'Viertletztes Jahr', 'Fünftletztes Jahr']
/** Einzelertragswertverfahren: H B 163 (8) ErbStH. */
function Results({ u, onChange }: { u: FarmUse; onChange: (change: Partial<FarmUse>) => void }) {
  const list = wholeYears.map((_, n) => u.results?.[n] ?? null)
  const profit = ownProfit(u)
  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted">Ordentliches Ergebnis der fünf Wirtschaftsjahre vor dem Stichtag, ohne Zulagen und Außerordentliches.{u.group === 'side' && ' Nur der Mehrertrag, der nicht schon im Hauptbetrieb steckt.'}{u.group === 'quarry' && ' Leer: pauschal 270 € je ha.'}</p>
      <Fields columns={3}>
        {wholeYears.map((label, n) => <Field key={label} label={label}><MoneyInput value={list[n]} onChange={(v) => onChange({ results: list.map((x, i) => (i === n ? v : x)) })} /></Field>)}
        <Cash label="Lohnansatz im Jahr" hint="Inhaber und Familie ohne Lohn" value={u.wage ?? 0} onChange={(wage) => onChange({ wage })} />
      </Fields>
      {profit !== null && <p>Reingewinn im Durchschnitt: {formatEuro(profit)}</p>}
    </div>
  )
}
interface Props {
  f: Farm
  r: FarmResult
  properties: Property[]
  locked: boolean
  onChange: (change: Partial<Farm>) => void
}
export function FarmForm({ f, r, properties, locked, onChange }: Props) {
  const c = classify(f)
  const agrarian = f.uses.some((u) => u.group === 'agriculture')
  const use = (id: string, change: Partial<FarmUse>) => onChange({ uses: replaced(f.uses, id, change) })
  const home = (id: string, change: Partial<FarmHome>) => onChange({ homes: replaced(f.homes, id, change) })
  return (
    <fieldset disabled={locked} className="grid gap-4 min-w-0">
      <Card title="Betrieb">
        <Fields>
          <Text label="Bezeichnung" value={f.name} onChange={(name) => onChange({ name })} />
          <Text label="Lage" value={f.place} onChange={(place) => onChange({ place })} />
          <Text label="Gemarkung, Aktenzeichen" value={f.register} onChange={(register) => onChange({ register })} />
          <Text label="Lagefinanzamt" value={f.taxOffice} onChange={(taxOffice) => onChange({ taxOffice })} />
          <Field label="Region, Anlage 14 BewG"><Select value={f.region} onChange={(region) => onChange({ region })} options={regions.map((r) => ({ value: r, label: r }))} /></Field>
          <Cash label="Verbindlichkeiten des Wirtschaftsteils" hint={f.joint ? 'nur die der Gesellschaft' : undefined} value={f.debts} onChange={(debts) => onChange({ debts })} />
        </Fields>
        <div className="mt-2"><Checkbox checked={f.leasedOut} onChange={(leasedOut) => onChange({ leasedOut })} label="Stückländerei: noch mindestens 15 Jahre verpachtet (§ 160 Abs. 7 BewG)" /></div>
      </Card>
      <Card title="Nutzungen, § 160 BewG" actions={!locked && <Button size="sm" icon={Plus} onClick={() => onChange({ uses: [...f.uses, { id: newId(), group: 'agriculture', code: '', age: 0, owned: 0, worked: 0, profit: 0, stock: 0 }] })}>Nutzung</Button>}>
        <div className="grid gap-3.5">
          {f.uses.map((u) => {
            const codes = farmCodes[u.group]
            const single = u.group === 'other' || u.group === 'side'
            return (
              <Box key={u.id}>
                <Fields>
                  <Field label="Nutzung"><Select value={u.group} onChange={(group) => use(u.id, { group, code: Object.keys(farmCodes[group] ?? {})[0] ?? '', age: group === 'forest' ? 1 : 0 })} options={farmGroups} /></Field>
                  {codes && <Field label="Art"><Select value={u.code} onChange={(code) => use(u.id, { code })} options={codes} /></Field>}
                  {single && <Text label="Art" value={u.code} onChange={(code) => use(u.id, { code })} placeholder={u.group === 'side' ? 'z. B. Räucherei, Brennerei' : 'z. B. Fischzucht, Imkerei'} />}
                  {u.group === 'forest' && u.code !== 'other' && <Field label="Altersklasse"><Select value={u.age} onChange={(age) => use(u.id, { age })} options={forestAges.map((label, n) => ({ value: n + 1, label }))} /></Field>}
                  {u.group !== 'side' && <Area label="Eigene Fläche, ha" value={u.owned} onChange={(owned) => use(u.id, { owned })} />}
                  {!single && !['quarry', 'poor', 'waste'].includes(u.group) && <Area label="Bewirtschaftete Fläche, ha" value={u.worked} onChange={(worked) => use(u.id, { worked })} />}
                  {u.group === 'other' && u.profit > 0 && ownProfit(u) === null && <Cash label="Reingewinn je ha" hint="Durchschnitt von fünf Jahren nach Lohnansatz (§ 163 Abs. 8 BewG)" value={u.profit} onChange={(profit) => use(u.id, { profit })} />}
                  {(single || u.group === 'quarry') && <Cash label="Maschinen und Vorräte, gemeiner Wert" value={u.stock} onChange={(stock) => use(u.id, { stock })} />}
                  {f.joint && u.group !== 'side' && <Field label="Boden gehört"><Select value={u.owner ?? ''} onChange={(owner) => use(u.id, { owner })} options={partnerOptions(f.joint)} /></Field>}
                </Fields>
                {(single || u.group === 'quarry') && <Results u={u} onChange={(change) => use(u.id, change)} />}
                {!locked && <div><Button size="sm" look="quiet" icon={Trash2} onClick={() => onChange({ uses: f.uses.filter((x) => x.id !== u.id) })}>Entfernen</Button></div>}
              </Box>
            )
          })}
          {!f.uses.length && <p className="text-muted">Noch keine Fläche eingetragen.</p>}
        </div>
      </Card>
      {agrarian && (
        <Card title="Betriebsform und Größe">
          <div className="grid gap-4">
            <EditRows narrow rows={f.margins} onChange={(m) => onChange({ margins: m })} create={() => ({ code: 'D/01', amount: 0 })} add="Frucht oder Tierart" empty="Anbau und Tierbestand ergeben Standarddeckungsbeitrag, Form und Größe."
              columns={[
                { label: 'Frucht oder Tierart', width: 'minmax(0,1fr)', cell: (m, set) => <Combobox aria-label="Frucht oder Tierart" value={m.code} options={marginOptions} onChange={(code) => set({ code })} /> },
                { label: 'ha oder Tiere', width: '110px', right: true, cell: (m, set) => <Num label="" value={m.amount} onChange={(amount) => set({ amount })} /> },
              ]} />
            <Fields>
              <Field label="Betriebsform" hint={c.form && f.form === 'auto' ? `aus den Deckungsbeiträgen: ${farmForms[c.form]}` : undefined}><Select value={f.form} onChange={(form) => onChange({ form })} options={{ auto: 'aus Anbau und Tierbestand', ...farmForms }} /></Field>
              <Field label="Betriebsgröße" hint={c.margin ? `${formatEuro(c.margin)}, ${german(c.units, 2, 2)} EGE` : undefined}><Select value={String(f.size)} onChange={(size) => onChange({ size: size === 'auto' ? 'auto' : (Number(size) as 0 | 1 | 2) })} options={{ auto: 'aus Anbau und Tierbestand', ...Object.fromEntries(farmSizes.map((s, n) => [String(n), s])) }} /></Field>
            </Fields>
            <p className="text-sm text-muted">Die Zuordnung der Tiere zu Milchvieh, Futterbau und Veredlung ist ein Vorschlag. Weicht die Einstufung der Landwirtschaftsverwaltung ab, bitte Form und Größe selbst wählen.</p>
          </div>
        </Card>
      )}
      <Card title="Tierbestand, § 169 BewG">
        <EditRows narrow rows={f.animals} onChange={(animals) => onChange({ animals })} create={() => ({ unit: livestockUnits[0]![0], count: 0 })} add="Tiere" empty="Nur zur Prüfung, ob der Bestand noch zur Landwirtschaft gehört."
          columns={[
            { label: 'Tierart', width: 'minmax(0,1fr)', cell: (a, set) => <Combobox aria-label="Tierart" value={a.unit} options={animalOptions} onChange={(unit) => set({ unit })} /> },
            { label: 'Anzahl', width: '110px', right: true, cell: (a, set) => <Num label="" digits={0} value={a.count} onChange={(count) => set({ count })} /> },
          ]} />
      </Card>
      {!f.leasedOut && (
        <Card title="Wohnteil und Betriebswohnungen, § 167 BewG" actions={!locked && properties.length > 0 && <Button size="sm" icon={Plus} onClick={() => onChange({ homes: [...f.homes, { id: newId(), property: properties[0]!.id, use: 'owner', built: 0, near: true, debts: 0 }] })}>Wohnung</Button>}>
          <div className="grid gap-3.5">
            {f.homes.map((h) => (
              <Box key={h.id}>
                <Fields>
                  <Field label="Grundstück"><Select value={h.property} onChange={(property) => home(h.id, { property })} options={properties.map((p) => ({ value: p.id, label: p.name || 'Ohne Namen' }))} /></Field>
                  <Field label="Bewohnt von"><Select value={h.use} onChange={(u) => home(h.id, { use: u })} options={{ owner: 'Betriebsinhaber, Familie, Altenteiler', staff: 'Arbeitnehmern' }} /></Field>
                  <Num label="Bebaute Fläche, m²" hint="Boden zählt höchstens mit dem Fünffachen" value={h.built} onChange={(built) => home(h.id, { built })} />
                  <Cash label="Verbindlichkeiten" value={h.debts} onChange={(debts) => home(h.id, { debts })} />
                  {f.joint && <Field label="Gehört"><Select value={h.owner ?? ''} onChange={(owner) => home(h.id, { owner })} options={partnerOptions(f.joint)} /></Field>}
                </Fields>
                <Checkbox checked={h.near} onChange={(near) => home(h.id, { near })} label="Enge Verbindung zur Hofstelle, 15 % Ermäßigung" />
                {!locked && <div><Button size="sm" look="quiet" icon={Trash2} onClick={() => onChange({ homes: f.homes.filter((x) => x.id !== h.id) })}>Entfernen</Button></div>}
              </Box>
            ))}
            {!f.homes.length && <p className="text-muted">{properties.length ? 'Noch keine Wohnung zugeordnet.' : 'Legen Sie das Wohnhaus zuerst unter „Bewertung“ als Grundstück an.'}</p>}
          </div>
        </Card>
      )}
      {!f.leasedOut && <JointFarm f={f} r={r} locked={locked} onChange={onChange} />}
      <Card title="Andere Werte">
        <Fields>
          <Cash label="Nachgewiesener niedrigerer Wert" hint="Wirtschaftsteil, § 165 Abs. 3 BewG" value={f.lower} onChange={(lower) => onChange({ lower })} />
          <Cash label="Boden nach Bodenrichtwerten" hint="für den Liquidationswert bei Verkauf in 15 Jahren (§ 166 BewG)" value={f.liquidation.landValue} onChange={(landValue) => onChange({ liquidation: { ...f.liquidation, landValue } })} />
          <Cash label="Übrige Wirtschaftsgüter, gemeiner Wert" value={f.liquidation.other} onChange={(other) => onChange({ liquidation: { ...f.liquidation, other } })} />
        </Fields>
      </Card>
    </fieldset>
  )
}
