import { useState } from 'react'
import { FileText, Scale } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Button, Callout, Card, confirm, Empty, Facts, Money, Sheet, Stat, Stats, Switch, Table } from '../../../kit/index.ts'
import { file } from './shared.tsx'

type Row = Out<'industry', 'buildValuation'>['rows'][number]

export default function Valuation() {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [choice, setChoice] = useState<boolean | undefined>(undefined)
  const [open, setOpen] = useState<Row | null>(null)
  const { data } = api.industry.buildValuation.use({ clientId: client.id, fiscalYearId: year.id, withAdmin: choice })
  const book = api.industry.buildBookValuation.useMutation({ success: (r) => `${r.entries} Buchungen zum ${formatDate(year.end)}` })
  const undo = api.industry.buildUndoValuation.useMutation({ success: 'Bewertung zurückgenommen' })
  const admin = data?.withAdmin ?? false
  const stale = data?.booked && (data.booked.value !== data.value || data.booked.provision !== data.provision)
  return (
    <>
      {data && !data.possible && <Callout>Unfertige Leistungen gibt es nur mit Bilanz. Die Zahlen hier dienen der Übersicht und lassen sich nicht buchen.</Callout>}
      {data && data.rows.length > 0 && (
        <Stats>
          <Stat label={`Bestand am ${formatDate(year.end)}`} value={<Money cents={data.value} euro />} delta={data.writeDown > 0 ? `nach ${formatEuro(data.writeDown)} Abschlag` : 'zu Herstellungskosten'} />
          <Stat label="Rückstellung für Verluste" value={<Money cents={data.provision} euro />} delta="nur Handelsbilanz" />
          <Stat label="Gebucht" value={data.booked ? <Money cents={data.booked.value} euro /> : 'Noch nicht'} delta={data.booked ? (stale ? 'Zahlen haben sich geändert' : `am ${formatDate(data.booked.at.slice(0, 10))}`) : undefined} tone={stale ? 'warn' : 'plain'} />
        </Stats>
      )}
      <Card
        flush title={`Unfertige Projekte ${year.name}`}
        actions={data && data.rows.length > 0 && (
          <>
            <Button icon={FileText} href={file(client.id, `valuation/${year.id}${admin ? '?admin=1' : ''}`)}>PDF</Button>
            {mayWrite && data.possible && data.booked && <Button busy={undo.isPending} onClick={async () => (await confirm({ title: 'Bewertung zurücknehmen?', text: 'Offene Buchungen werden gelöscht, festgeschriebene storniert.', action: 'Zurücknehmen' })) && undo.mutate({ clientId: client.id, fiscalYearId: year.id })}>Zurücknehmen</Button>}
            {mayWrite && data.possible && (!data.booked || stale) && <Button look="primary" busy={book.isPending} onClick={() => book.mutate({ clientId: client.id, fiscalYearId: year.id, withAdmin: admin })}>{data.booked ? 'Neu buchen' : 'Buchen'}</Button>}
          </>
        )}
      >
        <Table<Row>
          rows={data?.rows} rowKey={(r) => r.nr} onRow={setOpen}
          empty={<Empty icon={Scale} title="Keine unfertigen Projekte">Projekte ohne Abnahme bis zum Jahresende erscheinen hier mit ihren Herstellungskosten.</Empty>}
          columns={[
            { key: 'nr', label: 'Projekt', render: (r) => <span className="block py-1.5"><span className="font-medium">{r.name}</span><span className="block text-sm text-muted">{r.nr}</span></span> },
            { key: 'orderValue', label: 'Auftrag', type: 'money', wide: true },
            { key: 'production', label: 'Herstellungskosten', type: 'money', wide: true, total: true },
            { key: 'writeDown', label: 'Abschlag', type: 'money', wide: true, total: true, render: (r) => <Money cents={r.writeDown} blankZero /> },
            { key: 'value', label: 'Bestand', type: 'money', total: true },
            { key: 'provision', label: 'Rückstellung', type: 'money', total: true, render: (r) => <Money cents={r.provision} blankZero /> },
          ]}
        />
      </Card>
      {data && data.rows.length > 0 && <Switch checked={admin} onChange={setChoice} label="Anteilige Verwaltungskosten ansetzen" hint="Ein Wahlrecht nach § 255 Abs. 2 Satz 3 HGB. Bleiben Sie von Jahr zu Jahr dabei." />}
      {open && (
        <Sheet open title={open.name} hint={open.nr} onClose={() => setOpen(null)}>
          <Facts items={[
            ['Material', <Money cents={open.material} />], ['Löhne', <Money cents={open.wages} />], ['Übrige Einzelkosten', <Money cents={open.other} />],
            [`Gemeinkosten (${data!.rates.material.toLocaleString('de-DE')} % Material, ${data!.rates.production.toLocaleString('de-DE')} % Lohn${admin ? `, ${data!.rates.admin.toLocaleString('de-DE')} % Verwaltung` : ''})`, <Money cents={open.overhead} />],
            ['Herstellungskosten', <strong><Money cents={open.production} /></strong>], ['Schon abgerechnete Teile', open.sold > 0 && <Money cents={-open.sold} />], ['Abschlag wegen Verlust', open.writeDown > 0 && <Money cents={-open.writeDown} />], ['Bestand', <strong><Money cents={open.value} /></strong>],
          ]} />
          <h3 className="font-semibold mt-6 mb-2">Verlustfreie Bewertung</h3>
          <Facts items={[['Auftragssumme', <Money cents={open.orderValue} />], ['Kosten bis zum Ende', <Money cents={Math.max(open.estimate, open.production)} />], ['Erwarteter Verlust', <Money cents={open.loss} />], ['davon Rückstellung', <Money cents={open.provision} />]]} />
          <p className="text-muted mt-3">{open.loss > 0 ? 'Der Verlust kürzt zuerst den Bestand. Was darüber hinausgeht, wird eine Rückstellung für drohende Verluste (§ 249 Abs. 1 HGB). Die Steuerbilanz erkennt sie nicht an (§ 5 Abs. 4a EStG).' : 'Die Auftragssumme deckt alle Kosten. Ein Gewinn zählt erst mit der Abnahme (§ 252 Abs. 1 Nr. 4 HGB).'}</p>
        </Sheet>
      )}
    </>
  )
}
