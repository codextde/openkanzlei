import { housingLimit, housingProblem, increasedRate, type Method, type RentalHousing, type SpecialDepreciation } from '~/core/assets/depreciation.ts'
import type { FiscalPeriod } from '~/core/assets/years.ts'
import { formatEuro } from '~/core/money.ts'
import { Callout, Checkbox, DateInput, Field, Fields, MoneyInput, NumberInput, Select, Switch, TextInput } from '../../kit/index.ts'
import type { AssetDraft, PlanDraft } from './draft.ts'
import { IfrsFields } from './IfrsFields.tsx'
import { type Book, type MethodKind, methodNames } from './parts.tsx'

const allowed: Record<AssetDraft['type'], MethodKind[]> = {
  movable: ['linear', 'declining', 'immediate', 'pool', 'digital', 'electricCar', 'units', 'none'],
  intangible: ['linear', 'digital', 'immediate', 'units', 'none'],
  goodwill: ['linear', 'none'],
  building: ['building', 'buildingDeclining', 'monument', 'linear', 'none'],
  land: ['none'],
  financial: ['none'],
}
/** IAS 16.62 and 38.98; goodwill and land are not written off (IAS 38.107, 16.58). */
const allowedIfrs: Record<AssetDraft['type'], MethodKind[]> = { movable: ['linear', 'declining', 'units', 'none'], intangible: ['linear', 'declining', 'units', 'none'], goodwill: ['none'], building: ['linear', 'declining', 'none'], land: ['none'], financial: ['none'] }
const start = (kind: MethodKind, months: number, year: number): Method =>
  kind === 'linear' || kind === 'declining' ? { kind, months } : kind === 'building' ? { kind, rate: 300 } : kind === 'monument' ? { kind, law: '7i', rate: 200 } : kind === 'units' ? { kind, total: 0, used: { [year]: 0 } } : ({ kind } as Method)
const rates = [{ value: 300, label: '3 % Betriebsgebäude oder Neubau ab 2023' }, { value: 200, label: '2 % Wohngebäude 1925 bis 2022' }, { value: 250, label: '2,5 % vor 1925' }]

/** Method, life and extras of one book. */
export function PlanFields({ plan, onChange, asset, book, years }: { plan: PlanDraft; onChange: (plan: PlanDraft) => void; asset: AssetDraft; book: Book; /** Fiscal years from the purchase on. */ years: FiscalPeriod[] }) {
  const { method } = plan
  const months = 'months' in method ? method.months : 120
  const set = (change: Partial<PlanDraft>) => onChange({ ...plan, ...change })
  const { special } = plan
  const setShare = (year: number, percent: number | null) => {
    const shares = { ...special!.shares, [year]: Math.round((percent ?? 0) * 100) }
    set({ special: { ...special!, shares: Object.fromEntries(Object.entries(shares).filter(([, v]) => v > 0)) } })
  }
  const kinds = book === 'ifrs' ? allowedIfrs[asset.type] : allowed[asset.type].filter((k) => k !== 'monument' || book === 'tax')
  const canSpecial = book === 'tax' && (asset.type === 'movable' || asset.type === 'building') && ['linear', 'declining', 'building', 'buildingDeclining'].includes(method.kind)
  return (
    <div className="grid grid-cols-1 gap-3.5">
      <Fields columns={3}>
        <Field label="Methode">
          <Select<MethodKind> value={method.kind} onChange={(kind) => set({ method: start(kind, months, years[0]!.year), special: undefined, proof: undefined })} options={kinds.map((k) => ({ value: k, label: methodNames[k] }))} />
        </Field>
        {(method.kind === 'linear' || method.kind === 'declining') && (
          <Field label="Nutzungsdauer in Jahren" hint={months % 12 ? `${months} Monate` : undefined}>
            <NumberInput min={0.1} value={months / 12} onChange={(v) => v && v > 0 && set({ method: { ...method, months: Math.max(1, Math.round(v * 12)) } })} />
          </Field>
        )}
        {method.kind === 'declining' && (
          <Field label="Satz in Prozent" hint={book === 'tax' ? 'Leer: höchster zulässiger Satz' : undefined}>
            <NumberInput digits={2} value={method.rate ? method.rate / 100 : null} onChange={(v) => set({ method: { ...method, rate: v ? Math.round(v * 100) : undefined } })} />
          </Field>
        )}
        {method.kind === 'building' && <Field label="Satz"><Select value={method.rate} onChange={(rate) => set({ method: { ...method, rate } })} options={rates} /></Field>}
        {method.kind === 'buildingDeclining' && <Field label="Baubeginn" hint="Beim Kauf der Tag des Vertrags (§ 7 Abs. 5a EStG)"><DateInput value={method.begun ?? null} onChange={(begun) => set({ method: { ...method, begun: begun ?? undefined } })} /></Field>}
        {method.kind === 'units' && (
          <Field label="Gesamtleistung" hint="Zum Beispiel Kilometer oder Stunden">
            <NumberInput value={method.total || null} onChange={(v) => set({ method: { ...method, total: v ?? 0 } })} />
          </Field>
        )}
        {book === 'calc' && <Field label="Wiederbeschaffungswert" hint="Leer: Anschaffungskosten"><MoneyInput value={plan.cost ?? null} onChange={(v) => set({ cost: v || undefined })} /></Field>}
        {!['none', 'immediate', 'pool', 'monument'].includes(method.kind) && <Field label="Restwert am Ende" hint={book === 'ifrs' ? 'Wird nicht abgeschrieben (IAS 16.53)' : 'Etwa 1,00 € Erinnerungswert'}><MoneyInput value={plan.residual ?? null} onChange={(v) => set({ residual: v || undefined })} /></Field>}
        {asset.takeoverDate && !plan.components?.length && (
          <>
            <Field label="Übernommener Buchwert"><MoneyInput value={plan.takeover?.value ?? null} onChange={(v) => set({ takeover: v === null ? undefined : { ...plan.takeover, value: v } })} /></Field>
            {(method.kind === 'linear' || method.kind === 'declining') && <Field label="Restmonate" hint="Leer: aus der Nutzungsdauer"><NumberInput digits={0} value={plan.takeover?.monthsLeft ?? null} onChange={(v) => plan.takeover && set({ takeover: { ...plan.takeover, monthsLeft: v || undefined } })} /></Field>}
          </>
        )}
      </Fields>
      {method.kind === 'units' && (
        <Field label="Leistung je Jahr">
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
            {years.slice(0, 6).map(({ year: y, name }) => (
              <label key={y} className="text-sm text-muted">{name}<NumberInput value={method.used[y] ?? null} onChange={(v) => set({ method: { ...method, used: { ...method.used, [y]: v ?? 0 } } })} /></label>
            ))}
          </div>
        </Field>
      )}
      {method.kind === 'monument' && <MonumentFields method={method} proof={plan.proof} years={years} onChange={set} />}
      {book === 'ifrs' && <IfrsFields plan={plan} onChange={set} asset={asset} />}
      {book === 'hgb' && (asset.type === 'movable' || asset.type === 'building') && <p className="text-sm text-faint">Sonderabschreibungen und erhöhte Absetzungen gelten nur steuerlich. Sie stehen unter „Steuerrecht“ im eigenen Plan.</p>}
      {canSpecial && (
        <div className="grid grid-cols-1 gap-2">
          <Switch checked={Boolean(special)} onChange={(on) => set({ special: on ? ({ kind: asset.type === 'building' ? 'rentalHousing' : 'sme', shares: asset.type === 'building' ? Object.fromEntries(years.slice(0, 4).map((y) => [y.year, 500])) : { [years[0]!.year]: 2000 }, ...(asset.type === 'building' ? { housing: { area: 0, application: asset.acquired, efficient: false } } : {}) } satisfies SpecialDepreciation) : undefined })}
            label={asset.type === 'building' ? 'Sonderabschreibung für Mietwohnungen' : 'Sonderabschreibung für kleine Betriebe'} hint={asset.type === 'building' ? '§ 7b EStG: bis 5 % im Jahr, vier Jahre lang' : '§ 7g Abs. 5 EStG: bis 40 % in fünf Jahren, Anschaffungen bis 2023 bis 20 %. Gewinn im Vorjahr höchstens 200.000 €'} />
          {special?.kind === 'rentalHousing' && <HousingFields housing={special.housing ?? { area: 0, application: asset.acquired, efficient: false }} cost={asset.cost} onChange={(housing) => set({ special: { ...special, housing } })} />}
          {special && (
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {years.slice(0, special.kind === 'rentalHousing' ? 4 : 5).map(({ year: y, name }) => (
                <label key={y} className="text-sm text-muted">{name}, %<NumberInput value={special.shares[y] ? special.shares[y] / 100 : null} onChange={(v) => setShare(y, v)} /></label>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function MonumentFields({ method, proof, years, onChange }: { method: Extract<Method, { kind: 'monument' }>; proof?: string; years: FiscalPeriod[]; onChange: (change: Partial<PlanDraft>) => void }) {
  const share = (year: number, n: number) => (method.shares ? (method.shares[year] ?? 0) : increasedRate(n))
  return (
    <>
      <p className="text-sm text-muted">Eine eigene Karte nur für die bescheinigten Baukosten, Zugang ist der Tag der Fertigstellung. Das Gebäude selbst läuft auf seiner Karte weiter.</p>
      <Fields columns={3}>
        <Field label="Vorschrift"><Select value={method.law} onChange={(law) => onChange({ method: { ...method, law } })} options={{ '7i': 'Baudenkmal (§ 7i EStG)', '7h': 'Sanierungsgebiet (§ 7h EStG)' }} /></Field>
        <Field label="Bescheinigung" hint={method.law === '7i' ? 'Behörde, Tag und Aktenzeichen' : 'Gemeinde, Tag und Aktenzeichen'}><TextInput value={proof} onChange={(v) => onChange({ proof: v || undefined })} /></Field>
        <Field label="Satz nach zwölf Jahren" hint="Satz des Gebäudes, falls ein Rest bleibt"><Select value={method.rate} onChange={(rate) => onChange({ method: { ...method, rate } })} options={rates} /></Field>
      </Fields>
      <Field label="Absetzung je Jahr in Prozent" hint="Acht Jahre bis 9 %, dann vier Jahre bis 7 %. Zuschüsse der Denkmalpflege mindern die Kosten.">
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {years.map(({ year: y, name }, n) => (
            <label key={y} className="text-sm text-muted">{name}<NumberInput digits={2} value={share(y, n) / 100} onChange={(v) => onChange({ method: { ...method, shares: { ...Object.fromEntries(years.map((x, i) => [x.year, share(x.year, i)])), [y]: Math.round((v ?? 0) * 100) } } })} /></label>
          ))}
        </div>
      </Field>
    </>
  )
}

function HousingFields({ housing, cost, onChange }: { housing: RentalHousing; cost: number; onChange: (housing: RentalHousing) => void }) {
  const problem = housing.area > 0 && cost > 0 ? housingProblem(cost, housing) : null
  const limit = housingLimit(housing)
  return (
    <div className="grid grid-cols-1 gap-2">
      <Fields columns={3}>
        <Field label="Wohnfläche in m²"><NumberInput value={housing.area || null} onChange={(v) => onChange({ ...housing, area: v ?? 0 })} /></Field>
        <Field label="Bauantrag vom"><DateInput value={housing.application} onChange={(v) => v && onChange({ ...housing, application: v })} /></Field>
      </Fields>
      <Checkbox checked={housing.efficient} onChange={(efficient) => onChange({ ...housing, efficient })} label="Effizienzhaus 40 mit Qualitätssiegel Nachhaltiges Gebäude" />
      {problem ? <Callout tone="warn">{problem}.</Callout> : housing.area > 0 && limit > 0 && <p className="text-sm text-muted">Höchste Bemessungsgrundlage {formatEuro(limit)} (§ 7b Abs. 3 EStG). Die Wohnungen müssen zehn Jahre entgeltlich vermietet sein.</p>}
    </div>
  )
}
