import { assetRows, type BalanceKey, cashRows, liabilityRows, type Opening, type PlanParams } from '~/core/costing/plan.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { Callout, Card, Details, Field, Fields, MoneyInput, NumberInput, Select } from '../../kit/index.ts'
import { monthOptions, type PlanView, shortMonth } from './planState.ts'
import { MonthTable, type MonthRow } from './shared.tsx'

export function PlanMoney({ view }: { view: PlanView }) {
  const { draft, result, years, mayWrite } = view
  const { params, opening } = draft.data
  const y = years[view.year]!
  const set = (change: Partial<PlanParams>) => view.setData({ params: { ...params, ...change } })
  const months = result.months.slice(y.from, y.to)
  const start = (i: number) => (i === 0 ? opening.cash : result.liquidity[i - 1]!)
  const part = (values: number[]) => values.slice(y.from, y.to)
  const rows: MonthRow[] = [
    { id: 'opening', label: 'Stand am Anfang', sum: true, values: months.map((_, i) => start(y.from + i)), total: start(y.from) },
    ...cashRows.filter(([key]) => result.cash[key].some((v) => v !== 0)).map(([key, label]) => ({ id: key, label, values: part(result.cash[key]) })),
    { id: 'closing', label: 'Stand am Ende', sum: true, values: part(result.liquidity), total: result.liquidity[y.to - 1]! },
  ]
  const low = Math.min(...part(result.liquidity))
  const off = { disabled: !mayWrite }
  const number = (key: { [K in keyof PlanParams]: PlanParams[K] extends number ? K : never }[keyof PlanParams], label: string, hint?: string) => <Field key={key} label={label} hint={hint}><NumberInput {...off} value={params[key]} onChange={(v) => set({ [key]: v ?? 0 })} /></Field>
  const money = (key: 'taxPrepayment' | 'withdrawals' | 'contribution' | 'creditLine', label: string) => <Field key={key} label={label}><MoneyInput {...off} value={params[key]} onChange={(v) => set({ [key]: v ?? 0 })} /></Field>
  return (
    <>
      {low < -params.creditLine && <Callout tone="bad" title="Die Kreditlinie reicht nicht">Es fehlen bis zu {formatEuro(-low - params.creditLine)}. Der Plan braucht einen Kredit, eine Einlage oder spätere Ausgaben.</Callout>}
      <MonthTable months={months.map(shortMonth)} rows={rows} />
      <Card title="Zahlungen und Steuern">
        <Fields columns={4}>
          {number('customerDays', 'Kunden zahlen nach Tagen')}
          {number('supplierDays', 'Lieferanten zahlen nach Tagen')}
          {money('creditLine', 'Kreditlinie')}
          {number('overdraftRate', 'Zins im Kontokorrent in Prozent')}
          {number('taxRate', 'Ertragsteuern in Prozent')}
          {money('taxPrepayment', 'Steuervorauszahlung je Quartal')}
          {money('withdrawals', 'Entnahmen im Monat')}
          {money('contribution', 'Einmalige Einlage')}
          {params.contribution !== 0 && <Field label="Einlage im"><Select {...off} value={params.contributionMonth} onChange={(contributionMonth) => set({ contributionMonth })} options={monthOptions(result.months)} /></Field>}
          {number('socialRate', 'Sozialabgaben des Arbeitgebers in Prozent')}
          <Field label="Umsatzsteuer wird gemeldet"><Select {...off} value={params.vatPeriod} onChange={(vatPeriod) => set({ vatPeriod })} options={{ month: 'Monatlich', quarter: 'Vierteljährlich', year: 'Jährlich', none: 'Gar nicht' }} /></Field>
          <Field label="Dauerfristverlängerung"><Select {...off} value={params.vatExtension ? 'yes' : 'no'} onChange={(v) => set({ vatExtension: v === 'yes' })} options={{ yes: 'Ja, ein Monat später', no: 'Nein' }} /></Field>
        </Fields>
        <div className="mt-4">
          <Details label="Umsatzsteuer je Zeile">
            <p className="text-muted mb-3">Durchschnittliche Sätze aus den Buchungen des Vorjahres, zum Beispiel weniger als 19 %, wenn ein Teil steuerfrei ist.</p>
            <Fields columns={4}>
              {[['umsatz', 'Umsatz'], ['material', 'Material'], ['raum', 'Raumkosten'], ['kfz', 'Fahrzeuge'], ['werbung_reise', 'Werbung und Reise'], ['warenabgabe', 'Warenabgabe'], ['reparatur', 'Reparaturen'], ['besondere', 'Besondere Kosten'], ['sonstige', 'Sonstige Kosten'], ['sonst_erloese', 'Sonstige Erlöse']].map(([key, label]) => <Field key={key} label={label}><NumberInput {...off} value={params.vat[key!] ?? 0} onChange={(v) => set({ vat: { ...params.vat, [key!]: v ?? 0 } })} /></Field>)}
              {number('investmentVat', 'Investitionen')}
            </Fields>
          </Details>
        </div>
      </Card>
    </>
  )
}

const openingRows: [keyof Opening, string, 'aktiva' | 'passiva'][] = [
  ['fixed', 'Anlagevermögen', 'aktiva'], ['stock', 'Vorräte', 'aktiva'], ['receivables', 'Forderungen an Kunden', 'aktiva'], ['otherAssets', 'Übrige Forderungen', 'aktiva'], ['cash', 'Bank und Kasse', 'aktiva'],
  ['equity', 'Eigenkapital', 'passiva'], ['provisions', 'Rückstellungen', 'passiva'], ['loans', 'Bankdarlehen', 'passiva'], ['payables', 'Schulden bei Lieferanten', 'passiva'], ['vat', 'Umsatzsteuer', 'passiva'], ['otherLiabilities', 'Übrige Verbindlichkeiten', 'passiva'],
]

export function PlanBalance({ view }: { view: PlanView }) {
  const { draft, result, years, mayWrite } = view
  const { opening } = draft.data
  const y = years[view.year]!
  const months = result.months.slice(y.from, y.to)
  // Index 0 of the balance is the start, so the end of month i stands at i + 1.
  const line = (key: BalanceKey, label: string): MonthRow => ({ id: key, label, values: result.balance[key].slice(y.from, y.to + 1), total: null })
  const total = (id: string, label: string, list: readonly (readonly [BalanceKey, string])[]): MonthRow => ({ id, label, sum: true, total: null, values: Array.from({ length: months.length + 1 }, (_, i) => sum(list.map(([key]) => result.balance[key][y.from + i]!))) })
  const used = (list: readonly (readonly [BalanceKey, string])[]) => list.filter(([key]) => result.balance[key].some((v) => v !== 0))
  const set = (key: keyof Opening, value: number) => {
    const next = { ...opening, [key]: value }
    // Equity takes the difference, so that the opening balance always adds up.
    const assets = next.fixed + next.stock + next.receivables + next.otherAssets + next.cash
    next.equity = assets - next.provisions - next.loans - next.payables - next.vat - next.otherLiabilities
    view.setData({ opening: next })
  }
  return (
    <>
      <MonthTable
        months={['Beginn', ...months.map(shortMonth)]}
        rows={[...used(assetRows).map(([key, label]) => line(key, label)), total('assets', 'Summe Aktiva', assetRows), ...used(liabilityRows).map(([key, label]) => line(key, label)), total('liabilities', 'Summe Passiva', liabilityRows)]}
      />
      <Card title="Anfangsbilanz">
        <p className="text-muted mb-3">Kommt aus der Buchführung und lässt sich hier für den Plan ändern. Das Eigenkapital gleicht aus.</p>
        <div className="grid gap-x-8 gap-y-5 md:grid-cols-2">
          {(['aktiva', 'passiva'] as const).map((side) => (
            <Fields key={side} columns={2}>
              {openingRows.filter((r) => r[2] === side).map(([key, label]) => <Field key={key} label={label}><MoneyInput disabled={!mayWrite || key === 'equity'} value={opening[key]} onChange={(v) => set(key, v ?? 0)} /></Field>)}
            </Fields>
          ))}
        </div>
      </Card>
    </>
  )
}
