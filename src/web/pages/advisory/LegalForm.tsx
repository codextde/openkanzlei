import { useMemo, useState } from 'react'
import { breakEvens, compareLegalForms, type LegalFormInput, profitCurve, type VariantKey, variantLabel, type VariantYear } from '~/core/advisory/legalForm.ts'
import { states } from '~/core/advisory/calc/types.ts'
import { formatWhole } from '~/core/money.ts'
import { Card, Chart, Checkbox, Details, Field, Fields, NumberInput, Select, Stat, Stats, Switch } from '../../kit/index.ts'
import { Cash, CasePage, type Editor, Figures, Num, percent, Sides, whole } from './shared.tsx'

export default function LegalForm() {
  return (
    <CasePage kind="legalForm" title="Rechtsformvergleich" hint="Steuern und Sozialversicherung von Unternehmen und Inhabern zusammen" intro="Einzelunternehmen, Personengesellschaft, § 34a, Option nach § 1a KStG und GmbH nebeneinander, über mehrere Jahre. Gewinn und Hebesatz kommen aus der Buchführung.">
      {(editor) => <Comparison {...editor} />}
    </CasePage>
  )
}

const rows: [string, (y: VariantYear) => number, boolean?][] = [
  ['Gewinn vor Gehalt und Steuern', (y) => y.profit, true], ['Mehrkosten der Rechtsform', (y) => -y.extraCosts], ['Gewerbesteuer', (y) => -y.tradeTax], ['Körperschaftsteuer', (y) => -y.corporateTax], ['Einkommensteuer', (y) => -y.incomeTax],
  ['Solidaritätszuschlag', (y) => -y.soli], ['Kirchensteuer', (y) => -y.churchTax], ['Sozialversicherung', (y) => -y.social], ['Altersvorsorge', (y) => -y.provision], ['Bleibt im Unternehmen', (y) => -y.kept], ['Für das Privatleben', (y) => y.privateNet, true],
]

function Comparison({ input: i, set, notes }: Editor<'legalForm'>) {
  const [year, setYear] = useState(i.year)
  const variants = useMemo(() => compareLegalForms(i), [i])
  const shown = Math.min(Math.max(year, i.year), i.year + i.years - 1)
  const curve = useMemo(() => profitCurve(i, i.year, 12), [i])
  const points = useMemo(() => breakEvens(i, i.year), [i])
  const label = (k: VariantKey) => variantLabel(k, i)
  const best = variants.reduce((a, b) => (b.total < a.total ? b : a))
  const lasting = variants.reduce((a, b) => (b.final < a.final ? b : a))
  const dearest = variants.reduce((a, b) => (b.total > a.total ? b : a))
  const keep = points.find((p) => p.company === 'gmbhKeep')
  const profits = variants[0]!.years.reduce((n, y) => n + y.profit, 0)
  const lines = curve.rows.filter((r) => ['sole', 'partnership', 'retained', 'gmbhKeep', 'gmbhPay'].includes(r.key)).slice(0, 4)
  return (
    <Sides inputs={<Inputs i={i} set={set} />}>
      <Stats>
        <Stat label={`Kleinste Belastung ${i.year} bis ${i.year + i.years - 1}`} value={whole(best.total)} delta={`${label(best.key)}, ${percent((best.total / Math.max(1, profits)) * 100)} vom Gewinn`} />
        <Stat label="Unterschied zur teuersten" value={whole(dearest.total - best.total)} delta={label(dearest.key)} />
        <Stat label="Kleinste mit späterer Steuer" value={whole(lasting.final)} delta={label(lasting.key)} />
        {keep && <Stat label={`GmbH günstiger ab Gewinn, ${i.year}`} value={keep.profit === null ? 'nie bis 1 Mio. €' : whole(keep.profit)} delta={`${label(keep.company).replace('GmbH, ', '')}; gegen ${label(keep.person)}`} />}
      </Stats>
      <Card title="Belastung in Euro" flush>
        <Figures head={[...variants[0]!.years.map((y) => y.year), 'Summe', 'Später', 'Zusammen']} first="Rechtsform"
          rows={variants.map((v) => ({ id: v.key, label: label(v.key), mark: v === best, values: [...v.years.map((y) => y.burden), v.total, v.latent, v.final] }))} />
        <p className="px-4 py-3 text-sm text-muted">Belastung: alle Steuern, Sozialversicherung und Mehrkosten der Rechtsform; grün ist die kleinste Summe. Später: was anfällt, wenn der einbehaltene Gewinn einmal entnommen oder ausgeschüttet wird.</p>
      </Card>
      <Card title={`Belastung nach Gewinn, ${i.year}`}>
        <Chart kind="line" height={230} labels={curve.profits.map(formatWhole)} series={lines.map((r) => ({ label: label(r.key), values: r.burden }))} />
      </Card>
      <Card title="So setzt es sich zusammen" flush actions={<Select aria-label="Jahr" className="w-24!" value={shown} onChange={setYear} options={variants[0]!.years.map((y) => ({ value: y.year, label: String(y.year) }))} />}>
        <Figures head={variants.map((v) => label(v.key))} rows={rows.map(([name, value, sum]) => ({ id: name, label: name, sum, values: variants.map((v) => value(v.years[shown - i.year]!) || 0) }))} />
        {variants.some((v) => v.years[shown - i.year]!.short > 0) && <p className="px-4 pt-3 text-sm text-warn">Weniger als der angegebene Bedarf bleibt bei: {variants.filter((v) => v.years[shown - i.year]!.short > 0).map((v) => label(v.key)).join(', ')}.</p>}
        <p className="px-4 py-3 text-sm text-muted">Körperschaftsteuer 15 % bis 2027, danach jedes Jahr ein Punkt weniger bis 10 % ab 2032. Der Einkommensteuertarif 2027 gilt hier auch für spätere Jahre, ein neuer ist noch nicht beschlossen.</p>
      </Card>
      {notes}
    </Sides>
  )
}

function Inputs({ i, set }: { i: LegalFormInput; set: Editor<'legalForm'>['set'] }) {
  const gmbh = (change: Partial<LegalFormInput['gmbh']>) => set({ gmbh: { ...i.gmbh, ...change } })
  return (
    <>
      <Card title="Unternehmen">
        <Fields>
          <div className="sm:col-span-2"><Cash label="Gewinn vor Gehalt der Inhaber und Steuern" value={i.profit} onChange={(profit) => set({ profit })} /></div>
          <Num label="Wachstum im Jahr, %" value={i.growth} onChange={(growth) => set({ growth })} />
          <Num label="Hebesatz, %" digits={0} value={i.multiplier} onChange={(multiplier) => set({ multiplier })} />
          <Field label="Erstes Jahr"><Select value={i.year} onChange={(year) => set({ year })} options={[2025, 2026, 2027, 2028, 2029, 2030].map((y) => ({ value: y, label: String(y) }))} /></Field>
          <Field label="Jahre"><Select value={i.years} onChange={(years) => set({ years })} options={[1, 2, 3, 4, 5, 6, 8, 10].map((y) => ({ value: y, label: String(y) }))} /></Field>
          <Field label="Inhaber" hint="gleiche Anteile"><NumberInput digits={0} min={1} value={i.partners} onChange={(v) => set({ partners: v ?? 1 })} /></Field>
          <Cash label="Zinsen, Mieten" hint="Anteile nach § 8 Nr. 1 GewStG" value={i.financing} onChange={(financing) => set({ financing })} />
        </Fields>
        <div className="mt-3"><Checkbox checked={i.freelance} onChange={(freelance) => set({ freelance })} label="Freier Beruf, ohne GmbH keine Gewerbesteuer" /></div>
      </Card>
      <Card title={i.partners > 1 ? 'Jeder Inhaber' : 'Inhaber'}>
        <Fields>
          <Cash label="Übriges Einkommen" hint="z. B. Lohn des Partners" value={i.otherIncome} onChange={(otherIncome) => set({ otherIncome })} />
          <Cash label="Bedarf im Jahr" hint="zum Leben, netto" value={i.privateNeed} onChange={(privateNeed) => set({ privateNeed })} />
          <Field label="Bundesland"><Select value={i.state} onChange={(state) => set({ state })} options={states} /></Field>
          <Field label="Kirche"><Select value={i.church ?? 'none'} onChange={(v) => set({ church: v === 'none' ? null : (v as 'ev') })} options={{ none: 'keine', ev: 'evangelisch', rk: 'katholisch' }} /></Field>
          <Num label="Kinder" digits={0} value={i.children} onChange={(children) => set({ children })} />
          <Cash label="Altersvorsorge" hint="Rürup, Versorgungswerk" value={i.pensionSaving} onChange={(pensionSaving) => set({ pensionSaving })} />
          <Field label="Krankenkasse"><Select value={i.health} onChange={(health) => set({ health })} options={{ gkv: 'gesetzlich', pkv: 'privat' }} /></Field>
          {i.health === 'pkv' ? <Cash label="Beitrag im Jahr" value={i.pkvPremium} onChange={(pkvPremium) => set({ pkvPremium })} /> : <Num label="Zusatzbeitrag, %" value={i.gkvExtra} onChange={(gkvExtra) => set({ gkvExtra })} />}
        </Fields>
        <div className="mt-3"><Checkbox checked={i.joint} onChange={(joint) => set({ joint })} label="Zusammenveranlagung" /></div>
      </Card>
      <Card title="GmbH">
        <Fields>
          <Cash label="Gehalt im Jahr" hint={i.partners > 1 ? 'je Inhaber' : undefined} value={i.gmbh.salary} onChange={(salary) => gmbh({ salary })} />
          <Cash label="Mehrkosten im Jahr" hint="Abschluss, Offenlegung" value={i.gmbh.costs} onChange={(costs) => gmbh({ costs })} />
          <Cash label="Pensionszusage" hint="Zuführung im Jahr" value={i.gmbh.pension} onChange={(pension) => gmbh({ pension })} />
          <Cash label="Mehrkosten Co. KG" value={i.coKgCosts} onChange={(coKgCosts) => set({ coKgCosts })} />
        </Fields>
        <div className="mt-2"><Switch checked={i.gmbh.insured} onChange={(insured) => gmbh({ insured })} label="Sozialversicherungspflichtig" hint="Geschäftsführer ohne beherrschenden Einfluss" /></div>
      </Card>
      <Details label="Wie gerechnet wird">
        <ul className="list-disc pl-4 text-sm text-muted grid gap-1">
          <li>Personengesellschaft: Gewerbesteuer mit Freibetrag 24.500 € und Anrechnung nach § 35 EStG.</li>
          <li>§ 34a EStG: begünstigt ist, was nach Steuern, Vorsorge und Bedarf im Betrieb bleibt.</li>
          <li>GmbH: Gehalt mindert den Gewinn; Ausschüttungen mit 25 % Abgeltungsteuer oder nach dem Teileinkünfteverfahren, was günstiger ist.</li>
          <li>Freiwillig gesetzlich Versicherte zahlen auf alle Einkünfte bis zur Beitragsbemessungsgrenze.</li>
        </ul>
      </Details>
    </>
  )
}
