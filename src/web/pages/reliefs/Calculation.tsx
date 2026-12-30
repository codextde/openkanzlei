import { formatDate } from '~/core/dates.ts'
import { formatCents, formatEuro } from '~/core/money.ts'
import { Card } from '../../kit/index.ts'
import { SumRow } from '../taxes/shared.tsx'
import type { Data } from './shared.tsx'

/** From the costs to the allowance, and what it does to the next assessment. */
export function Calculation({ data }: { data: Data }) {
  const { result, effect, settings } = data
  if (result.costs === 0) return null
  const costs = (kind: keyof (typeof result.projects)[number]['costs']) => result.projects.reduce((n, p) => n + p.costs[kind], 0)
  const cut = result.projects.reduce((n, p) => n + p.cut, 0)
  const split = result.segments.length > 1
  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      <Card title="Berechnung">
        {(Object.keys(data.costKinds) as (keyof typeof data.costKinds)[]).filter((k) => costs(k) > 0).map((k) => <SumRow key={k} label={data.costKinds[k]}>{formatCents(costs(k))}</SumRow>)}
        {costs('overhead') > 0 && <SumRow label="Gemein- und Betriebskosten, 20 %">{formatCents(costs('overhead'))}</SumRow>}
        <SumRow strong label="Förderfähige Aufwendungen">{formatCents(result.costs)}</SumRow>
        {result.costs > result.base && <SumRow label="Über dem Höchstbetrag">{formatCents(result.base - result.costs)}</SumRow>}
        {result.segments.filter((s) => s.base > 0).map((s) => <SumRow key={s.from} label={`${s.percent} % von ${formatEuro(s.base)}${split ? `, ${formatDate(s.from)} bis ${formatDate(s.to)}` : ''}`}>{formatCents(s.allowance)}</SumRow>)}
        {result.deMinimis.cut > 0 && <SumRow label="Über 300.000 € De-minimis-Beihilfen">{formatCents(-result.deMinimis.cut)}</SumRow>}
        {cut > 0 && <SumRow label="Über der Beihilfegrenze je Vorhaben">{formatCents(-cut)}</SumRow>}
        <SumRow strong label="Forschungszulage">{formatCents(result.allowance)}</SumRow>
      </Card>
      {data.partners.length > 0 ? (
        <Card title="Verteilung auf die Beteiligten">
          {data.partners.map((p) => <SumRow key={p.name} label={`${p.name}, ${p.share}`}>{formatCents(p.amount)}</SumRow>)}
          <p className="mt-2 text-sm text-muted">Nach dem Gewinnschlüssel am Ende des Wirtschaftsjahres. Jeder Anteil zählt bei der eigenen Einkommen- oder Körperschaftsteuer.</p>
        </Card>
      ) : (
        <Card title="Anrechnung auf die Steuer">
          {effect && settings.tax !== null ? (
            <>
              <SumRow label={`Festgesetzte Steuer ${settings.taxYear ?? ''}`}>{formatCents(settings.tax)}</SumRow>
              <SumRow label={effect.refundNow > 0 ? 'Vorauszahlungen nach der Minderung' : 'Vorauszahlungen'}>{formatCents(-effect.prepaid)}</SumRow>
              <SumRow label="Forschungszulage">{formatCents(-result.allowance)}</SumRow>
              <SumRow strong label={effect.payable < 0 ? 'Erstattung' : 'Noch zu zahlen'}>{formatCents(Math.abs(effect.payable))}</SumRow>
              {effect.refundNow > 0 && <p className="mt-2 text-sm text-muted">{formatEuro(effect.refundNow)} kommen schon früher, wenn die Vorauszahlungen auf Antrag sinken (§ 10 Abs. 2a FZulG).</p>}
            </>
          ) : (
            <p className="text-muted">Die Zulage zählt voll bei der nächsten ersten Festsetzung der Einkommen- oder Körperschaftsteuer. Was über die Steuer hinausgeht, zahlt das Finanzamt aus. Mit Steuer und Vorauszahlungen unter „Unternehmen und Steuer“ rechnet das Programm die Erstattung aus.</p>
          )}
        </Card>
      )}
    </div>
  )
}
