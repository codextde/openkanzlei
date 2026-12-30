import { type CostRiskInput, costRisk, costShare } from '~/core/legal/costs.ts'
import { formatEuro, formatWhole, sum } from '~/core/money.ts'
import { Card, Chart, Field, Fields, MoneyInput, NumberInput, Stat, Stats, Switch, Table } from '../../kit/index.ts'

export const newRisk = (value: number | null, change: Partial<CostRiskInput> = {}): CostRiskInput => ({ value: value ?? 10_000_00, value2: null, value3: null, preCourt: 0, settlement: false, vatOwn: 19, vatOther: 19, clients: 1, opponents: 1, evidence: 0, labour: false, ...change })

export function RiskForm({ input, onChange }: { input: CostRiskInput; onChange: (input: CostRiskInput) => void }) {
  const set = (change: Partial<CostRiskInput>) => onChange({ ...input, ...change })
  return (
    <Card title="Der Prozess">
      <div className="grid gap-4">
        <Fields>
          <Field label="Streitwert"><MoneyInput value={input.value} onChange={(v) => set({ value: v ?? 0 })} /></Field>
          <Field label="Zeugen, Gutachten je Instanz"><MoneyInput value={input.evidence} onChange={(v) => set({ evidence: v ?? 0 })} /></Field>
          <Field label="Wert in der Berufung"><MoneyInput placeholder="unverändert" value={input.value2} onChange={(v) => set({ value2: v || null })} /></Field>
          <Field label="Wert in der Revision"><MoneyInput placeholder="unverändert" value={input.value3} onChange={(v) => set({ value3: v || null })} /></Field>
          <Field label="Kläger, Mandanten"><NumberInput digits={0} min={1} value={input.clients} onChange={(v) => set({ clients: v ?? 1 })} /></Field>
          <Field label="Gegner"><NumberInput digits={0} min={1} value={input.opponents} onChange={(v) => set({ opponents: v ?? 1 })} /></Field>
        </Fields>
        <div>
          <Switch checked={input.preCourt > 0} onChange={(on) => set({ preCourt: on ? 1.3 : 0 })} label="Vorher außergerichtlich tätig" hint="Geschäftsgebühr 1,3 auf beiden Seiten, zur Hälfte angerechnet" />
          <Switch checked={input.settlement} onChange={(settlement) => set({ settlement })} label="Vergleich in erster Instanz" />
          <Switch checked={input.vatOwn === 0} onChange={(on) => set({ vatOwn: on ? 0 : 19 })} label="Mandant zieht Vorsteuer" />
          <Switch checked={input.vatOther === 0} onChange={(on) => set({ vatOther: on ? 0 : 19 })} label="Gegner zieht Vorsteuer" />
          <Switch checked={input.labour} onChange={(labour) => set({ labour })} label="Arbeitsgericht" hint="In erster Instanz zahlt jede Seite ihren Anwalt selbst (§ 12a ArbGG)" />
        </div>
      </div>
    </Card>
  )
}

export function RiskResult({ input }: { input: CostRiskInput }) {
  if (!input.value) return <Card><p className="text-muted">Bitte den Streitwert angeben.</p></Card>
  const list = costRisk(input)
  const won = [100, 75, 50, 25, 0]
  return (
    <div className="grid gap-4">
      <Stats>{list.map((i) => <Stat key={i.no} label={`${i.label} verloren`} value={formatEuro(i.running)} delta={i.no === 1 ? 'eigene und fremde Kosten' : 'alle Instanzen zusammen'} />)}</Stats>
      <Card title="Kosten je Instanz" flush>
        <Table rows={list} rowKey={(i) => i.no} columns={[
          { key: 'label', label: 'Instanz', sortable: false }, { key: 'own', label: 'Eigener Anwalt', type: 'money', sortable: false, total: true }, { key: 'other', label: 'Anwalt der Gegenseite', type: 'money', sortable: false, total: true }, { key: 'court', label: 'Gericht', type: 'money', sortable: false, total: true },
          ...(input.evidence ? [{ key: 'evidence', label: 'Beweise', type: 'money' as const, sortable: false, total: true }] : []), { key: 'total', label: 'Zusammen', type: 'money', sortable: false, total: true },
        ]} />
      </Card>
      <Card title="Wenn nur ein Teil gewonnen wird">
        <Chart height={200} labels={won.map((w) => `${w} %`)} series={[{ label: 'Eigene Kosten, erste Instanz', values: won.map((w) => share(list[0]!, w, input.labour)) }, { label: 'mit Berufung', values: won.map((w) => sum(list.slice(0, 2).map((i) => share(i, w, input.labour)))) }]} format={(v) => `${formatWhole(v)} €`} />
        <p className="text-sm text-muted mt-3">Kosten werden nach dem Verhältnis von Gewinnen und Verlieren geteilt (§§ 91, 92 ZPO). Reisekosten und Vollstreckung kommen dazu.</p>
      </Card>
    </div>
  )
}
/** In the first instance of labour courts the own lawyer is never paid back. */
const share = (i: ReturnType<typeof costRisk>[number], won: number, labour: boolean) => (labour && i.no === 1 ? i.own + costShare({ ...i, own: 0 }, won) : costShare(i, won))
