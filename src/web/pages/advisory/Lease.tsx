import { useMemo } from 'react'
import { compareLease } from '~/core/advisory/financing.ts'
import { Badge, Card, Checkbox, Fields, Shares, Stat, Stats } from '../../kit/index.ts'
import { Cash, type Editor, Figures, Num, Sides, whole } from './shared.tsx'

export function Lease({ input: i, set, notes }: Editor<'lease'>) {
  const ways = useMemo(() => compareLease({ ...i, months: Math.max(1, Math.round(i.months)), life: Math.max(1, i.life) }), [i])
  const best = ways.reduce((a, b) => (b.present < a.present ? b : a))
  const lease = (change: Partial<typeof i.lease>) => set({ lease: { ...i.lease, ...change } })
  const loan = (change: Partial<typeof i.loan>) => set({ loan: { ...i.loan, ...change } })
  const short = i.lease.months < i.life * 12 * 0.4 || i.lease.months > i.life * 12 * 0.9
  return (
    <Sides inputs={
      <>
        <Card title="Anschaffung">
          <Fields>
            <Cash label="Preis netto" value={i.price} onChange={(price) => set({ price })} />
            <Num label="Vergleich, Monate" digits={0} value={i.months} onChange={(months) => set({ months })} />
            <Num label="Nutzungsdauer, Jahre" hint="AfA-Tabelle" value={i.life} onChange={(life) => set({ life })} />
            <Num label="Degressiv, %" hint="0 = linear" value={i.declining} onChange={(declining) => set({ declining })} />
            <Cash label="Verkaufswert am Ende" value={i.residual} onChange={(residual) => set({ residual })} />
            <Num label="Steuersatz, %" value={i.tax} onChange={(tax) => set({ tax })} />
            <Num label="Zins auf eigenes Geld, %" value={i.rate} onChange={(rate) => set({ rate })} />
          </Fields>
        </Card>
        <Card title="Leasing">
          <Fields>
            <Cash label="Sonderzahlung" value={i.lease.special} onChange={(special) => lease({ special })} />
            <Cash label="Rate im Monat" value={i.lease.monthly} onChange={(monthly) => lease({ monthly })} />
            <Num label="Monate" digits={0} value={i.lease.months} onChange={(months) => lease({ months })} />
            {i.lease.buyout !== null && <Cash label="Kaufpreis am Ende" value={i.lease.buyout} onChange={(buyout) => lease({ buyout })} />}
          </Fields>
          <div className="mt-2"><Checkbox checked={i.lease.buyout !== null} onChange={(on) => lease({ buyout: on ? i.residual : null })} label="Nach dem Leasing kaufen" /></div>
        </Card>
        <Card title="Kredit">
          <Fields>
            <Cash label="Anzahlung" value={i.loan.down} onChange={(down) => loan({ down })} />
            <Num label="Sollzins, %" value={i.loan.rate} onChange={(rate) => loan({ rate })} />
            <Num label="Monate" digits={0} value={i.loan.months} onChange={(months) => loan({ months })} />
            <Cash label="Schlussrate" value={i.loan.final} onChange={(final) => loan({ final })} />
          </Fields>
        </Card>
      </>
    }>
      <Stats>{ways.map((w) => <Stat key={w.key} label={<span className="inline-flex items-center gap-2">{w.label}{w === best && <Badge tone="good">am günstigsten</Badge>}</span>} value={whole(w.present)} delta="Kosten nach Steuern, auf heute gerechnet" />)}</Stats>
      <Card title="Kosten nach Steuern"><Shares items={ways.map((w) => ({ label: w.label, value: w.present }))} format={whole} /></Card>
      <Card title="Jahr für Jahr" flush>
        <Figures head={ways[0]!.years.map((y) => `Jahr ${y.year}`)} rows={ways.flatMap((w) => [
          { id: `${w.key}p`, label: `${w.label}: bezahlt`, sum: true, values: w.years.map((y) => y.paid) }, { id: `${w.key}e`, label: 'Aufwand in der Steuer', values: w.years.map((y) => y.expense) }, { id: `${w.key}t`, label: 'Steuerersparnis', values: w.years.map((y) => y.taxSaved) },
        ])} />
      </Card>
      <p className="text-sm text-muted">Gerechnet mit Leasing, das dem Leasinggeber zugerechnet wird. {short && <span className="text-warn">Die Leasingdauer liegt nicht zwischen 40 und 90 % der Nutzungsdauer; dann kann der Gegenstand Ihnen zuzurechnen sein (Leasingerlasse). </span>}Die Hinzurechnung von einem Fünftel der Raten bei der Gewerbesteuer (§ 8 Nr. 1 GewStG) ist nicht gerechnet.</p>
      {notes}
    </Sides>
  )
}
