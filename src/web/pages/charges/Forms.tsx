import type { ReactNode } from 'react'
import { Plus, X } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { lateFeeKinds } from '~/server/modules/charges/kinds.ts'
import type { Out } from '../../api.ts'
import { Button, Checkbox, DateInput, Field, Fields, MoneyInput, NumberInput, Select } from '../../kit/index.ts'
import type { Draft } from './input.ts'
import { PaidRows } from './Rows.tsx'

export type Source = Out<'charges', 'sources'>['assessments'][number]
interface FormProps {
  d: Draft
  set: (change: Partial<Draft>) => void
  sources: Source[]
}

export function KindForm(p: FormProps): ReactNode {
  switch (p.d.kind) {
    case 'latePayment': return <LatePayment {...p} />
    case 'full': return <Full {...p} />
    case 'lateFee': return <LateFee {...p} />
    default: return <Claim {...p} />
  }
}

const TaxYear = ({ d, set }: Pick<FormProps, 'd' | 'set'>) => <Field label="Steuerjahr"><NumberInput digits={0} value={d.taxYear} onChange={(taxYear) => taxYear && set({ taxYear })} /></Field>
const Farming = ({ d, set }: Pick<FormProps, 'd' | 'set'>) => <Checkbox checked={d.farming} onChange={(farming) => set({ farming })} label="Einkünfte aus Land- und Forstwirtschaft überwiegen" />
/** Takes over what an assessment in the program already tells. */
const Takeover = ({ sources, onTake }: { sources: Source[]; onTake: (s: Source) => void }) =>
  sources.length > 0 && <Field label="Aus einem Bescheid übernehmen"><Select value={null} onChange={(id) => { const s = sources.find((x) => x.id === Number(id)); if (s) onTake(s) }} empty="Nicht übernehmen" options={sources.map((s) => ({ value: String(s.id), label: `${s.name}, ${formatEuro(s.main)}` }))} /></Field>

function LatePayment({ d, set }: FormProps) {
  return (
    <>
      <Fields>
        <Field label="Steuerbetrag"><MoneyInput value={d.amount} onChange={(amount) => set({ amount })} /></Field>
        <Field label="Fällig am"><DateInput value={d.due} onChange={(due) => set({ due })} /></Field>
        <Field label="Verspätet angemeldet am" hint="Nur bei Anmeldungen nach der Fälligkeit."><DateInput value={d.filed} onChange={(filed) => set({ filed })} /></Field>
      </Fields>
      <PaidRows title="Eingang beim Finanzamt" hint="Es zählt der Tag der Gutschrift. Was offen bleibt, rechnet das Programm bis heute." rows={d.payments} onChange={(payments) => set({ payments })} add="Zahlung" />
      <Checkbox checked={d.cash} onChange={(cash) => set({ cash })} label="Bar oder mit Scheck gezahlt, ohne Schonfrist" />
    </>
  )
}

function Full({ d, set, sources }: FormProps) {
  const setStep = (index: number, change: Partial<Draft['steps'][number]>) => set({ steps: d.steps.map((s, i) => (i === index ? { ...s, ...change } : s)) })
  return (
    <>
      <Fields>
        <Takeover sources={sources} onTake={(s) => set({ taxYear: s.year, prepayments: s.credited, payments: s.payments, steps: [{ effective: s.delivered, target: s.main, special: [] }] })} />
        <TaxYear d={d} set={set} />
        <Field label="Festgesetzte Vorauszahlungen" hint="Stand vor dem Beginn des Zinslaufs."><MoneyInput value={d.prepayments} onChange={(prepayments) => set({ prepayments })} /></Field>
      </Fields>
      <Farming d={d} set={set} />
      {d.steps.map((s, i) => (
        <fieldset key={i} className="grid gap-3 border-t border-line pt-3 min-w-0">
          <div className="flex items-center justify-between"><span className="font-medium">{i ? `${i}. Änderung` : 'Erster Bescheid'}</span>{i > 0 && <Button size="sm" look="quiet" icon={X} aria-label="Änderung entfernen" onClick={() => set({ steps: d.steps.filter((_, n) => n !== i) })} />}</div>
          <Fields>
            <Field label="Bekannt gegeben am" hint="Tag, an dem der Bescheid wirksam wurde."><DateInput value={s.effective} onChange={(effective) => setStep(i, { effective })} /></Field>
            <Field label="Festgesetzte Steuer" hint="Nach Abzug von Lohnsteuer und Kapitalertragsteuer."><MoneyInput value={s.target} onChange={(target) => setStep(i, { target })} /></Field>
          </Fields>
          {s.special.map((x, n) => (
            <div key={n} className="grid grid-cols-[minmax(0,1fr)_110px_34px] gap-2 items-end max-w-96">
              <Field label="Wirkung auf die Steuer"><MoneyInput value={x.amount} onChange={(amount) => setStep(i, { special: s.special.map((y, k) => (k === n ? { ...y, amount } : y)) })} /></Field>
              <Field label="Jahr"><NumberInput digits={0} value={x.arose} onChange={(arose) => setStep(i, { special: s.special.map((y, k) => (k === n ? { ...y, arose } : y)) })} /></Field>
              <Button look="quiet" icon={X} aria-label="Ereignis entfernen" onClick={() => setStep(i, { special: s.special.filter((_, k) => k !== n) })} />
            </div>
          ))}
          <div><Button size="sm" icon={Plus} onClick={() => setStep(i, { special: [...s.special, { amount: null, arose: d.taxYear + 1 }] })}>Verlustrücktrag oder rückwirkendes Ereignis</Button></div>
        </fieldset>
      ))}
      <div><Button size="sm" icon={Plus} onClick={() => set({ steps: [...d.steps, { effective: null, target: null, special: [] }] })}>Änderungsbescheid</Button></div>
      <PaidRows title="Zahlungen auf diese Steuer" hint="Alle Zahlungen bis zum letzten Bescheid. Sie entscheiden über Erstattungszinsen und über freiwillige Zahlungen." rows={d.payments} onChange={(payments) => set({ payments })} add="Zahlung" />
    </>
  )
}

function LateFee({ d, set, sources }: FormProps) {
  const yearly = d.of === 'annual' || d.of === 'base' || d.of === 'income'
  return (
    <>
      <Fields>
        <Field label="Erklärung"><Select value={d.of} onChange={(of) => set({ of })} options={lateFeeKinds} /></Field>
        {d.of === 'annual' && <Takeover sources={sources} onTake={(s) => set({ taxYear: s.year, tax: s.main, credited: s.credited, effective: s.delivered })} />}
        {yearly ? <TaxYear d={d} set={set} /> : <Field label="Fällig am"><DateInput value={d.due} onChange={(due) => set({ due })} /></Field>}
        <Field label="Abgegeben am"><DateInput value={d.filed} onChange={(filed) => set({ filed })} /></Field>
        {!d.filed && <Field label="Bescheid bekannt gegeben am" hint="Ohne Erklärung zählen die Monate bis zu diesem Tag."><DateInput value={d.effective} onChange={(effective) => set({ effective })} /></Field>}
        {d.of !== 'base' && d.of !== 'income' && <Field label="Festgesetzte Steuer"><MoneyInput value={d.tax} onChange={(tax) => set({ tax })} /></Field>}
        {d.of === 'annual' && <Field label="Vorauszahlungen und Abzugsbeträge"><MoneyInput value={d.credited} onChange={(credited) => set({ credited })} /></Field>}
        {d.of === 'income' && <Field label="Summe der positiven Einkünfte"><MoneyInput value={d.income} onChange={(income) => set({ income })} /></Field>}
      </Fields>
      {yearly && <div><Checkbox checked={d.advised} onChange={(advised) => set({ advised })} label="Steuerlich beraten" /><Farming d={d} set={set} /></div>}
      <Fields>
        <Field label="Frist verlängert bis"><DateInput value={d.extended} onChange={(extended) => set({ extended })} /></Field>
        {yearly && d.advised && <Field label="Vorab angefordert zum"><DateInput value={d.ordered} onChange={(ordered) => set({ ordered })} /></Field>}
        {yearly && !d.advised && <Field label="Erstmals aufgefordert zum" hint="Wer bis dahin nicht mit einer Erklärungspflicht rechnen musste (§ 152 Abs. 5 Satz 3 AO)."><DateInput value={d.requested} onChange={(requested) => set({ requested })} /></Field>}
      </Fields>
    </>
  )
}

function Claim({ d, set }: FormProps) {
  const { kind } = d
  const list = <PaidRows title={kind === 'deferral' ? 'Gestundete Raten' : kind === 'evasion' ? 'Hinterzogene Beträge' : 'Erstattete Zahlungen'} hint={kind === 'deferral' ? 'Mit dem Tag, zu dem sie gestundet sind.' : kind === 'evasion' ? 'Mit dem Tag der Zahlung, spätestens der Fälligkeit.' : 'Mit dem Tag, an dem sie beim Finanzamt eingegangen sind.'} rows={d.payments} onChange={(payments) => set({ payments })} least={1} add={kind === 'deferral' ? 'Rate' : 'Betrag'} />
  return (
    <>
      <Fields>
        {kind === 'suspension' && <Field label="Ausgesetzter Betrag" hint="Soweit der Einspruch oder die Klage erfolglos war."><MoneyInput value={d.amount} onChange={(amount) => set({ amount })} /></Field>}
        {(kind === 'deferral' || kind === 'suspension') && <Field label="Ursprünglich fällig am"><DateInput value={d.due} onChange={(due) => set({ due })} /></Field>}
        {kind === 'evasion' && <Field label="Verkürzung eingetreten am" hint="Oder späterer Tag, an dem die Steuer fällig geworden wäre."><DateInput value={d.start} onChange={(start) => set({ start })} /></Field>}
        {kind === 'litigation' && <Field label="Klage anhängig seit"><DateInput value={d.start} onChange={(start) => set({ start })} /></Field>}
        {kind === 'litigation' && <Field label="Ausgezahlt am"><DateInput value={d.end} onChange={(end) => set({ end })} /></Field>}
        {kind === 'suspension' && <Field label="Einspruch eingegangen am"><DateInput value={d.start} onChange={(start) => set({ start })} /></Field>}
        {kind === 'suspension' && <Field label="Aussetzung erst ab" hint="Nur wenn sie später begann."><DateInput value={d.effective} onChange={(effective) => set({ effective })} /></Field>}
        {kind === 'suspension' && <Field label="Aussetzung endete am"><DateInput value={d.end} onChange={(end) => set({ end })} /></Field>}
        <Field label="Zinsen nach § 233a AO für dieselbe Zeit" hint="Werden angerechnet."><MoneyInput value={d.credited} onChange={(credited) => set({ credited })} /></Field>
      </Fields>
      {kind !== 'suspension' && list}
    </>
  )
}
