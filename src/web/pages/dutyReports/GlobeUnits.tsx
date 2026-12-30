import { useState } from 'react'
import { BookOpen, Plus } from 'lucide-react'
import { Link } from 'wouter'
import { type Correction, emptyGlobeState, emptyUnit, excludedForms, type Globe, type GlobeState, type GlobeUnit, parentOf, recalculationLaws, unitFigures, unitForms, unitKinds } from '~/core/tax/reliefs/globe.ts'
import { globeItems, itemIds, needsOther } from '~/core/tax/reliefs/globeItems.ts'
import { Button, Callout, Card, Empty, Field, Fields, MoneyInput, NumberInput, Select, Switch, Table } from '../../kit/index.ts'
import { Cash, EditRows, Num, whole } from '../advisory/shared.tsx'
import { Choice, Editor, Group, Line, newId, State, stateName, Text } from './shared.tsx'

interface Props {
  globe: Globe
  busy: boolean
  mayWrite: boolean
  onSave: (globe: Globe, done: () => void) => void
  onBooks: () => void
  /** Companies the books gave nothing for, after the last click. */
  taken?: { noBooks: string[]; noRate: string[] }
}
export function GlobeUnits({ globe: g, busy, mayWrite, onSave, onBooks, taken }: Props) {
  const [unit, setUnit] = useState<GlobeUnit | null>(null)
  const [state, setState] = useState<GlobeState | null>(null)
  const known = g.units.some((u) => u.id === unit?.id)
  const keep = (units: GlobeUnit[]) => {
    const missing = [...new Set(units.map((u) => u.country))].filter((c) => c && !g.states.some((s) => s.country === c)).map(emptyGlobeState)
    onSave({ ...g, units, states: [...g.states, ...missing], filing: { ...g.filing, unit: units.some((u) => u.id === g.filing.unit) ? g.filing.unit : (units.find((u) => u.country === 'DE')?.id ?? '') } }, () => setUnit(null))
  }
  const top = parentOf(g.units)
  const add = mayWrite && <><Button size="sm" icon={BookOpen} busy={busy} onClick={onBooks}>Aus der Buchführung</Button><Button size="sm" icon={Plus} onClick={() => setUnit({ ...emptyUnit(newId(), g.units.length ? '' : 'DE'), holders: top ? [{ unit: top.id, share: 100 }] : [] })}>Einheit</Button></>
  const states = [...new Set(g.units.filter((u) => u.kind !== 'excluded').map((u) => u.country))]
  return (
    <>
      {taken && taken.noBooks.length + taken.noRate.length > 0 && <Callout tone="warn" title="Nicht aus der Buchführung übernommen">
        {taken.noBooks.length > 0 && <p>Für dieses Jahr ohne Buchführung: {taken.noBooks.join(', ')}.</p>}
        {taken.noRate.length > 0 && <p>Ohne Durchschnittskurs im <Link className="text-accent" href="~/konzern">Konzernabschluss</Link>: {taken.noRate.join(', ')}.</p>}
        <p>Eingetragene Zahlen sind geblieben. Fehlende tragen Sie an der Einheit in Euro ein.</p>
      </Callout>}
      <Card flush title="Einheiten der Gruppe" actions={g.units.length > 0 && add}>
        {g.units.length === 0 ? <Empty title="Noch keine Einheit" action={<span className="inline-flex flex-wrap justify-center gap-2">{add}</span>}>Tragen Sie die Gesellschaften und Betriebsstätten mit den Zahlen ihrer Konzernpakete ein. Für Gesellschaften, deren Bücher hier geführt werden, übernimmt das Programm die Zahlen.</Empty> : (
          <Table rows={g.units} rowKey={(u) => u.id} onRow={setUnit} columns={[
            { key: 'name', label: 'Einheit', render: (u) => <><span className="block">{u.name || 'Ohne Namen'}</span><span className="block text-sm text-muted">{u === top ? 'Oberste Muttergesellschaft' : u.kind === 'company' ? u.holders.map((h) => `${h.share.toLocaleString('de-DE')} % ${g.units.find((x) => x.id === h.unit)?.name ?? ''}`).join(', ') : unitKinds[u.kind]}</span></> },
            { key: 'country', label: 'Staat', wide: true, value: (u) => stateName(u.country) },
            { key: 'income', label: 'Mindeststeuer-Gewinn', type: 'money', value: (u) => unitFigures(u).income, render: (u) => whole(unitFigures(u).income) },
            { key: 'taxes', label: 'Erfasste Steuern', type: 'money', wide: true, value: (u) => unitFigures(u).taxes, render: (u) => whole(unitFigures(u).taxes) },
          ]} />
        )}
      </Card>
      {states.length > 0 && <Card flush title="Staaten und Wahlrechte">
        <ul>{states.map((c) => { const s = g.states.find((x) => x.country === c) ?? emptyGlobeState(c); return <Line key={c} title={stateName(c)} sub={choices(s) || 'Keine Angaben'} onClick={() => setState(s)} /> })}</ul>
      </Card>}
      {unit && <UnitEditor start={unit} g={g} busy={busy} onClose={() => setUnit(null)} onSave={mayWrite ? (u) => keep(known ? g.units.map((x) => (x.id === u.id ? u : x)) : [...g.units, u]) : undefined}
        onRemove={known && mayWrite ? () => keep(g.units.filter((x) => x.id !== unit.id).map((x) => ({ ...x, holders: x.holders.filter((h) => h.unit !== unit.id), corrections: x.corrections.map((c) => (c.other === unit.id ? { ...c, other: '' } : c)) }))) : undefined} />}
      {state && <StateEditor start={state} busy={busy} onClose={() => setState(null)} onSave={mayWrite ? (s) => onSave({ ...g, states: g.states.some((x) => x.country === s.country) ? g.states.map((x) => (x.country === s.country ? s : x)) : [...g.states, s] }, () => setState(null)) : undefined} />}
    </>
  )
}
const choices = (s: GlobeState) => [s.iir && 'Primärergänzungssteuer', s.utpr && 'Sekundärergänzungssteuer', s.nationalRule !== 'none' && 'nationale Ergänzungssteuer', s.report && 'Test mit dem Länderbericht', s.small && 'Wesentlichkeitsgrenze', s.lossClaim !== null && 'Verlustwahlrecht', s.recalculations.length > 0 && 'Neuberechnung'].filter(Boolean).join(', ').replace(/^./, (x) => x.toUpperCase())

const itemOptions = itemIds.map((value) => ({ value, label: globeItems[value][2] }))
function UnitEditor({ start, g, busy, onSave, onRemove, onClose }: { start: GlobeUnit; g: Globe; busy: boolean; onSave?: (u: GlobeUnit) => void; onRemove?: () => void; onClose: () => void }) {
  const others = g.units.filter((u) => u.id !== start.id).map((u) => ({ value: u.id, label: u.name }))
  return (
    <Editor start={start} title={start.name || 'Einheit'} busy={busy} onSave={onSave} onRemove={onRemove} onClose={onClose}>
      {(u, set) => <>
        <Fields>
          <Text label="Name" value={u.name} onChange={(name) => set({ name })} /><State label="Staat" value={u.country} onChange={(country) => set({ country })} />
          <Text label="Steuernummer" value={u.tin} onChange={(tin) => set({ tin: u.country === 'DE' ? tin.replace(/\s/g, '') : tin })} hint={u.country === 'DE' ? 'Bundesschema, 13 Ziffern' : 'Nummer in diesem Staat'} />
          <Choice label="Art" value={u.kind} onChange={(kind) => set({ kind, form: kind === 'excluded' ? 'nonprofit' : 'plain' })} options={unitKinds} />
          <Choice label={u.kind === 'excluded' ? 'Grund' : 'Steuerliche Behandlung'} value={u.form} onChange={(form) => set({ form: form as GlobeUnit['form'] })} options={u.kind === 'excluded' ? excludedForms : unitForms} />
          {(u.kind === 'minority' || u.kind === 'venture') && <Text label="Gemeinsam berechnet mit" value={u.part} onChange={(part) => set({ part })} hint="Name der Teilgruppe, leer wenn die Einheit allein steht" />}
        </Fields>
        <Group title="Beteiligungen">
          <EditRows narrow rows={u.holders} onChange={(holders) => set({ holders })} add="Beteiligung" create={() => ({ unit: others[0]?.value ?? '', share: 100 })} empty="Ohne Eintrag ist sie die oberste Muttergesellschaft." columns={[
            { label: 'Gehalten von', width: 'minmax(0,1fr)', cell: (h, change) => <Select value={h.unit} onChange={(unit) => change({ unit })} options={others} /> },
            { label: 'Anteil am Gewinn in %', width: '150px', right: true, cell: (h, change) => <NumberInput digits={2} value={h.share} onChange={(share) => change({ share: share ?? 0 })} /> },
          ]} />
        </Group>
        {u.kind !== 'excluded' && <>
          <Group title="Zahlen des Jahres">
            <Fields>
              <Cash label="Jahresüberschuss nach Steuern" value={u.income} onChange={(income) => set({ income })} hint="Aus dem Konzernpaket, vor der Konsolidierung" /><Cash label="Ertragsteuern im Ergebnis" value={u.taxExpense} onChange={(taxExpense) => set({ taxExpense })} hint="Laufend und latent, § 19" />
              <Cash label="Laufende erfasste Steuern" value={u.current} onChange={(current) => set({ current })} /><Cash label="Latente Steuern" value={u.deferred} onChange={(deferred) => set({ deferred })} hint="Aufwand plus, Ertrag minus" />
              <Num label="Satz der latenten Steuern in %" value={u.deferredRate} onChange={(deferredRate) => set({ deferredRate })} hint="Über 15 % wird umgerechnet, § 50" /><Cash label="Umsatz" value={u.revenue} onChange={(revenue) => set({ revenue })} />
              <Cash label="Lohnkosten" value={u.payroll} onChange={(payroll) => set({ payroll })} hint="Mit Sozialabgaben, § 59" /><Cash label="Sachanlagen" value={u.assets} onChange={(assets) => set({ assets })} hint="Durchschnitt aus Anfang und Ende, § 60" />
              <Num label="Beschäftigte, Vollzeit" digits={1} value={u.employees} onChange={(employees) => set({ employees })} /><Cash label="Gewinn im neu berechneten Jahr" value={u.earlier} onChange={(earlier) => set({ earlier })} hint="Nur für Jahre ohne Gewinn, § 54 Abs. 4" />
            </Fields>
          </Group>
          <Group title="Korrekturen">
            <EditRows<Correction> rows={u.corrections} onChange={(corrections) => set({ corrections })} add="Korrektur" create={() => ({ item: 'dividends', amount: 0, other: '', note: '' })} empty="Plus erhöht Gewinn oder Steuern, Minus senkt sie." columns={[
              { label: 'Vorschrift', width: 'minmax(0,2fr)', cell: (c, change) => <Select value={c.item} onChange={(item) => change({ item, other: needsOther(item) ? c.other : '' })} options={itemOptions} /> },
              { label: 'Betrag', width: '130px', right: true, cell: (c, change) => <MoneyInput value={c.amount} onChange={(v) => change({ amount: v ?? 0 })} /> },
              { label: 'Andere Einheit', width: 'minmax(0,1fr)', cell: (c, change) => (needsOther(c.item) ? <Select value={c.other} onChange={(other) => change({ other })} options={[{ value: '', label: 'Wählen' }, ...others]} /> : <span className="text-faint">–</span>) },
            ]} />
          </Group>
          <Callout tone="accent" title={`Mindeststeuer-Gewinn ${whole(unitFigures(u).income)}`}>Angepasste erfasste Steuern {whole(unitFigures(u).taxes)}, davon latent {whole(unitFigures(u).deferred)}.</Callout>
        </>}
      </>}
    </Editor>
  )
}

const nationalRules = { none: 'Keine', credit: 'Betrag wird angerechnet, § 54', harbour: 'Safe Harbour, § 81' } as const
const nothing = { revenue: 0, income: 0, result: 0 }
function StateEditor({ start, busy, onSave, onClose }: { start: GlobeState; busy: boolean; onSave?: (s: GlobeState) => void; onClose: () => void }) {
  const home = start.country === 'DE'
  return (
    <Editor start={start} title={stateName(start.country)} hint="Gilt für alle Einheiten des Staats außer Joint Ventures, Investmenteinheiten und Einheiten im Minderheitseigentum" busy={busy} onSave={onSave} onClose={onClose}>
      {(s, set) => <>
        {!home && <Group title="Regeln des Staats">
          <Switch checked={s.iir} onChange={(iir) => set({ iir })} label="Anerkannte Primärergänzungssteuer" /><Switch checked={s.utpr} onChange={(utpr) => set({ utpr })} label="Anerkannte Sekundärergänzungssteuer" />
          <Fields>
            <Choice label="Anerkannte nationale Ergänzungssteuer" value={s.nationalRule} onChange={(nationalRule) => set({ nationalRule })} options={nationalRules} />
            {s.nationalRule !== 'none' && <><Cash label="Betrag dieser Steuer" value={s.national} onChange={(national) => set({ national })} /><Text label="Rechnungslegung dafür" value={s.standard} onChange={(standard) => set({ standard })} placeholder="Wie im Konzern" /></>}
          </Fields>
        </Group>}
        <Group title="Wahlrechte">
          <Switch checked={s.report} onChange={(report) => set({ report })} label="Test mit dem Länderbericht, § 84" hint="Nur wenn der Antrag für jedes Jahr seit Beginn gestellt wurde" />
          <Switch checked={s.small} onChange={(small) => set({ small })} label="Wesentlichkeitsgrenze, § 56" hint="Im Schnitt von drei Jahren unter 10 Mio. € Umsatz und unter 1 Mio. € Gewinn" />
          {s.small && [0, 1].map((n) => { const b = s.before[n] ?? null; const put = (value: typeof b) => set({ before: s.before.map((x, m) => (m === n ? value : x)) }); return (
            <div key={n} className="grid gap-3 border-l-2 border-line pl-4"><Switch checked={b !== null} onChange={(on) => put(on ? nothing : null)} label={n === 0 ? 'Im Vorjahr gab es dort Einheiten' : 'Im Jahr davor gab es dort Einheiten'} />
              {b && <Fields><Cash label="Umsatz" value={b.revenue} onChange={(revenue) => put({ ...b, revenue })} /><Cash label="Mindeststeuer-Gewinn" value={b.income} onChange={(income) => put({ ...b, income })} /><Cash label="Jahresüberschuss" value={b.result} onChange={(result) => put({ ...b, result })} /></Fields>}</div>) })}
          <Switch checked={s.noAllowance} onChange={(noAllowance) => set({ noAllowance })} label="Auf den Freibetrag verzichten, § 58 Abs. 2" />
          <Switch checked={s.payLoss} onChange={(payLoss) => set({ payLoss })} label="Bei Gesamtverlust sofort zahlen, § 46" hint="Sonst trägt das Programm die Differenz vor" />
          <Switch checked={s.lossClaim !== null} onChange={(on) => set({ lossClaim: on ? 0 : null })} label="Verlustwahlrecht statt latenter Steuern, § 51" />
        </Group>
        <Group title="Aus Vorjahren">
          <Fields>
            <Cash label="Vortrag negativer Steuern" value={s.carried} onChange={(carried) => set({ carried })} hint="§ 46 Abs. 3" />
            {s.lossClaim !== null && <Cash label="Latenter Anspruch am Jahresanfang" value={s.lossClaim} onChange={(lossClaim) => set({ lossClaim })} hint="§ 51" />}
          </Fields>
          {s.recalculations.map((r, n) => { const put = (change: Partial<typeof r>) => set({ recalculations: s.recalculations.map((x, m) => (m === n ? { ...x, ...change } : x)) }); return (
            <div key={n} className="grid gap-3 border-l-2 border-line pl-4">
              <Fields>
                <Field label="Neu berechnetes Jahr"><NumberInput digits={0} value={r.year} onChange={(year) => put({ year: year ?? r.year })} /></Field><Choice label="Grund" value={r.law} onChange={(law) => put({ law })} options={recalculationLaws} />
                <Cash label="Gewinn bisher" value={r.income} onChange={(income) => put({ income })} /><Cash label="Steuern bisher" value={r.taxes} onChange={(taxes) => put({ taxes })} /><Cash label="Freibetrag" value={r.allowance} onChange={(allowance) => put({ allowance })} />
                <Cash label="Änderung des Gewinns" value={r.incomeChange} onChange={(incomeChange) => put({ incomeChange })} /><Cash label="Änderung der Steuern" value={r.taxChange} onChange={(taxChange) => put({ taxChange })} hint="Weniger Steuern mit Minus" />
              </Fields>
              <div><Button size="sm" look="quiet" onClick={() => set({ recalculations: s.recalculations.filter((_, m) => m !== n) })}>Jahr entfernen</Button></div>
            </div>) })}
          <div><Button size="sm" icon={Plus} onClick={() => set({ recalculations: [...s.recalculations, { year: 2024, law: 'less', income: 0, taxes: 0, allowance: 0, incomeChange: 0, taxChange: 0 }] })}>Vorjahr neu berechnen</Button></div>
        </Group>
      </>}
    </Editor>
  )
}
