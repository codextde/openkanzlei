import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../../api.ts'
import { Callout, Card, Empty, Progress, Spinner, Stat, Stats, Table } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import type { HealthSettings } from './Overview.tsx'

export function Vat(_: { settings: HealthSettings }) {
  const { clientId, fiscalYearId } = useRange()
  const { data } = api.industry.healthVat.use({ clientId, fiscalYearId })
  if (!data) return <Spinner />
  const used = Math.min(1, data.current / data.currentLimit)
  return (
    <>
      <Verdict data={data} />
      <Stats>
        <Stat label={`Steuerpflichtig ${data.year}`} value={formatEuro(data.current)} delta={`Grenze ${formatEuro(data.currentLimit)}`} />
        <Stat label={`Steuerpflichtig ${data.year - 1}`} value={data.previous === null ? 'Nicht bekannt' : formatEuro(data.previous)} delta={`Grenze ${formatEuro(data.previousLimit)}`} />
        <Stat label="Heilbehandlung, steuerfrei" value={formatEuro(data.free)} delta="§ 4 Nr. 14 UStG" />
      </Stats>
      {data.current > 0 && <Card title={`Grenze im laufenden Jahr ${data.year}`}>
        <Progress value={used} tone={used >= 1 ? 'warn' : 'accent'} />
        <p className="text-sm text-muted mt-2">{used >= 1 ? 'Die Grenze ist erreicht.' : `Noch ${formatEuro(data.currentLimit - data.current)} bis zur Grenze.`} Heilbehandlungen zählen nicht mit.</p>
      </Card>}
      <Card flush title="Steuerpflichtige Leistungen">
        <Table
          rows={data.groups} rowKey={(g) => g.label} empty={<Empty title="Keine steuerpflichtigen Leistungen">Kosmetik, Gutachten ohne Heilzweck, das eigene Praxislabor und Warenverkauf erscheinen hier.</Empty>}
          columns={[
            { key: 'label', label: 'Leistung' },
            { key: 'rate', label: 'Steuersatz', type: 'number', render: (g) => (g.rate === null ? '–' : `${g.rate} %`) },
            { key: 'count', label: 'Buchungen', type: 'number', wide: true },
            { key: 'amount', label: 'Umsatz netto', type: 'money', total: true },
          ]}
        />
      </Card>
      {data.withoutTax.length > 0 && (
        <Card flush title="Ohne Umsatzsteuer gebucht">
          <Table
            rows={data.withoutTax} rowKey={(l) => `${l.entryId}:${l.account}`}
            columns={[{ key: 'date', label: 'Datum', type: 'date' }, { key: 'text', label: 'Text' }, { key: 'account', label: 'Konto', wide: true, render: (l) => `${l.account} ${l.name}` }, { key: 'amount', label: 'Betrag', type: 'money', total: true }]}
          />
        </Card>
      )}
      <p className="text-sm text-muted">Gerechnet wird nach Kalenderjahr mit den vereinnahmten Beträgen aus der Buchführung. Verkäufe von Anlagegütern zählen nicht zur Grenze.</p>
    </>
  )
}

function Verdict({ data }: { data: NonNullable<ReturnType<typeof api.industry.healthVat.use>['data']> }) {
  if (!data.small) return data.current > 0 ? <Callout title="Regelbesteuerung">Die steuerpflichtigen Leistungen brauchen 19 % oder 7 % Umsatzsteuer.</Callout> : null
  if (data.current === 0 && !data.previous) return null
  if (data.olderLaw) return <Callout title={`Für ${data.year} gilt die ältere Fassung des § 19 UStG`}>Die Grenzen hier gelten seit 2025. Für frühere Jahre bitte das damalige Recht anwenden.</Callout>
  if (data.crossedOn) return <Callout tone="bad" title={`Grenze am ${formatDate(data.crossedOn)} überschritten`}>Dieser Umsatz und alle danach sind steuerpflichtig. Die Umsätze davor bleiben steuerfrei.</Callout>
  if (data.exempt === false) return <Callout tone="bad" title="Kleinunternehmerregelung gilt nicht">Der steuerpflichtige Umsatz {data.year - 1} lag über {formatEuro(data.previousLimit)}. Bitte die Leistungen mit Umsatzsteuer buchen.</Callout>
  if (data.exempt === null) return <Callout tone="warn" title={`Umsatz ${data.year - 1} fehlt`}>Bitte den steuerpflichtigen Umsatz des Vorjahres in den Einstellungen des Betriebs eintragen.</Callout>
  if (!data.nextYear) return <Callout tone="warn" title={`Ab ${data.year + 1} mit Umsatzsteuer`}>Der steuerpflichtige Umsatz liegt über {formatEuro(data.previousLimit)}. {data.year} bleibt es bei der Kleinunternehmerregelung.</Callout>
  return <Callout tone="good" title="Kleinunternehmerregelung gilt">Vorjahr und laufendes Jahr liegen unter den Grenzen des § 19 UStG.</Callout>
}
