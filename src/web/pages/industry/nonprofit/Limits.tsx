import type { ReactNode } from 'react'
import { limitTone } from '~/core/industry/nonprofit/limits.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../../api.ts'
import { Badge, Callout, Card, Facts, Progress, Spacer, Spinner, Toolbar } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import { Tools } from './shared.tsx'

const words = { good: 'Eingehalten', warn: 'Knapp', bad: 'Überschritten' }

function Limit({ title, law, value, limit, state, children }: { title: string; law: string; value: number; limit: number; state?: ReactNode; children?: ReactNode }) {
  const tone = limitTone(value, limit)
  return (
    <Card title={title} actions={state ?? <Badge tone={tone}>{words[tone]}</Badge>}>
      <p className="text-lg font-semibold tabular-nums">{formatEuro(value)} <span className="text-base font-normal text-muted">von {formatEuro(limit)}</span></p>
      <div className="my-2"><Progress value={limit ? value / limit : 0} tone={tone === 'good' ? 'good' : 'warn'} /></div>
      <p className="text-sm text-muted">{law}</p>
      {children}
    </Card>
  )
}

/** Where the tax privileges end, with an estimate of what follows. */
export default function Limits() {
  const { clientId, fiscalYearId } = useRange()
  const { data } = api.industry.npLimits.use({ clientId, fiscalYearId })
  if (!data) return <Spinner />
  const { business: b, sports, fees, inputTax } = data
  const total = b.tax.corporateTax + b.tax.surcharge + (b.tax.tradeTax ?? 0)
  return (
    <>
      <Toolbar><p className="text-muted">Einnahmen {data.year} mit Umsatzsteuer</p><Spacer /><Tools /></Toolbar>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        <Limit title="Wirtschaftliche Geschäftsbetriebe" law="§ 64 Abs. 3 AO: Bis zur Grenze fallen weder Körperschaft- noch Gewerbesteuer an. Darüber ist der ganze Gewinn steuerpflichtig." value={b.income} limit={b.limit}>
          <div className="mt-4">
            <Facts items={[
              ['Ergebnis der Geschäftsbetriebe', formatEuro(b.booked)],
              ...(data.flatAds ? [[`Gewinn mit Werbung zu ${b.adsPercent} %`, formatEuro(b.profit)] as [string, string]] : []),
              ...(b.tax.taxed ? [
                [`Körperschaftsteuer, ${b.corporateTax} % über ${formatEuro(b.allowance)}`, formatEuro(b.tax.corporateTax)] as [string, string], ['Solidaritätszuschlag', formatEuro(b.tax.surcharge)] as [string, string],
                ['Gewerbesteuer', b.tax.tradeTax === null ? 'Hebesatz fehlt in den Stammdaten' : formatEuro(b.tax.tradeTax)] as [string, string], [<b key="t">Voraussichtlich</b>, <b key="v">{formatEuro(total)}</b>] as [ReactNode, ReactNode],
              ] : []),
            ]} />
          </div>
          {data.noSplit && <p className="mt-3 text-sm text-muted">Auch mit den Zweckbetrieben bleiben Sie unter der Grenze und im Plus. Das Finanzamt prüft dann nicht, ob ein Betrieb Zweckbetrieb ist (§ 64 Abs. 3 Satz 2 AO).</p>}
        </Limit>
        {sports && (sports.state === 'optedOut' ? (
          <Card title="Sportveranstaltungen" actions={<Badge>Verzicht</Badge>}>
            <p>Der Verein hat ab {sports.optOut} auf die Grenze verzichtet, gebunden bis {sports.boundUntil}. Zweckbetrieb ist jede Veranstaltung, an der kein bezahlter Sportler teilnimmt (§ 67a Abs. 2 und 3 AO).</p>
            <div className="mt-3"><Facts items={[['Als Zweckbetrieb gebucht', formatEuro(sports.purpose)], ['Als Geschäftsbetrieb gebucht', formatEuro(sports.business)]]} /></div>
          </Card>
        ) : (
          <Limit title="Sportveranstaltungen" law="§ 67a Abs. 1 AO: Bis zur Grenze sind alle Sportveranstaltungen Zweckbetrieb, auch mit bezahlten Sportlern. Speisen, Getränke und Werbung zählen nicht dazu." value={sports.income} limit={sports.limit}>
            {sports.state === 'above' && sports.purpose > 0 && <div className="mt-3"><Callout tone="bad">Ordnen Sie die Sportveranstaltungen dem Geschäftsbetrieb zu, oder erklären Sie den Verzicht (§ 67a Abs. 2 AO).</Callout></div>}
            {sports.state === 'below' && sports.business > 0 && <div className="mt-3"><Callout tone="warn">{formatEuro(sports.business)} stehen im Geschäftsbetrieb, gehören aber in den Zweckbetrieb.</Callout></div>}
          </Limit>
        ))}
        <Limit title="Zeitnahe Mittelverwendung" law="§ 55 Abs. 1 Nr. 5 AO: Bis zu dieser Summe aller Einnahmen müssen Mittel nicht zeitnah verwendet werden. Darüber gilt die Frist bis zum Ende des übernächsten Jahres, siehe „Mittelverwendung“." value={data.funds.income} limit={data.funds.limit} state={data.funds.income > data.funds.limit ? <Badge tone="warn">Frist gilt</Badge> : <Badge tone="good">Keine Frist</Badge>} />
        <Card title="Beiträge im Durchschnitt">
          <Facts items={[
            [`Je Mitglied und Jahr, höchstens ${formatEuro(fees.limit)}`, fees.fee === null ? 'Keine Mitglieder erfasst' : formatEuro(fees.fee)],
            [`Aufnahmegebühr je neuem Mitglied, höchstens ${formatEuro(fees.entryLimit)}`, fees.entry === null ? 'Keine Eintritte' : formatEuro(fees.entry)],
          ]} />
          <p className="mt-3 text-sm text-muted">AEAO zu § 52 Nr. 1.1, für Vereine, die vor allem ihren Mitgliedern dienen.{!fees.judged && ' Die Werte gelten nach dem Stand von 2026.'}</p>
        </Card>
        <Card title="Vorsteuer nach Durchschnittssatz" actions={<Badge tone={inputTax.possible ? 'good' : 'plain'}>{inputTax.possible ? 'Möglich' : 'Nicht möglich'}</Badge>}>
          <Facts items={[['Steuerpflichtiger Umsatz im Vorjahr', inputTax.last === null ? 'Nicht gebucht' : formatEuro(inputTax.last)], [`Pauschale Vorsteuer, ${inputTax.percent} % vom Umsatz ${data.year}`, formatEuro(inputTax.amount)]]} />
          <p className="mt-3 text-sm text-muted">§ 23a UStG: für Vereine ohne Pflicht zu Büchern und Abschlüssen, mit höchstens {formatEuro(inputTax.limit)} steuerpflichtigem Umsatz im Vorjahr. Die Wahl bindet fünf Jahre. Die Voranmeldung rechnet weiter mit der gebuchten Vorsteuer.</p>
        </Card>
      </div>
    </>
  )
}
