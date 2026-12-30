import { useMemo } from 'react'
import { planFigures, type ScenarioName } from '~/core/costing/plan.ts'
import { formatMonth } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { Card, Chart, Field, Fields, NumberInput, Segmented, Stat, Stats, Table, TextArea, TextInput } from '../../kit/index.ts'
import { compute, type PlanView, scenarioNames, shortMonth } from './planState.ts'
import { percent, Whole } from './shared.tsx'

export function PlanOverview({ view }: { view: PlanView }) {
  const { result, draft, plan, years, mayWrite } = view
  const y = years[view.year]!
  const total = (id: string) => sum(result.rows[id]!.slice(y.from, y.to))
  const figures = planFigures(result, y.from, y.to)
  const before = view.year === 0 ? sum(draft.data.base.umsatz ?? []) : sum(result.rows.umsatz!.slice(years[view.year - 1]!.from, years[view.year - 1]!.to))
  const growth = before > 0 ? ((total('umsatz') - before) * 100) / before : null
  const months = result.months.slice(y.from, y.to).map(shortMonth)
  const short = figures.low.amount < -draft.data.params.creditLine
  return (
    <>
      <Stats>
        <Stat label="Umsatz" value={formatEuro(total('umsatz'))} delta={growth === null ? undefined : `${growth >= 0 ? '+' : ''}${percent(growth)} zum Vorjahr`} />
        <Stat label="Ergebnis" value={formatEuro(total('vorl_ergebnis'))} delta={total('umsatz') ? `${percent((total('vorl_ergebnis') * 100) / total('umsatz'))} vom Umsatz` : undefined} tone={total('vorl_ergebnis') < 0 ? 'bad' : 'plain'} />
        <Stat label="Niedrigster Stand der Bank" value={formatEuro(figures.low.amount)} delta={`${formatMonth(figures.low.month)}${short ? ', über der Kreditlinie' : ''}`} tone={short ? 'bad' : 'plain'} />
        <Stat label="Eigenkapitalquote" value={percent(figures.equityRatio)} delta="am Ende des Jahres" />
        <Stat label="Kapitaldienstdeckung" value={figures.debtService === null ? '–' : figures.debtService.toLocaleString('de-DE', { minimumFractionDigits: 2 })} delta={figures.debtService === null ? 'Keine Kredite' : figures.debtService >= 1 ? 'Raten sind verdient' : 'Raten sind nicht verdient'} tone={figures.debtService !== null && figures.debtService < 1 ? 'bad' : 'plain'} />
      </Stats>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Ergebnis je Monat"><Chart height={190} labels={months} series={[{ label: 'Ergebnis', values: result.rows.vorl_ergebnis!.slice(y.from, y.to) }]} /></Card>
        <Card title="Bank und Kasse am Monatsende"><Chart kind="line" height={190} labels={months} series={[{ label: 'Stand', values: result.liquidity.slice(y.from, y.to) }]} /></Card>
      </div>
      <Scenarios view={view} />
      <Card title="Für den Bericht an die Bank">
        <Fields columns={1}>
          <Field label="Name der Planung"><TextInput className="max-w-md" value={draft.name} disabled={!mayWrite} onChange={(name) => view.set({ name })} /></Field>
          <Field label="Erläuterungen" hint="Steht im PDF auf der ersten Seite."><TextArea rows={4} value={draft.note} disabled={!mayWrite} onChange={(note) => view.set({ note: note || null })} /></Field>
        </Fields>
      </Card>
      <p className="text-sm text-muted">Stand der Zahlen aus der Buchführung: {plan.year.name === years[0]!.name ? 'Vorjahr und Anfangsbilanz' : 'Anfangsbilanz'} beim Anlegen oder beim letzten Neuladen.</p>
    </>
  )
}

function Scenarios({ view }: { view: PlanView }) {
  const { draft, plan, years, mayWrite } = view
  const y = years[view.year]!
  const names = ['worse', 'base', 'better'] as const
  const results = useMemo(() => Object.fromEntries(names.map((n) => [n, compute(plan, draft.data, n)])) as Record<ScenarioName, PlanView['result']>, [plan, draft.data])
  const total = (n: ScenarioName, id: string) => sum(results[n].rows[id]!.slice(y.from, y.to))
  const rows = [
    { label: 'Umsatz', value: (n: ScenarioName) => total(n, 'umsatz') },
    { label: 'Betriebsergebnis', value: (n: ScenarioName) => total(n, 'betriebsergebnis') },
    { label: 'Ergebnis nach Steuern', value: (n: ScenarioName) => total(n, 'vorl_ergebnis') },
    { label: 'Bank und Kasse am Ende', value: (n: ScenarioName) => results[n].liquidity[y.to - 1]! },
    { label: 'Niedrigster Stand', value: (n: ScenarioName) => planFigures(results[n], y.from, y.to).low.amount },
  ]
  const change = (n: 'better' | 'worse', key: 'revenue' | 'material' | 'costs' | 'customerDays', value: number | null) => view.setData({ scenarios: { ...draft.data.scenarios, [n]: { ...draft.data.scenarios[n], [key]: value ?? 0 } } })
  return (
    <Card title={`Szenarien ${y.name}`} flush className="overflow-hidden" actions={<div className="flex items-center gap-2 text-sm text-muted">Gilt als Plan<Segmented label="Gilt als Plan" value={draft.scenario} onChange={(scenario) => mayWrite && view.set({ scenario })} items={names.map((n) => ({ value: n, label: scenarioNames[n] }))} /></div>}>
      <Table
        rows={rows} rowKey={(r) => r.label}
        columns={[{ key: 'label', label: 'In Euro', sortable: false }, ...names.map((n) => ({ key: n, label: scenarioNames[n], type: 'number' as const, sortable: false, render: (r: (typeof rows)[number]) => <Whole cents={r.value(n)} signed /> }))]}
      />
      <div className="grid gap-6 md:grid-cols-2 px-4 py-4 border-t border-line">
        {(['worse', 'better'] as const).map((n) => (
          <div key={n}>
            <div className="font-medium mb-2">{scenarioNames[n]} als erwartet</div>
            <Fields columns={4}>
              {([['revenue', 'Umsatz %'], ['material', 'Materialpreis %'], ['costs', 'Übrige Kosten %'], ['customerDays', 'Zahlungsziel, Tage']] as const).map(([key, label]) => <Field key={key} label={label}><NumberInput disabled={!mayWrite} value={draft.data.scenarios[n][key]} onChange={(v) => change(n, key, v)} /></Field>)}
            </Fields>
          </div>
        ))}
      </div>
    </Card>
  )
}
