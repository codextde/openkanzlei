import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { Investment, PlanLoan, StaffLine } from '~/core/costing/plan.ts'
import { sum } from '~/core/money.ts'
import { Button, Callout, Card, Dialog, Empty, Field, Fields, Form, MoneyInput, NumberInput, Select, Switch, Table, TextInput } from '../../kit/index.ts'
import { monthOptions, type PlanView, shortMonth } from './planState.ts'
import { percent, Whole } from './shared.tsx'

const loanKinds = { annuity: 'Gleiche Rate', linear: 'Gleiche Tilgung', bullet: 'Tilgung am Ende' }

/** Edits one entry of a list; index null adds one. */
interface Editing<T> {
  index: number | null
  value: T
}

export function PlanLists({ view }: { view: PlanView }) {
  const { draft, result, years, mayWrite } = view
  const { data } = draft
  const months = result.months
  const [staff, setStaff] = useState<Editing<StaffLine> | null>(null)
  const [item, setItem] = useState<Editing<Investment> | null>(null)
  const [loan, setLoan] = useState<Editing<PlanLoan> | null>(null)
  const inYear = (values: number[], y: (typeof years)[number]) => sum(values.slice(y.from, y.to))
  const store = <T,>(list: T[], e: Editing<T>) => (e.index === null ? [...list, e.value] : list.map((x, i) => (i === e.index ? e.value : x)))
  const without = <T,>(list: T[], index: number | null) => list.filter((_, i) => i !== index)
  const running = sum(data.loans.filter((l) => l.existing).map((l) => l.amount))
  const add = (onClick: () => void, label: string) => mayWrite && <Button size="sm" icon={Plus} onClick={onClick}>{label}</Button>
  return (
    <>
      <Card flush className="overflow-hidden" title="Personalplan" actions={add(() => setStaff({ index: null, value: { name: '', count: 1, pay: 0, from: months[0]!, to: null, extra: 0, raise: 0, raiseFrom: null } }), 'Stelle')}>
        <Table
          rows={data.staff.map((s, i) => ({ ...s, i }))} rowKey={(r) => r.i} onRow={mayWrite ? ({ i, ...value }) => setStaff({ index: i, value }) : undefined}
          empty={<Empty title="Keine Stellen geplant">Neue Stellen kommen zu den Personalkosten des Vorjahres hinzu. Wer das ganze Team einzeln plant, wählt im Ergebnis „Nur Personalplan“.</Empty>}
          columns={[
            { key: 'name', label: 'Stelle' }, { key: 'count', label: 'Anzahl', type: 'number', width: 90 }, { key: 'pay', label: 'Brutto im Monat', type: 'money' },
            { key: 'time', label: 'Zeit', wide: true, value: (r) => `${r.from ? `ab ${shortMonth(r.from)}` : 'von Anfang an'}${r.to ? ` bis ${shortMonth(r.to)}` : ''}` },
            ...years.map((y) => ({ key: y.name, label: `Kosten ${y.name}`, type: 'number' as const, wide: true, value: (r: { i: number }) => inYear(result.staff[r.i]!.cost, y), render: (r: { i: number }) => <Whole cents={inYear(result.staff[r.i]!.cost, y)} /> })),
          ]}
        />
      </Card>
      <Card flush className="overflow-hidden" title="Investitionen" actions={add(() => setItem({ index: null, value: { name: '', amount: 0, month: months[0]!, years: 8 } }), 'Investition')}>
        <Table
          rows={data.investments.map((s, i) => ({ ...s, i }))} rowKey={(r) => r.i} onRow={mayWrite ? ({ i, ...value }) => setItem({ index: i, value }) : undefined}
          empty={<Empty title="Keine Investitionen geplant">Die Abschreibung beginnt im Monat der Anschaffung, die Vorsteuer kommt mit der nächsten Voranmeldung zurück.</Empty>}
          columns={[
            { key: 'name', label: 'Gegenstand' }, { key: 'month', label: 'Monat', width: 90, value: (r) => shortMonth(r.month) }, { key: 'amount', label: 'Netto', type: 'money' }, { key: 'years', label: 'Jahre', type: 'number', wide: true },
            ...years.map((y) => ({ key: y.name, label: `Abschreibung ${y.name}`, type: 'number' as const, wide: true, value: (r: { i: number }) => inYear(result.assets[r.i]!.depreciation, y), render: (r: { i: number }) => <Whole cents={inYear(result.assets[r.i]!.depreciation, y)} /> })),
          ]}
        />
      </Card>
      <Card flush className="overflow-hidden" title="Kredite" actions={add(() => setLoan({ index: null, value: { name: '', amount: 0, rate: 4.5, kind: 'annuity', months: 60, grace: 0, start: months[0]!, existing: false } }), 'Kredit')}>
        <Table
          rows={data.loans.map((s, i) => ({ ...s, i }))} rowKey={(r) => r.i} onRow={mayWrite ? ({ i, ...value }) => setLoan({ index: i, value }) : undefined}
          empty={<Empty title="Keine Kredite geplant">Laufende und neue Kredite mit Zins und Tilgung. Daraus entsteht der Zinsplan im Bericht.</Empty>}
          columns={[
            { key: 'name', label: 'Kredit', value: (r) => `${r.name}${r.existing ? ' (läuft)' : `, ab ${shortMonth(r.start)}`}` }, { key: 'amount', label: 'Betrag', type: 'money' }, { key: 'rate', label: 'Zins', type: 'number', render: (r) => percent(r.rate, 2) }, { key: 'kind', label: 'Art', wide: true, value: (r) => loanKinds[r.kind] },
            ...years.flatMap((y) => [
              { key: `z${y.name}`, label: `Zinsen ${y.name}`, type: 'number' as const, wide: true, render: (r: { i: number }) => <Whole cents={inYear(result.loans[r.i]!.interest, y)} /> },
              { key: `r${y.name}`, label: `Rest ${y.name}`, type: 'number' as const, wide: true, render: (r: { i: number }) => <Whole cents={result.loans[r.i]!.rest[y.to - 1]} muted /> },
            ]),
          ]}
        />
      </Card>
      {running > 0 && running !== data.opening.loans && <Callout tone="warn">Die laufenden Kredite passen nicht zur Anfangsbilanz: Dort stehen <Whole cents={data.opening.loans} /> Euro Bankdarlehen, eingetragen sind <Whole cents={running} /> Euro.</Callout>}
      {running > 0 && data.rows.zinsaufwand?.method !== 'lists' && <Callout tone="warn">Die Zinsen der laufenden Kredite stecken auch im Vorjahr. Damit sie nicht doppelt zählen, im Ergebnis bei „Zinsaufwand“ bitte „Nur Kredite“ wählen.</Callout>}
      {staff && <StaffForm edit={staff} months={months} onClose={() => setStaff(null)} onSave={(e) => (view.setData({ staff: store(data.staff, e) }), setStaff(null))} onRemove={() => (view.setData({ staff: without(data.staff, staff.index) }), setStaff(null))} />}
      {item && <InvestmentForm edit={item} months={months} onClose={() => setItem(null)} onSave={(e) => (view.setData({ investments: store(data.investments, e) }), setItem(null))} onRemove={() => (view.setData({ investments: without(data.investments, item.index) }), setItem(null))} />}
      {loan && <LoanForm edit={loan} months={months} onClose={() => setLoan(null)} onSave={(e) => (view.setData({ loans: store(data.loans, e) }), setLoan(null))} onRemove={() => (view.setData({ loans: without(data.loans, loan.index) }), setLoan(null))} />}
    </>
  )
}

interface FormProps<T> {
  edit: Editing<T>
  months: string[]
  onClose: () => void
  onSave: (e: Editing<T>) => void
  onRemove: () => void
}
const Frame = ({ title, index, ready, onClose, onSave, onRemove, children }: { title: string; index: number | null; ready: boolean; onClose: () => void; onSave: () => void; onRemove: () => void; children: React.ReactNode }) => (
  <Dialog open title={title} onClose={onClose} footer={<>{index !== null && <Button look="danger" className="mr-auto" onClick={onRemove}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="plan-line" disabled={!ready}>Übernehmen</Button></>}>
    <Form id="plan-line" onSubmit={() => ready && onSave()}>{children}</Form>
  </Dialog>
)

function StaffForm({ edit, months, onSave, ...rest }: FormProps<StaffLine>) {
  const [v, setV] = useState(edit.value)
  const set = (change: Partial<StaffLine>) => setV({ ...v, ...change })
  return (
    <Frame title="Stelle planen" index={edit.index} ready={Boolean(v.name && v.pay)} onSave={() => onSave({ ...edit, value: v })} {...rest}>
      <Fields>
        <Field label="Stelle"><TextInput value={v.name} onChange={(name) => set({ name })} autoFocus /></Field>
        <Field label="Anzahl, Teilzeit als 0,5"><NumberInput value={v.count} onChange={(count) => set({ count: count ?? 0 })} /></Field>
        <Field label="Brutto im Monat je Kopf"><MoneyInput value={v.pay} onChange={(pay) => set({ pay: pay ?? 0 })} /></Field>
        <Field label="Weitere Gehälter im November"><NumberInput value={v.extra} onChange={(extra) => set({ extra: extra ?? 0 })} /></Field>
        <Field label="Von"><Select value={v.from} onChange={(from) => set({ from: from || null })} options={monthOptions(months)} empty="von Anfang an" /></Field>
        <Field label="Bis"><Select value={v.to} onChange={(to) => set({ to: to || null })} options={monthOptions(months)} empty="offen" /></Field>
        <Field label="Erhöhung in Prozent"><NumberInput value={v.raise} onChange={(raise) => set({ raise: raise ?? 0 })} /></Field>
        <Field label="Erhöhung ab"><Select value={v.raiseFrom} onChange={(raiseFrom) => set({ raiseFrom: raiseFrom || null })} options={monthOptions(months)} empty="keine" /></Field>
      </Fields>
    </Frame>
  )
}

function InvestmentForm({ edit, months, onSave, ...rest }: FormProps<Investment>) {
  const [v, setV] = useState(edit.value)
  const set = (change: Partial<Investment>) => setV({ ...v, ...change })
  return (
    <Frame title="Investition planen" index={edit.index} ready={Boolean(v.name && v.amount && v.years)} onSave={() => onSave({ ...edit, value: v })} {...rest}>
      <Fields>
        <Field label="Gegenstand"><TextInput value={v.name} onChange={(name) => set({ name })} autoFocus /></Field>
        <Field label="Anschaffung netto"><MoneyInput value={v.amount} onChange={(amount) => set({ amount: amount ?? 0 })} /></Field>
        <Field label="Monat"><Select value={v.month} onChange={(month) => set({ month })} options={monthOptions(months)} /></Field>
        <Field label="Nutzungsdauer in Jahren"><NumberInput value={v.years} onChange={(years) => set({ years: years ?? 0 })} /></Field>
      </Fields>
    </Frame>
  )
}

function LoanForm({ edit, months, onSave, ...rest }: FormProps<PlanLoan>) {
  const [v, setV] = useState(edit.value)
  const set = (change: Partial<PlanLoan>) => setV({ ...v, ...change })
  return (
    <Frame title="Kredit planen" index={edit.index} ready={Boolean(v.name && v.amount && v.months > v.grace)} onSave={() => onSave({ ...edit, value: v })} {...rest}>
      <Fields>
        <Field label="Bezeichnung"><TextInput value={v.name} onChange={(name) => set({ name })} autoFocus /></Field>
        <Field label={v.existing ? 'Restschuld zu Beginn' : 'Kreditbetrag'}><MoneyInput value={v.amount} onChange={(amount) => set({ amount: amount ?? 0 })} /></Field>
        <Field label="Zins im Jahr in Prozent"><NumberInput value={v.rate} onChange={(rate) => set({ rate: rate ?? 0 })} /></Field>
        <Field label="Rückzahlung"><Select value={v.kind} onChange={(kind) => set({ kind })} options={loanKinds} /></Field>
        <Field label={v.existing ? 'Restlaufzeit in Monaten' : 'Laufzeit in Monaten'}><NumberInput digits={0} value={v.months} onChange={(n) => set({ months: n ?? 1 })} /></Field>
        <Field label="Davon ohne Tilgung"><NumberInput digits={0} value={v.grace} onChange={(n) => set({ grace: n ?? 0 })} /></Field>
        {!v.existing && <Field label="Auszahlung im"><Select value={v.start} onChange={(start) => set({ start })} options={monthOptions(months)} /></Field>}
      </Fields>
      <div className="mt-3"><Switch checked={v.existing} onChange={(existing) => set({ existing })} label="Der Kredit läuft schon" hint="Dann steht er bereits in der Anfangsbilanz und wird nicht noch einmal ausgezahlt." /></div>
    </Frame>
  )
}
