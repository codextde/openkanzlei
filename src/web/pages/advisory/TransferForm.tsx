import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { type BusinessInput, emptyBusiness, favouredPart, payrollRule } from '~/core/advisory/businessRelief.ts'
import { capitalValue, type Reserved } from '~/core/advisory/capital.ts'
import { type Item, type ItemKind, itemKinds, type Relation, relations, type Transfer } from '~/core/advisory/giftTax.ts'
import { formatEuro } from '~/core/money.ts'
import { relieve } from '~/core/tax/estate/relief.ts'
import { Button, Checkbox, DateInput, Field, Fields, NumberInput, Segmented, Select, Sheet, TextInput } from '../../kit/index.ts'
import { Cash, Num, percent, whole } from './shared.tsx'

/** Changes go straight into the calculation, so there is nothing to save here. */
export function TransferForm({ value, onChange, onClose }: { value: Transfer; onChange: (t: Transfer) => void; onClose: () => void }) {
  const [t, setT] = useState(value)
  const set = (change: Partial<Transfer>) => {
    const next = { ...t, ...change }
    setT(next)
    onChange(next)
  }
  const item = (n: number, change: Partial<Item>) => set({ items: t.items.map((x, m) => (m === n ? { ...x, ...change } : x)) })
  const death = t.kind === 'death'
  return (
    <Sheet open size="lg" onClose={onClose} title="Übertragung" footer={<Button look="primary" onClick={onClose}>Fertig</Button>}>
      <form className="grid gap-6" onSubmit={(e) => (e.preventDefault(), onClose())}>
        <div className="grid gap-3.5">
          <Segmented label="Art" value={t.kind} onChange={(kind) => set({ kind })} items={[{ value: 'gift', label: 'Schenkung' }, { value: 'death', label: 'Erbe oder Vermächtnis' }]} />
          <Fields>
            <Field label={death ? 'Verstorben' : 'Von'}><TextInput value={t.giver} onChange={(giver) => set({ giver })} /></Field>
            <Field label="An"><TextInput value={t.receiver} onChange={(receiver) => set({ receiver })} /></Field>
            <Field label="Verhältnis" hint="Der Empfänger ist für den Geber …"><Select value={t.relation} onChange={(relation: Relation) => set({ relation })} options={relations} /></Field>
            <Field label={death ? 'Todestag' : 'Tag der Ausführung'}><DateInput value={t.date} onChange={(date) => date && set({ date })} /></Field>
          </Fields>
        </div>
        {t.items.map((x, n) => <ItemFields key={x.id} item={x} date={t.date} death={death} onChange={(change) => item(n, change)} onRemove={() => set({ items: t.items.filter((_, m) => m !== n) })} />)}
        <div><Button icon={Plus} onClick={() => set({ items: [...t.items, { id: crypto.randomUUID().slice(0, 8), label: '', kind: 'money', value: 0, debts: 0 }] })}>Vermögensteil</Button></div>
        {death ? (
          <Fields>
            <Cash label="Kosten für Bestattung und Nachlass" hint="nur wenn höher als der Pauschbetrag: 15.000 € je Erbfall, bis 2024 10.300 €" value={t.estateCosts} onChange={(estateCosts) => set({ estateCosts })} />
            <Cash label="Andere Nachlassschulden" hint="Vermächtnisse, Pflichtteile, Darlehen" value={t.estateDebts} onChange={(estateDebts) => set({ estateDebts })} />
            {t.relation === 'spouse' && <Cash label="Zugewinnausgleich" hint="steuerfrei nach § 5 ErbStG" value={t.accruedGains} onChange={(accruedGains) => set({ accruedGains })} />}
            {t.relation === 'spouse' && t.accruedGains > 0 && <Cash label="Endvermögen des Verstorbenen" hint="zu Steuerwerten; leer: was hier für diesen Erbfall steht" value={t.finalAssets ?? 0} onChange={(finalAssets) => set({ finalAssets: finalAssets || undefined })} />}
            {(t.relation === 'spouse' || t.relation === 'child') && <Cash label="Kapitalwert der Hinterbliebenenrente" hint="kürzt den Freibetrag nach § 17 ErbStG" value={t.pensionValue} onChange={(pensionValue) => set({ pensionValue })} />}
            {t.relation === 'child' && <Field label="Geburtstag des Kindes" hint="Freibetrag § 17 bis 27 Jahre"><DateInput value={t.receiverBirthDate} onChange={(receiverBirthDate) => set({ receiverBirthDate })} /></Field>}
          </Fields>
        ) : (
          <Checkbox checked={t.taxPaidByGiver} onChange={(taxPaidByGiver) => set({ taxPaidByGiver })} label="Der Schenker zahlt auch die Steuer" />
        )}
        <button type="submit" hidden />
      </form>
    </Sheet>
  )
}

function ItemFields({ item: x, date, death, onChange, onRemove }: { item: Item; date: string; death: boolean; onChange: (change: Partial<Item>) => void; onRemove: () => void }) {
  const change = (kind: ItemKind) => onChange({ kind, home: kind === 'home' ? (x.home ?? { area: 140, selfUse: true }) : undefined, business: kind === 'business' ? (x.business ?? emptyBusiness) : undefined })
  return (
    <fieldset className="border border-line rounded-lg p-4 grid gap-3.5">
      <Fields>
        <Field label="Was"><TextInput value={x.label} onChange={(label) => onChange({ label })} placeholder={itemKinds[x.kind]} /></Field>
        <Field label="Art"><Select value={x.kind} onChange={change} options={itemKinds} /></Field>
        <Cash label="Wert für die Steuer" value={x.value} onChange={(value) => onChange({ value })} />
        <Cash label="Übernommene Schulden" value={x.debts} onChange={(debts) => onChange({ debts })} />
        {x.home && death && <Num label="Wohnfläche, m²" digits={0} value={x.home.area} onChange={(area) => onChange({ home: { ...x.home!, area } })} />}
      </Fields>
      {x.home && death && <Checkbox checked={x.home.selfUse} onChange={(selfUse) => onChange({ home: { ...x.home!, selfUse } })} label="Der Empfänger zieht unverzüglich selbst ein und bleibt zehn Jahre" />}
      <ReservedFields value={x.reserved ?? null} date={date} assetValue={x.value} onChange={(reserved) => onChange({ reserved })} />
      {x.business && <BusinessFields b={x.business} value={x.value} onChange={(business) => onChange({ business })} />}
      <div><Button size="sm" look="quiet" icon={Trash2} onClick={onRemove}>Vermögensteil entfernen</Button></div>
    </fieldset>
  )
}

function ReservedFields({ value: r, date, assetValue, onChange }: { value: Reserved | null; date: string; assetValue: number; onChange: (r: Reserved | null) => void }) {
  const set = (change: Partial<Reserved>) => onChange({ ...r!, ...change })
  const sexes = { f: 'Frau', m: 'Mann' }
  const result = r && (r.until !== 'life' || r.birthDate) ? capitalValue(r, date, assetValue) : null
  return (
    <div className="grid gap-3">
      <Checkbox checked={Boolean(r)} onChange={(on) => onChange(on ? { yearly: 0, until: 'life', sex: 'f' } : null)} label="Mit Nießbrauch, Wohnrecht oder Rente" />
      {r && (
        <>
          <Fields columns={3}>
            <Cash label="Wert im Jahr" hint="z. B. Miete nach Kosten" value={r.yearly} onChange={(yearly) => set({ yearly })} />
            <Field label="Dauer"><Select value={r.until} onChange={(until) => set({ until })} options={{ life: 'lebenslang', years: 'feste Jahre', forever: 'auf Dauer' }} /></Field>
            {r.until === 'years' && <Num label="Jahre" digits={0} value={r.years ?? 0} onChange={(years) => set({ years })} />}
            {r.until === 'life' && <Field label="Geboren am"><DateInput value={r.birthDate} onChange={(d) => set({ birthDate: d ?? undefined })} /></Field>}
            {r.until === 'life' && <Field label="Berechtigt"><Select value={r.sex} onChange={(sex) => set({ sex })} options={sexes} /></Field>}
            {r.until === 'life' && <Field label="Zweite Person, geboren" hint="endet mit dem letzten Tod"><DateInput value={r.secondBirthDate} onChange={(d) => set({ secondBirthDate: d ?? undefined, secondSex: r.secondSex ?? 'm' })} /></Field>}
            {r.until === 'life' && r.secondBirthDate && <Field label="Zweite Person"><Select value={r.secondSex} onChange={(secondSex) => set({ secondSex })} options={sexes} /></Field>}
          </Fields>
          {result ? <p className="text-sm text-muted">Kapitalwert {formatEuro(result.value)} = {formatEuro(result.yearly)} × {result.factor.toLocaleString('de-DE', { minimumFractionDigits: 3 })}{result.capped && ' (Jahreswert auf den 18,6. Teil begrenzt)'}. {result.source}</p> : <p className="text-sm text-warn">Für den Kapitalwert fehlt der Geburtstag.</p>}
        </>
      )}
    </div>
  )
}

function BusinessFields({ b, value, onChange }: { b: BusinessInput; value: number; onChange: (b: BusinessInput) => void }) {
  const set = (change: Partial<BusinessInput>) => onChange({ ...b, ...change })
  const part = favouredPart(value, b)
  const r = relieve([{ name: '', whole: value, value, base: value, input: b }], b.deductionUsed)
  const payroll = payrollRule(b)
  return (
    <div className="grid gap-3.5 border-t border-line pt-3.5">
      <Fields columns={3}>
        <Field label="Verschonung"><Select value={b.option} onChange={(option) => set({ option })} options={{ regular: '85 % (Regel)', full: '100 % (Antrag)', none: 'keine' }} /></Field>
        <Field label="Beteiligung des Gebers, %" hint="nur bei Kapitalgesellschaften"><NumberInput value={b.sharePercent} onChange={(sharePercent) => set({ sharePercent })} /></Field>
        <Num label="Beschäftigte" digits={0} value={b.employees} onChange={(employees) => set({ employees })} />
        <Cash label="Verwaltungsvermögen" hint="vermietete Grundstücke, Wertpapiere …" value={b.adminAssets} onChange={(adminAssets) => set({ adminAssets })} />
        <Cash label="davon jünger als 2 Jahre" value={b.youngAdmin} onChange={(youngAdmin) => set({ youngAdmin })} />
        <Cash label="Geld und Forderungen" value={b.cash} onChange={(cash) => set({ cash })} />
        <Cash label="Junge Finanzmittel" hint="Einlagen abzüglich Entnahmen, 2 Jahre" value={b.youngCash} onChange={(youngCash) => set({ youngCash })} />
        <Cash label="Schulden des Betriebs" value={b.debts} onChange={(debts) => set({ debts })} />
        <Num label="Abschlag Familienunternehmen, %" hint="§ 13a Abs. 9, bis 30" value={b.familyPercent} onChange={(n) => set({ familyPercent: Math.min(30, Math.max(0, n)) })} />
        <Cash label="Lohnsumme im Jahr" hint="Schnitt der letzten fünf Jahre" value={b.payroll} onChange={(payroll) => set({ payroll })} />
        <Field label="Verkauf nach Jahren" hint="Probe: leer = bleibt in der Familie"><NumberInput digits={0} value={b.soldAfter} onChange={(soldAfter) => set({ soldAfter })} /></Field>
      </Fields>
      <Checkbox checked={b.deductionUsed} onChange={(deductionUsed) => set({ deductionUsed })} label="Abzugsbetrag von 150.000 € in den letzten zehn Jahren schon genutzt" />
      <p className="text-sm text-muted">
        Steuerfrei bleiben {whole(r.exempt)} von {whole(value)}. Begünstigt {whole(part.value)}, Verwaltungsvermögen {percent(part.adminRatio)}.
        {part.value > 0 && payroll.minimum > 0 && ` Lohnsumme über ${payroll.years} Jahre: mindestens ${whole(payroll.minimum)}.`}
        {b.option === 'full' && part.adminRatio > 20 && ' Bei mehr als 20 % Verwaltungsvermögen entfällt nach einem Antrag auf 100 % jede Verschonung (BFH II R 25/20).'}
        {' '}Mehrere Betriebe rechnet das Ergebnis zusammen.
      </p>
    </div>
  )
}
