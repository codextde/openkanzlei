import type { BusinessInput } from '~/core/advisory/businessRelief.ts'
import { Field, Fields, NumberInput, Select } from '../../kit/index.ts'
import { Cash, Num } from '../advisory/shared.tsx'
import { Group } from './shared.tsx'

/** §§ 13a, 13b ErbStG for one unit. All amounts belong to the part that is passed on. */
export function BusinessFields({ b, company, onChange }: { b: BusinessInput; company: boolean; onChange: (b: BusinessInput) => void }) {
  const set = (change: Partial<BusinessInput>) => onChange({ ...b, ...change })
  return (
    <Group title="Verschonung, §§ 13a, 13b ErbStG">
      <Fields columns={3}>
        <Field label="Verschonung"><Select value={b.option} onChange={(option) => set({ option })} options={{ regular: '85 % (Regel)', full: '100 % (auf Antrag)', none: 'keine' }} /></Field>
        {company && <Field label="Beteiligung am Nennkapital, %" hint="mehr als 25 % nötig, sonst Poolvereinbarung"><NumberInput value={b.sharePercent} onChange={(sharePercent) => set({ sharePercent })} /></Field>}
        <Num label="Vorwegabschlag, %" hint="Familienunternehmen, höchstens 30 % (§ 13a Abs. 9)" value={b.familyPercent} onChange={(n) => set({ familyPercent: Math.min(30, Math.max(0, n)) })} />
      </Fields>
      {b.option !== 'none' && (
        <>
          <Fields columns={3}>
            <Cash label="Verwaltungsvermögen" hint="ohne Geld und Forderungen" value={b.adminAssets} onChange={(adminAssets) => set({ adminAssets })} />
            <Cash label="davon jünger als zwei Jahre" value={b.youngAdmin} onChange={(youngAdmin) => set({ youngAdmin })} />
            <Cash label="Geld und Forderungen" value={b.cash} onChange={(cash) => set({ cash })} />
            <Cash label="davon junge Finanzmittel" hint="Einlagen über Entnahmen, zwei Jahre" value={b.youngCash} onChange={(youngCash) => set({ youngCash })} />
            <Cash label="Schulden des Betriebs" value={b.debts} onChange={(debts) => set({ debts })} />
            <Num label="Beschäftigte" digits={0} value={b.employees} onChange={(employees) => set({ employees })} />
            <Cash label="Ausgangslohnsumme im Jahr" hint="Durchschnitt der letzten fünf Jahre" value={b.payroll} onChange={(payroll) => set({ payroll })} />
          </Fields>
          <p className="text-sm text-muted">Alle Beträge für den Teil, der übergeht. Die 100 % sind je Betrieb zu beantragen; liegt das Verwaltungsvermögen dann über 20 %, entfällt jede Verschonung.</p>
        </>
      )}
    </Group>
  )
}
