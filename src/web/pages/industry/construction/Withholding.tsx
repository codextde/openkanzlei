import { useState } from 'react'
import { FileText, HandCoins, Landmark } from 'lucide-react'
import { formatDate, formatMonth, today, year as yearOf } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, useClient, usePeriod } from '../../../context.tsx'
import { Badge, Button, Callout, Card, confirm, DateInput, Dialog, Empty, Facts, Field, Form, Money, MoneyInput, Sheet, Switch, Table } from '../../../kit/index.ts'
import { branch } from '../place.ts'
import { file } from './shared.tsx'

type Data = Out<'industry', 'buildWithholding'>
type Supplier = Data['suppliers'][number]
type Month = Data['months'][number]

export default function Withholding() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const calendarYear = yearOf(usePeriod().to)
  const [supplier, setSupplier] = useState<number | null>(null)
  const { data } = api.industry.buildWithholding.use({ clientId: client.id, year: calendarYear })
  const setting = api.industry.buildSaveWithholding.useMutation({ success: 'Gespeichert' })
  const open = data?.suppliers.find((s) => s.partnerId === supplier)
  return (
    <>
      <Card flush title={`Baubetriebe ${calendarYear}`}>
        <Table<Supplier>
          rows={data?.suppliers} rowKey={(s) => s.partnerId} onRow={(s) => setSupplier(s.partnerId)}
          empty={<Empty icon={HandCoins} title="Noch kein Baubetrieb gewählt" action={<Button href={branch(client.id, 'construction', 'nachweise')}>Zu den Nachweisen</Button>}>Wählen Sie unter Nachweise die Lieferanten, die für Sie bauen.</Empty>}
          columns={[
            { key: 'name', label: 'Betrieb' },
            { key: 'paid', label: 'Bezahlt', type: 'money', wide: true },
            { key: 'open', label: 'Offen', type: 'money', wide: true },
            { key: 'total', label: 'Im Jahr mit Steuer', type: 'money' },
            { key: 'kept', label: 'Abgezogen', type: 'money', wide: true, render: (s) => <Money cents={s.kept} blankZero /> },
            { key: 'needed', label: 'Steuerabzug', value: (s) => (s.needed ? 0 : 1), render: (s) => (s.needed ? <Badge tone="bad">15 %<span className="hidden sm:inline">&nbsp;abziehen</span></Badge> : s.certificate && s.certificate.state !== 'expired' && !s.certificate.onlyFor ? <Badge tone="good">Freigestellt</Badge> : <Badge>Unter der Grenze</Badge>) },
          ]}
        />
      </Card>
      {data?.months.map((m) => <MonthCard key={m.month} month={m} />)}
      {mayWrite && data && <Switch checked={data.rentOnly} onChange={(rentOnly) => setting.mutate({ clientId: client.id, rentOnly })} label="Der Betrieb vermietet nur steuerfrei" hint="Dann gilt die Grenze von 15.000 € statt 5.000 € je Baubetrieb und Kalenderjahr (§ 48 Abs. 2 EStG)" />}
      {open && <SupplierSheet row={open} onClose={() => setSupplier(null)} />}
    </>
  )
}

function MonthCard({ month: m }: { month: Month }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const mayPay = useCan('bank:write')
  const declare = api.industry.buildDeclare.useMutation({ success: 'Gespeichert' })
  const pay = api.industry.buildPayTax.useMutation({ success: (r) => `${r.count === 1 ? 'Eine Überweisung liegt' : `${r.count} Überweisungen liegen`} unter Bank` })
  const undo = api.industry.buildUndoWithhold.useMutation({ success: 'Abzug zurückgenommen' })
  return (
    <Card
      flush title={<span className="inline-flex flex-wrap items-center gap-2">{formatMonth(m.month)} {m.declared ? <Badge tone="good">Angemeldet</Badge> : <Badge tone={m.due < today() ? 'bad' : 'warn'}>Anmelden bis {formatDate(m.due)}</Badge>}</span>}
    >
      <Table
        rows={m.rows} rowKey={(r) => r.id}
        columns={[
          { key: 'partner', label: 'Leistender', render: (r) => <span className="block py-1.5">{r.partner}<span className="block text-sm text-muted">{[r.doc1, r.office].filter(Boolean).join(', ')}</span></span> },
          { key: 'paidOn', label: 'Bezahlt', type: 'date', wide: true },
          { key: 'base', label: 'Gegenleistung', type: 'money', wide: true, total: true },
          { key: 'amount', label: 'Abzug', type: 'money', total: true },
          { key: 'letter', label: '', sortable: false, render: (r) => <span className="flex flex-col sm:flex-row items-end sm:justify-end gap-1 py-1.5"><Button size="sm" href={file(client.id, `withheld-letter/${r.id}`)}>Abrechnung</Button>{mayWrite && !r.declaredOn && <Button size="sm" look="quiet" onClick={async () => (await confirm({ title: 'Abzug zurücknehmen?', text: `${formatEuro(r.amount)} stehen danach wieder in der Rechnung von ${r.partner}.`, action: 'Zurücknehmen' })) && undo.mutate({ clientId: client.id, id: r.id })}>Zurück</Button>}</span> },
        ]}
      />
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <p className="text-muted basis-80 grow">Die Anmeldung geht elektronisch an das Finanzamt des Baubetriebs. Übertragen Sie die Zahlen aus der Liste in Mein ELSTER.</p>
        <Button icon={FileText} href={file(client.id, `withheld/${m.month}`)}>Liste</Button>
        {mayPay && !m.declared && <Button icon={Landmark} busy={pay.isPending} onClick={() => pay.mutate({ clientId: client.id, month: m.month })}>Überweisen</Button>}
        {mayWrite && <Button look={m.declared ? 'plain' : 'primary'} busy={declare.isPending} onClick={() => declare.mutate({ clientId: client.id, month: m.month, declared: !m.declared })}>{m.declared ? 'Doch nicht angemeldet' : 'Als angemeldet merken'}</Button>}
      </div>
    </Card>
  )
}

function SupplierSheet({ row: s, onClose }: { row: Supplier; onClose: () => void }) {
  const mayWrite = useCan('rewe:write')
  const [bill, setBill] = useState<Supplier['bills'][number] | null>(null)
  return (
    <Sheet open size="lg" title={s.name} hint={`Konto ${s.account}`} onClose={onClose}>
      <div className="grid gap-4">
        <Callout tone={s.needed ? 'bad' : 'good'} title={s.needed ? 'Steuer abziehen' : 'Ohne Abzug zahlen'}>
          {s.certificate && s.certificate.state !== 'expired' ? `Freistellung gültig bis ${formatDate(s.certificate.validTo)}${s.certificate.onlyFor ? `, aber nur für „${s.certificate.onlyFor}“. Rechnungen, die diesen Auftrag nennen, zahlen Sie ohne Abzug` : ''}.` : s.certificate ? `Die Freistellung ist am ${formatDate(s.certificate.validTo)} abgelaufen.` : 'Es liegt keine Freistellungsbescheinigung vor.'}
          {s.needed && ` Mit ${formatEuro(s.total)} im Kalenderjahr liegt der Betrieb über der Grenze. Zahlen Sie voll, haften Sie für die Steuer (§ 48a Abs. 3 EStG).`}
          {s.needed && s.late > 0 && ` ${formatEuro(s.late)} haben Sie in diesem Jahr schon ohne Abzug gezahlt. Der nächste Abzug holt das nach.`}
          {!s.needed && s.exempt > 0 && ` ${formatEuro(s.exempt)} haben Sie in diesem Jahr unter einer Freistellung gezahlt. Sie zählen nicht für die Grenze.`}
          {s.earlier > 0 && ` ${formatEuro(s.earlier)} haben Sie in diesem Jahr für Rechnungen gezahlt, deren Abzug schon ins Vorjahr gehört. Sie zählen dort.`}
        </Callout>
        <Card flush title="Offene Rechnungen">
          <Table
            rows={s.bills} rowKey={(b) => b.entryId} empty={<p className="px-4 py-6 text-muted text-center">Keine offenen Rechnungen.</p>}
            columns={[
              { key: 'doc1', label: 'Rechnung', render: (b) => <span className="block py-1.5">{b.doc1}<span className="block text-sm text-muted">{formatDate(b.date)}</span></span> },
              { key: 'free', label: 'Zu zahlen', type: 'money' },
              { key: 'base', label: 'Mit Steuer', type: 'money', wide: true },
              { key: 'amount', label: '15 %', type: 'money', wide: true },
              { key: 'action', label: '', sortable: false, render: (b) => (b.settled ? <Badge>Bezahlt</Badge> : b.exempt ? <Badge tone="good">Freigestellt</Badge> : b.kept ? <Badge tone="good">Abgezogen</Badge> : mayWrite && s.needed && <Button size="sm" onClick={() => setBill(b)}>Abziehen</Button>) },
            ]}
          />
        </Card>
      </div>
      {bill && <WithholdDialog supplier={s} bill={bill} onClose={() => setBill(null)} />}
    </Sheet>
  )
}

function WithholdDialog({ supplier, bill, onClose }: { supplier: Supplier; bill: Supplier['bills'][number]; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [paidOn, setPaidOn] = useState<string | null>(today())
  const [paid, setPaid] = useState<number | null>(bill.free)
  const [catchUp, setCatchUp] = useState(true)
  const input = { clientId, partnerId: supplier.partnerId, entryId: bill.entryId, paidOn: paidOn ?? today(), paid: paid || undefined, catchUp }
  const { data: q, error } = api.industry.buildWithholdPreview.use(paidOn && paid ? input : false)
  const save = api.industry.buildWithhold.useMutation({ success: (r) => `${formatEuro(r.amount)} abgezogen`, onSuccess: onClose })
  return (
    <Dialog open size="sm" title={`Steuer von ${bill.doc1 ?? 'der Rechnung'} abziehen`} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="withhold" disabled={!q || Boolean(error)} busy={save.isPending}>Abziehen und buchen</Button></>}>
      <Form id="withhold" className="grid gap-4" onSubmit={() => save.mutate(input)}>
        <Field label="Betrag dieser Zahlung" hint="Bei einer Teilzahlung nur den Teil, mit dem Abzug"><MoneyInput value={paid} onChange={setPaid} /></Field>
        <Field label="Tag der Zahlung" hint="Er bestimmt den Monat der Anmeldung"><DateInput value={paidOn} onChange={setPaidOn} /></Field>
        {supplier.late > 0 && <Switch checked={catchUp} onChange={setCatchUp} label="Frühere Zahlungen nachholen" hint={`${formatEuro(supplier.late)} haben Sie in diesem Jahr ohne Abzug gezahlt. Schalten Sie das nur aus, wenn dieses Geld nicht für Bauleistungen war.`} />}
        {error ? <p className="text-bad">{error.message}</p> : q && (
          <Facts items={[
            ['Diese Zahlung', formatEuro(q.paid)],
            ...(q.owed ? [['Umsatzsteuer, die Sie selbst schulden (§ 13b UStG)', formatEuro(q.owed)] as [string, string]] : []),
            ...(q.late ? [['Frühere Zahlungen ohne Abzug', formatEuro(q.late)] as [string, string]] : []),
            ['Gegenleistung (§ 48 Abs. 3 EStG)', formatEuro(q.base)],
            ['An das Finanzamt', <strong key="tax">{formatEuro(q.amount)}</strong>],
            [`An ${supplier.name}`, formatEuro(q.rest)],
          ]} />
        )}
      </Form>
    </Dialog>
  )
}
