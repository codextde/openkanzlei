import { useState } from 'react'
import { FileDown } from 'lucide-react'
import { relations } from '~/core/advisory/giftTax.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { assessEstate } from '~/core/tax/estate/assess.ts'
import { deferralPlan } from '~/core/tax/estate/duties.ts'
import { Button, Callout, Card, Empty, Facts, Select, Split, Table } from '../../kit/index.ts'
import { type Editing, personName, Steps } from './shared.tsx'

export function TaxView({ e, r, place, open }: Editing) {
  const [who, setWho] = useState(e.acquirers[0]?.id ?? '')
  const a = e.acquirers.find((x) => x.id === who) ?? e.acquirers[0]
  const own = r.acquirers.find((x) => x.id === a?.id)
  if (!a || !own) return <Card><Empty title="Noch kein Erwerber eingetragen">Tragen Sie unter „Beteiligte“ ein, wer etwas bekommt.</Empty></Card>
  const plan = deferralPlan(own.deferral.business, a, place)
  const large = own.relief.need !== null || own.relief.steps.some((s) => s.law === '§ 13c ErbStG')
  const other = large ? assessEstate({ ...e, acquirers: e.acquirers.map((x) => (x.id === a.id ? { ...x, need: { ...x.need, on: !x.need.on } } : x)) }).acquirers.find((x) => x.id === a.id) : undefined
  const deferrable = own.deferral.business > 0 || own.deferral.housing > 0
  return (
    <Split side={
      <>
        <Card title="Ergebnis">
          <Facts items={[
            ['Verhältnis', e.periodic ? 'Familienstiftung' : relations[a.relation]], ['Steuerklasse', 'I'.repeat(own.cls)], ['Bereicherung', formatEuro(own.enrichment)], ['Steuerpflichtig', formatEuro(own.taxable)], ['Steuersatz', `${own.rate} %`],
            ['Steuer', <strong key="t">{formatEuro(own.tax)}</strong>], ['Nach Erlass', own.remission ? <strong key="d">{formatEuro(own.due)}</strong> : null],
          ]} />
          <div className="mt-4"><Button icon={FileDown} onClick={() => open(`calculation.pdf?who=${a.id}`)}>Als PDF</Button></div>
        </Card>
        {deferrable && (
          <Card title="Stundung auf Antrag, § 28 ErbStG">
            <Facts items={[['Für Betriebsvermögen', own.deferral.business ? formatEuro(own.deferral.business) : null], ['Für Wohngrundstücke', own.deferral.housing ? formatEuro(own.deferral.housing) : null]]} />
            <p className="text-sm text-muted mt-2">{own.deferral.business > 0 && 'Betriebsvermögen: bis zu sieben gleiche Jahresbeträge, der erste ohne Zinsen. '}{own.deferral.housing > 0 && `Wohngrundstücke: bis zu zehn Jahre, wenn sonst verkauft werden müsste${e.kind === 'death' ? ', ohne Zinsen' : ', mit 0,5 % Zinsen im Monat'}.${e.date < '2025-01-01' ? ' Bis 2024 nur für vermietete Wohnungen und das selbst genutzte Ein- oder Zweifamilienhaus.' : ''}`}</p>
          </Card>
        )}
        {plan && (
          <Card flush title="Jahresbeträge">
            <Table rows={plan.lines} rowKey={(l) => l.due} columns={[{ key: 'due', label: 'Fällig', type: 'date', sortable: false }, { key: 'amount', label: 'Betrag', type: 'money', total: true, sortable: false }, { key: 'interest', label: 'Zinsen', type: 'money', total: true, sortable: false }]} />
          </Card>
        )}
        {other && (
          <Card title="§ 13c oder § 28a ErbStG">
            <Facts items={[['Abschmelzung nach § 13c', formatEuro((a.need.on ? other : own).due)], ['Erlass nach § 28a', formatEuro((a.need.on ? own : other).due)]]} />
            <p className="text-sm text-muted mt-2">Beides zusammen geht nicht, und der Antrag nach § 13c ist unwiderruflich. {a.need.own ? '' : 'Für den Erlass fehlt noch das eigene Vermögen des Erwerbers (unter „Beteiligte“).'}</p>
          </Card>
        )}
        {own.annuity > 0 && <Card title="Zahlung in 30 Jahren, § 24 ErbStG"><Facts items={[['Jahresbetrag', formatEuro(own.annuity)]]} /><p className="text-sm text-muted mt-2">Auf Verlangen der Stiftung in 30 gleichen Beträgen einschließlich 5,5 % Zinsen, hier mit Zahlung am Jahresende gerechnet.</p></Card>}
      </>
    }>
      <Card flush title={`Berechnung für ${personName(e, a.id)}`} actions={e.acquirers.length > 1 && <Select aria-label="Erwerber" className="w-48!" value={a.id} onChange={setWho} options={e.acquirers.map((x) => ({ value: x.id, label: personName(e, x.id) }))} />}>
        <Steps steps={own.steps} />
      </Card>
      {own.notes.length > 0 && <Callout tone="warn" title="Hinweise"><ul className="list-disc pl-4 grid gap-1">{own.notes.map((n) => <li key={n}>{n}</li>)}</ul></Callout>}
      {a.repeat.date && own.relief27 === 0 && a.repeat.tax > 0 && <Callout title="§ 27 ErbStG greift nicht">Der frühere Erwerb am {formatDate(a.repeat.date)} liegt mehr als zehn Jahre zurück, oder es fällt keine Steuer an.</Callout>}
    </Split>
  )
}
