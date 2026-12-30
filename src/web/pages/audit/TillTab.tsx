import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useClient, usePeriod } from '../../context.tsx'
import { Button, Callout, Card, Chart, Empty, Select, Spacer, Spinner, Table, Toolbar } from '../../kit/index.ts'
import { count, percent } from './shared.tsx'

/** Single receipts of the tills, by person and by hour. The findings themselves stand under "Auffälligkeiten". */
export function TillTab() {
  const client = useClient()
  const { year } = usePeriod()
  const [register, setRegister] = useState('')
  const { data, error } = api.audit.till.use({ clientId: client.id, fiscalYearId: year.id, registerId: register ? Number(register) : undefined })
  if (error) return <Callout tone="bad">{error.message}</Callout>
  if (!data) return <Spinner />
  if (!data.registers.length) return <Card><Empty title="Keine Kassendaten in diesem Jahr" action={<Button href={`/m/${client.id}/kasse`}>Zur Kasse</Button>}>Laden Sie auf der Seite Kasse den Export der Registrierkasse (DSFinV-K). Danach prüft die Datenanalyse jeden einzelnen Beleg: Lücken, Stornos, Zeiten, Nullbelege, Rabatte und Kassendifferenzen.</Empty></Card>
  const hours = Array.from({ length: 24 }, (_, hour) => data.hours.find((h) => h.hour === hour) ?? { hour, receipts: 0, gross: 0 })
  const [first, last] = [hours.findIndex((h) => h.receipts), hours.findLastIndex((h) => h.receipts)]
  const shown = first < 0 ? [] : hours.slice(first, last + 1)
  return (
    <>
      <Toolbar>
        {data.registers.length > 1 && <div className="w-56"><Select aria-label="Kasse" value={register} onChange={setRegister} options={[{ value: '', label: 'Alle Kassen' }, ...data.registers.map((r) => ({ value: String(r.id), label: r.name }))]} /></div>}
        <span className="text-muted">{count(data.sales, 'Verkauf', 'Verkäufe')} im Wirtschaftsjahr {year.name}</span>
        <Spacer />
        <Button icon={ExternalLink} href={`/m/${client.id}/kasse`}>Kassenarchiv</Button>
      </Toolbar>
      <Card title="Je Bediener" flush>
        <Table rows={data.operators} rowKey={(o) => o.operator} columns={[
          { key: 'operator', label: 'Bediener' }, { key: 'receipts', label: 'Verkäufe', type: 'number', width: 90 }, { key: 'gross', label: 'Umsatz', type: 'money', width: 130 },
          { key: 'voids', label: 'Stornos', type: 'number', width: 80 }, { key: 'share', label: 'Anteil', type: 'number', width: 80, value: (o) => o.voids / Math.max(1, o.voids + o.receipts), render: (o) => percent((o.voids * 100) / Math.max(1, o.voids + o.receipts)) },
          { key: 'voidGross', label: 'Storniert', type: 'money', width: 120, wide: true }, { key: 'discounts', label: 'Rabatte', type: 'money', width: 110, wide: true }, { key: 'zero', label: 'Nullbelege', type: 'number', width: 100, wide: true }, { key: 'training', label: 'Training', type: 'number', width: 90, wide: true },
        ]} />
      </Card>
      {shown.length > 1 && <Card title="Verkäufe je Stunde"><Chart labels={shown.map((h) => `${h.hour} Uhr`)} series={[{ label: 'Verkäufe', values: shown.map((h) => h.receipts) }]} format={(v) => v.toLocaleString('de-DE')} /></Card>}
      {data.late.length > 0 && (
        <Card title="Bar bezahlt, später storniert" flush>
          <Table rows={data.late} rowKey={(v) => v.id} height={420} columns={[
            { key: 'date', label: 'Tag', type: 'date', width: 100 }, { key: 'register', label: 'Kasse', width: 90, wide: true }, { key: 'original', label: 'Beleg', width: 90 }, { key: 'number', label: 'Storno', width: 90, wide: true }, { key: 'operator', label: 'Bediener' },
            { key: 'minutes', label: 'Minuten danach', type: 'number', width: 130 }, { key: 'amount', label: 'Betrag', type: 'money', width: 110 },
          ]} />
        </Card>
      )}
      {data.drawer.length > 0 && (
        <Card title="Gezählt und errechnet" flush>
          <Table rows={data.drawer} rowKey={(d) => d.id} height={420} columns={[{ key: 'date', label: 'Tag', type: 'date', width: 100 }, { key: 'register', label: 'Kasse', width: 90 }, { key: 'number', label: 'Abschluss', width: 100 }, { key: 'difference', label: 'Differenz', type: 'money', total: true }]} />
        </Card>
      )}
      <p className="text-sm text-muted">Geladen: {data.registers.map((r) => `Kasse ${r.name}, ${count(r.receipts, 'Beleg', 'Belege')} vom ${formatDate(r.from)} bis ${formatDate(r.to)}`).join('; ')}. {data.operators.some((o) => o.voids) && `Alle Stornos zusammen ${formatEuro(data.operators.reduce((n, o) => n + o.voidGross, 0))}. `}Rückgaben und Abbrüche zählen als Storno.</p>
    </>
  )
}
