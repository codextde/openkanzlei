import { useState } from 'react'
import { FileText, Scale, Settings2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Dialog, Empty, Facts, Field, Form, Money, NumberInput, Sheet, Stat, Stats, Switch, Table } from '../../../kit/index.ts'
import { file } from './shared.tsx'

type Data = Out<'industry', 'devStock'>
type Row = Data['rows'][number]

export default function Stock() {
  const client = useClient()
  const { year } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const [open, setOpen] = useState<Row | null>(null)
  const [settings, setSettings] = useState(false)
  const { data } = api.industry.devStock.use({ clientId: client.id, fiscalYearId: year.id })
  const book = api.industry.devBookStock.useMutation({ success: (r) => `${r.entries} Buchungen zum ${formatDate(year.end)}` })
  const undo = api.industry.devUndoStock.useMutation({ success: 'Bewertung zurückgenommen' })
  const stale = data?.booked && (data.booked.value !== data.value || data.booked.provision !== data.provision || data.booked.claims !== data.claims)
  const some = data && data.rows.length > 0
  return (
    <>
      {data && !data.possible && <Callout>Unfertige Bauten gibt es nur mit Bilanz. Die Zahlen hier dienen der Übersicht und lassen sich nicht buchen.</Callout>}
      {some && (
        <Stats>
          <Stat label={`Bestand am ${formatDate(year.end)}`} value={<Money cents={data.value} euro />} delta={data.writeDown > 0 ? `nach ${formatEuro(data.writeDown)} Abschlag` : 'zu Herstellungskosten'} />
          <Stat label="Mit der Übergabe abgegangen" value={<Money cents={data.released} euro />} />
          <Stat label="Rückstellung für Verluste" value={<Money cents={data.provision} euro />} delta="nur Handelsbilanz" />
          <Stat label="Gebucht" value={data.booked ? <Money cents={data.booked.value} euro /> : 'Noch nicht'} delta={data.booked ? (stale ? 'Zahlen haben sich geändert' : `am ${formatDate(data.booked.at.slice(0, 10))}`) : undefined} tone={stale ? 'warn' : 'plain'} />
        </Stats>
      )}
      <Card
        flush title={`Bauten zum Verkauf ${year.name}`}
        actions={some && (
          <>
            {mayWrite && <Button look="quiet" icon={Settings2} onClick={() => setSettings(true)}>Bewertung</Button>}
            <Button icon={FileText} href={file(client.id, `stock/${year.id}`)}>PDF</Button>
            {mayWrite && data.possible && data.booked && <Button busy={undo.isPending} onClick={async () => (await confirm({ title: 'Bewertung zurücknehmen?', text: 'Offene Buchungen werden gelöscht, festgeschriebene storniert.', action: 'Zurücknehmen' })) && undo.mutate({ clientId: client.id, fiscalYearId: year.id })}>Zurücknehmen</Button>}
            {mayWrite && data.possible && (!data.booked || stale) && <Button look="primary" busy={book.isPending} onClick={() => book.mutate({ clientId: client.id, fiscalYearId: year.id })}>{data.booked ? 'Neu buchen' : 'Buchen'}</Button>}
          </>
        )}
      >
        <Table<Row>
          rows={data?.rows} rowKey={(r) => r.unitId} onRow={setOpen}
          empty={<Empty icon={Scale} title="Noch keine Kosten auf einem Bauvorhaben">Buchen Sie Grundstück und Baurechnungen mit dem Kostenträger des Bauvorhabens. Bis zur Übergabe stehen sie hier als Bestand.</Empty>}
          columns={[
            { key: 'unit', label: 'Einheit', render: (r) => <span className="block py-1.5"><span className="font-medium">{r.unit}</span><span className="block text-sm text-muted">{r.site}</span></span> },
            { key: 'state', label: 'Stand', wide: true, sortable: false, render: (r) => (r.handedOver ? <Badge tone="good">Übergeben</Badge> : r.finished ? <Badge tone="accent">Fertig</Badge> : <Badge>Im Bau</Badge>) },
            { key: 'price', label: 'Preis', type: 'money', wide: true, total: true },
            { key: 'production', label: 'Herstellungskosten', type: 'money', wide: true, total: true },
            { key: 'writeDown', label: 'Abschlag', type: 'money', wide: true, total: true, render: (r) => <Money cents={r.writeDown} blankZero /> },
            { key: 'value', label: 'Bestand', type: 'money', total: true, render: (r) => <Money cents={r.value} blankZero /> },
            { key: 'provision', label: 'Rückstellung', type: 'money', wide: true, total: true, render: (r) => <Money cents={r.provision} blankZero /> },
          ]}
        />
      </Card>
      {some && data.possible && data.claims > 0 && (
        <Callout tone={data.booked?.claims === data.claims ? 'good' : 'warn'} title={`${formatEuro(data.claims)} Umsatz aus Übergaben ohne Schlussrechnung`}>
          Die Einheiten sind {year.name} übergeben, die Schlussrechnung kam oder kommt erst danach. Der Umsatz gehört trotzdem in dieses Jahr (§ 252 Abs. 1 Nr. 4 HGB). Die Buchung zum Jahresende setzt ihn als Forderung an, die Schlussrechnung löst sie auf.
        </Callout>
      )}
      {some && data.later > 0 && <Callout tone="warn" title={`Noch ${formatEuro(data.later)} Kosten für übergebene Einheiten`}>Der ganze Preis ist schon Umsatz, ein Teil der Arbeit fehlt noch. Prüfen Sie im Abschluss eine Rückstellung für diese Kosten (§ 249 Abs. 1 HGB).</Callout>}
      {some && data.selling > 0 && <p className="text-muted">{formatEuro(data.selling)} für Werbung und Verkauf stehen auf den Bauvorhaben. Vertriebskosten gehören nicht zu den Herstellungskosten (§ 255 Abs. 2 Satz 4 HGB).</p>}
      {open && (
        <Sheet open title={open.unit} hint={open.site} onClose={() => setOpen(null)}>
          <Facts items={[['Grundstück mit Nebenkosten', <Money cents={open.land} />], ['Baukosten', <Money cents={open.building} />], ['Gemeinkosten', open.overhead > 0 && <Money cents={open.overhead} />], ['Herstellungskosten', <strong><Money cents={open.production} /></strong>], ['Abschlag wegen Verlust', open.writeDown > 0 && <Money cents={-open.writeDown} />], ['Bestand', <strong><Money cents={open.value} /></strong>], [open.sold ? 'Preis nach Vertrag' : 'Erwarteter Preis', <Money cents={open.price} />], ['Umsatz ohne Schlussrechnung', (open.claim ?? 0) > 0 && <Money cents={open.claim} />], ['Erwarteter Verlust', open.loss > 0 && <Money cents={open.loss} />], ['davon Rückstellung', open.provision > 0 && <Money cents={open.provision} />]]} />
          <p className="text-muted mt-3">
            {open.handedOver ? 'Die Einheit ist übergeben. Ihre Kosten stehen dem Umsatz im selben Jahr gegenüber.' : open.loss > 0 ? 'Der Verlust kürzt zuerst den Bestand. Eine Rückstellung für den Rest gibt es nur mit Kaufvertrag (§ 249 Abs. 1 HGB). Die Steuerbilanz erkennt sie nicht an (§ 5 Abs. 4a EStG).' : 'Der Preis deckt alle Kosten. Ein Gewinn zählt erst mit der Übergabe (§ 252 Abs. 1 Nr. 4 HGB).'}
          </p>
        </Sheet>
      )}
      {settings && data && <StockSettings data={data} onClose={() => setSettings(false)} />}
    </>
  )
}

function StockSettings({ data, onClose }: { data: Data; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [overhead, setOverhead] = useState<number | null>(data.settings.overhead)
  const [interest, setInterest] = useState(data.settings.interest)
  const save = api.industry.devSaveStockSettings.useMutation({ success: 'Bewertung gespeichert', onSuccess: () => onClose() })
  return (
    <Dialog open title="Bewertung" onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="stock" busy={save.isPending}>Speichern</Button></>}>
      <Form id="stock" onSubmit={() => save.mutate({ clientId, overhead: overhead ?? 0, interest })}>
        <Field label="Gemeinkosten in Prozent der Baukosten" hint="Eigene Bauleitung und Büro am Bau. Sie gehören zu den Herstellungskosten (§ 255 Abs. 2 Satz 2 HGB)."><NumberInput value={overhead} onChange={setOverhead} /></Field>
        <div className="mt-4"><Switch checked={interest} onChange={setInterest} label="Bauzinsen ansetzen" hint="Zinsen für Kredite, die nur den Bau bezahlen, sind ein Wahlrecht (§ 255 Abs. 3 HGB). Bleiben Sie von Jahr zu Jahr dabei." /></div>
      </Form>
    </Dialog>
  )
}
