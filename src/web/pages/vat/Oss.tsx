import { Download } from 'lucide-react'
import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro, formatWhole } from '~/core/money.ts'
import { periodLabel, periodRange } from '~/core/vat/periods.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient, useMe } from '../../context.tsx'
import { Button, Callout, Card, DateInput, Dialog, Empty, Facts, Field, Fields, Form, Page, Progress, Spinner, Table, TextInput } from '../../kit/index.ts'
import { Muted, Sides, StateBadge, Strip, useChosen, useVatYear } from './parts.tsx'

type Quarter = Out<'vat', 'oss'>

/** Sales to private customers in other member states, reported once a quarter to the BZSt. */
export default function Oss() {
  const client = useClient()
  const year = useVatYear()
  const { data } = api.vat.ossYear.use({ clientId: client.id, year })
  const items = data?.map((q) => ({ period: q.period, state: q.state, due: q.due, amount: q.tax }))
  const [chosen, choose] = useChosen(items, 'quarter')
  const quarter = data?.find((q) => q.period === chosen)
  const any = data?.some((q) => q.state !== 'none')
  return (
    <Page title={`One-Stop-Shop ${year}`} hint="Verkäufe an Privatkunden in anderen EU-Staaten">
      {!data ? <Spinner /> : !any ? (
        <Card><Empty title="Keine Verkäufe im One-Stop-Shop">Buchen Sie Verkäufe an Privatkunden im EU-Ausland auf {client.chart === 'skr03' ? '8320 (Waren) oder 8331 (elektronische Leistungen)' : '4320 (Waren) oder 4331 (elektronische Leistungen)'} mit Land und Steuersatz. Bis 10.000 € im Jahr darf deutsche Umsatzsteuer berechnet werden (§ 3a Abs. 5, § 3c Abs. 4 UStG).</Empty></Card>
      ) : (
        <>
          <Strip items={items!} value={chosen} onChange={choose} />
          {quarter && <QuarterView key={quarter.period} q={quarter} />}
        </>
      )}
    </Page>
  )
}

function QuarterView({ q }: { q: Quarter }) {
  const client = useClient()
  const staff = useMe().kind === 'staff'
  const mayFile = useCan('steuern:commit') && staff
  const mayWrite = useCan('steuern:write') && staff
  const [filing, setFiling] = useState(false)
  const book = api.vat.ossBook.useMutation({ success: (r) => (r.entries ? 'Die ausländische Steuer ist aus dem Erlös herausgebucht.' : 'Die Steuer ist schon gebucht.') })
  const { net, before, threshold } = q.year
  const ended = periodRange(q.period).to < today()
  return (
    <Sides side={
      <>
        <Card title={periodLabel(q.period)} actions={<StateBadge state={q.state} due={q.due} />}>
          <div className="grid gap-3">
            <Facts items={[['Netto', formatEuro(q.net)], ['Steuer', <strong key="t" className="tabular-nums">{formatEuro(q.tax)}</strong>], ['Fällig', formatDate(q.due)], ['Abgegeben', q.filed ? formatDate(q.filed.at) : null], ['Referenz', q.filed?.reference]]} />
            <div className="flex flex-wrap gap-2">
              {mayFile && !q.filed && ended && q.problems.length === 0 && <Button look="primary" onClick={() => setFiling(true)}>Als abgegeben vermerken</Button>}
              {q.problems.length === 0 && (q.lines.length > 0 || q.corrections.length > 0) && <Button icon={Download} href={fileUrl(`vat/${client.id}/oss/${q.period}/csv`)}>CSV für das BZSt</Button>}
              {mayWrite && !q.filed && ended && q.problems.length === 0 && <Button look="quiet" busy={book.isPending} onClick={() => book.mutate({ clientId: client.id, period: q.period })}>Steuer jetzt buchen</Button>}
            </div>
            {!q.filed && <p className="text-muted">Die Datei laden Sie im BZSt-Portal unter „One-Stop-Shop (OSS) - EU-Regelung“ hoch. Eine Schnittstelle zum direkten Senden gibt es nicht.</p>}
          </div>
        </Card>
        <Card title="Schwelle von 10.000 €">
          <div className="grid gap-2">
            <div className="flex justify-between"><span className="text-muted">Netto in diesem Jahr</span><span className="tabular-nums">{formatEuro(net)}</span></div>
            <Progress value={net / threshold} tone={net > threshold * 0.8 ? 'warn' : 'accent'} />
            <p className="text-muted">{net > threshold || before > threshold ? 'Überschritten: Es gilt die Umsatzsteuer des Landes, in dem der Kunde wohnt.' : `Vorjahr ${formatWhole(before)} €. Solange beide Jahre darunter liegen, ist deutsche Umsatzsteuer erlaubt.`}</p>
          </div>
        </Card>
      </>
    }>
      <>
        {q.problems.length > 0 && (
          <Card flush className="overflow-hidden" title={`${q.problems.length} Buchungen ohne Land oder Steuersatz`} actions={<Button size="sm" href="/journal">Zum Journal</Button>}>
            <Table rows={q.problems} rowKey={(p) => p.entryId} columns={[{ key: 'date', label: 'Datum', type: 'date', width: 96 }, { key: 'doc1', label: 'Beleg', width: 110 }, { key: 'text', label: 'Text' }, { key: 'country', label: 'Land', width: 60 }, { key: 'rate', label: 'Satz', width: 60 }, { key: 'gross', label: 'Brutto', type: 'money', width: 110 }]} />
          </Card>
        )}
        <Card flush className="overflow-hidden" title="Umsätze nach Land und Steuersatz">
          <Table rows={q.lines} rowKey={(l) => `${l.country}${l.rate}${l.service}`} empty={<p className="px-4 pb-4 text-muted">Keine Umsätze in diesem Quartal. Wer angemeldet ist, gibt trotzdem eine Nullmeldung ab.</p>} columns={[
            { key: 'name', label: 'Land', render: (l) => <><span className="text-muted mr-2">{l.country}</span>{l.name}</> },
            { key: 'service', label: 'Art', width: 120, wide: true, render: (l) => (l.service ? 'Leistungen' : 'Waren') },
            { key: 'rate', label: 'Satz', type: 'number', width: 80, render: (l) => `${String(l.rate).replace('.', ',')} %` },
            { key: 'net', label: 'Netto', type: 'money', width: 120, total: true }, { key: 'tax', label: 'Steuer', type: 'money', width: 120, total: true },
          ]} />
        </Card>
        {q.corrections.length > 0 && (
          <Card flush className="overflow-hidden" title="Berichtigungen früherer Quartale">
            <Table rows={q.corrections} rowKey={(c) => `${c.period}${c.country}`} columns={[{ key: 'period', label: 'Quartal', render: (c) => periodLabel(c.period) }, { key: 'name', label: 'Land' }, { key: 'before', label: 'Gemeldet', type: 'money', width: 110 }, { key: 'after', label: 'Richtig', type: 'money', width: 110 }, { key: 'd', label: 'Differenz', type: 'money', width: 110, value: (c) => c.after - c.before, total: true }]} />
          </Card>
        )}
        {q.state === 'changed' && <Callout tone="warn">Seit der Abgabe haben sich Zahlen geändert. Der Unterschied steht automatisch als Berichtigung in der nächsten offenen Meldung.</Callout>}
        <Muted>In der deutschen Voranmeldung stehen diese Umsätze netto unter Kennzahl 45.</Muted>
        {filing && <FiledDialog period={q.period} onClose={() => setFiling(false)} />}
      </>
    </Sides>
  )
}

function FiledDialog({ period, onClose }: { period: string; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [reference, setReference] = useState('')
  const save = api.vat.ossFiled.useMutation({ success: 'Als abgegeben vermerkt.', onSuccess: onClose })
  return (
    <Dialog open onClose={onClose} title="One-Stop-Shop abgegeben" hint={periodLabel(period)} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="oss" disabled={!date} busy={save.isPending}>Als abgegeben vermerken</Button></>}>
      <Form id="oss" className="grid gap-4" onSubmit={() => date && save.mutate({ clientId: client.id, period, date, reference: reference || null })}>
        <Fields><Field label="Abgegeben am"><DateInput value={date} onChange={setDate} /></Field><Field label="Referenznummer"><TextInput value={reference} onChange={setReference} maxLength={60} /></Field></Fields>
        <p className="text-muted">Dabei wird die ausländische Steuer aus dem Erlös auf das Steuerkonto umgebucht, falls das noch nicht geschehen ist. Die Zahlung geht an die Bundeskasse Trier mit der Referenznummer als Verwendungszweck.</p>
      </Form>
    </Dialog>
  )
}
