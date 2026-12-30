import { useMemo } from 'react'
import { assessLoan, type LoanOffer, type LoanResult } from '~/core/advisory/financing.ts'
import { Badge, Card, Chart, Field, Fields, MoneyInput, NumberInput, Select, Table, TextInput } from '../../kit/index.ts'
import { type EditColumn, type Editor, EditRows, percent } from './shared.tsx'

const kinds = { annuity: 'Annuität', linear: 'gleiche Tilgung', bullet: 'endfällig' }
const number = (key: 'rate' | 'months' | 'grace' | 'payout' | 'grant' | 'fixed', label: string, digits = 2): EditColumn<LoanOffer> => ({ label, width: '84px', right: true, cell: (r, put) => <NumberInput aria-label={label} digits={digits} value={r[key]} onChange={(v) => put({ [key]: v ?? 0 })} /> })

export function Loans({ input: i, set, notes }: Editor<'loans'>) {
  const results = useMemo(() => i.offers.map((o) => assessLoan({ ...o, amount: i.amount, months: Math.max(1, Math.min(600, Math.round(o.months))), grace: Math.min(Math.round(o.grace), Math.max(0, o.months - 1)) })), [i])
  const best = results.reduce<LoanResult | null>((a, b) => (a === null || (b.effective ?? 999) < (a.effective ?? 999) ? b : a), null)
  const years = Math.max(1, ...results.map((r) => Math.ceil(r.offer.months / 12)))
  return (
    <>
      <Card>
        <Fields columns={4}><Field label="Darlehensbetrag"><MoneyInput value={i.amount} onChange={(v) => set({ amount: v ?? 0, offers: i.offers.map((o) => ({ ...o, amount: v ?? 0 })) })} /></Field></Fields>
      </Card>
      <Card title="Angebote">
        <EditRows<LoanOffer> rows={i.offers} onChange={(offers) => offers.length && offers.length <= 8 && set({ offers })} add="Angebot" create={() => ({ id: crypto.randomUUID().slice(0, 8), name: `Angebot ${i.offers.length + 1}`, amount: i.amount, rate: 4, kind: 'annuity', months: 120, grace: 0, payout: 100, fees: 0, grant: 0, fixed: 0 })}
          columns={[
            { label: 'Name', width: 'minmax(150px,1fr)', cell: (r, put) => <TextInput aria-label="Name" value={r.name} onChange={(name) => put({ name })} /> },
            { label: 'Art', width: '136px', cell: (r, put) => <Select aria-label="Art" value={r.kind} onChange={(kind) => put({ kind })} options={kinds} /> },
            number('rate', 'Sollzins, %', 3), number('months', 'Monate', 0), number('grace', 'tilgungsfrei', 0), number('payout', 'Auszahlung, %'),
            { label: 'Gebühren', width: '104px', right: true, cell: (r, put) => <MoneyInput aria-label="Gebühren" value={r.fees} onChange={(v) => put({ fees: v ?? 0 })} /> },
            number('grant', 'Zuschuss, %'), number('fixed', 'Zins fest', 0),
          ]} />
        <p className="text-sm text-muted mt-3">Tilgungsfrei und Zins fest in Monaten; Zins fest 0 heißt bis zum Ende. Zuschuss: Tilgungszuschuss, wie ihn Förderbanken geben, mindert die letzte Zahlung.</p>
      </Card>
      <Card title="Vergleich" flush>
        <Table<LoanResult> rows={results} rowKey={(r) => r.offer.id}
          columns={[
            { key: 'name', label: 'Angebot', value: (r) => r.offer.name, render: (r) => <span className="inline-flex items-center gap-2">{r.offer.name}{r === best && results.length > 1 && <Badge tone="good">günstigster Zins</Badge>}</span> },
            { key: 'effective', label: 'Effektivzins', type: 'number', value: (r) => r.effective, render: (r) => <b>{percent(r.effective, 2)}</b> },
            { key: 'grace', label: 'Rate tilgungsfrei', type: 'money', wide: true, value: (r) => r.gracePayment || null }, { key: 'payment', label: 'Rate mit Tilgung', type: 'money', value: (r) => r.payment },
            { key: 'interest', label: 'Zinsen', type: 'money', wide: true, value: (r) => r.interest }, { key: 'cost', label: 'Kosten gesamt', type: 'money', value: (r) => r.cost }, { key: 'rest', label: 'Rest nach Zinsbindung', type: 'money', wide: true, value: (r) => r.restAfterFixed || null },
          ]} />
        <p className="px-4 py-3 text-sm text-muted">Effektivzins nach der Formel der Preisangabenverordnung. Bei gleicher Tilgung ist die erste Rate die höchste.</p>
      </Card>
      <Card title="Restschuld"><Chart kind="line" height={210} labels={Array.from({ length: years + 1 }, (_, y) => String(y))} series={results.slice(0, 4).map((r) => ({ label: r.offer.name, values: Array.from({ length: years + 1 }, (_, y) => (y === 0 ? i.amount : (r.schedule[y * 12 - 1]?.rest ?? 0))) }))} /></Card>
      {notes}
    </>
  )
}
