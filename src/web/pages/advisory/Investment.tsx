import { useMemo } from 'react'
import { assessInvestment, type InvestmentResult } from '~/core/advisory/financing.ts'
import { Card, Chart, Fields, Stat, Stats, Table } from '../../kit/index.ts'
import { MoneyInput } from '../../kit/index.ts'
import { Cash, type EditColumn, type Editor, EditRows, Num, percent, Sides, whole } from './shared.tsx'

const years = (n: number | null) => (n === null ? 'nicht im Zeitraum' : `${n.toLocaleString('de-DE')} Jahre`)
interface Flow {
  amount: number
}
const column: EditColumn<Flow> = { label: 'Überschuss je Jahr', width: 'minmax(120px,1fr)', right: true, cell: (r, put) => <MoneyInput aria-label="Überschuss" value={r.amount} onChange={(v) => put({ amount: v ?? 0 })} /> }

export function Investment({ input: i, set, notes }: Editor<'investment'>) {
  const r = useMemo(() => assessInvestment(i), [i])
  return (
    <Sides inputs={
      <>
        <Card title="Anschaffung">
          <Fields>
            <Cash label="Preis netto" value={i.amount} onChange={(amount) => set({ amount })} />
            <Cash label="Verkaufswert am Ende" value={i.residual} onChange={(residual) => set({ residual })} />
            <Num label="Kalkulationszins, %" value={i.rate} onChange={(rate) => set({ rate })} />
            <Num label="Steuersatz, %" hint="0 = ohne Steuern" value={i.tax} onChange={(tax) => set({ tax })} />
            <Num label="Nutzungsdauer, Jahre" value={i.life} onChange={(life) => set({ life })} />
          </Fields>
        </Card>
        <Card title="Einnahmen abzüglich Ausgaben">
          <EditRows<Flow> narrow rows={i.flows.map((amount) => ({ amount }))} onChange={(rows) => rows.length && set({ flows: rows.map((x) => x.amount) })} add="Jahr" create={() => ({ amount: i.flows.at(-1) ?? 0 })} columns={[column]} />
        </Card>
      </>
    }>
      <Stats>
        <Stat label="Kapitalwert" value={whole(r.npv)} tone={r.npv >= 0 ? 'good' : 'bad'} delta={r.npv >= 0 ? 'Die Investition lohnt sich' : 'Bringt weniger als der Zins'} />
        <Stat label="Interner Zinsfuß" value={percent(r.irr, 2)} delta={i.tax ? `nach Steuern, gegen ${percent(i.rate * (1 - i.tax / 100), 2)}` : `gegen ${percent(i.rate, 2)}`} />
        <Stat label="Zurückverdient nach" value={years(r.payback)} delta={`mit Zinsen: ${years(r.paybackDiscounted)}`} />
        <Stat label="Annuität" value={whole(r.annuity)} delta="Vorteil je Jahr" />
      </Stats>
      <Card title="Stand nach Jahren"><Chart height={200} labels={['heute', ...r.years.map((y) => String(y.year))]} series={[{ label: 'mit Zinsen', values: [-i.amount, ...r.years.map((y) => y.presentBalance)] }]} /></Card>
      <Card title="Rechenweg" flush>
        <Table<InvestmentResult['years'][number]> rows={r.years} rowKey={(y) => y.year} columns={[{ key: 'year', label: 'Jahr', sortable: false }, { key: 'flow', label: 'Überschuss', type: 'money', sortable: false }, { key: 'tax', label: 'Steuer', type: 'money', sortable: false, wide: true }, { key: 'net', label: 'Nach Steuer', type: 'money', sortable: false }, { key: 'present', label: 'Barwert', type: 'money', sortable: false }, { key: 'presentBalance', label: 'Stand mit Zinsen', type: 'money', sortable: false }]} />
      </Card>
      {notes}
    </Sides>
  )
}
