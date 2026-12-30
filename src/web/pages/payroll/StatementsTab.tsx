import { useState } from 'react'
import { FileCheck2, FileText } from 'lucide-react'
import { formatDate, formatMonth } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, Empty, Money, Spinner, Stat, Stats, Table } from '../../kit/index.ts'
import { file, PaidButton, plural, SubmittedDialog, usePayPlace } from './parts.tsx'

type Statement = Out<'payroll', 'statements'>['list'][number]

export function StatementsTab({ month }: { month: string }) {
  const client = useClient()
  const maySubmit = useCan('lohn:commit')
  const { data, error } = api.payroll.statements.use({ clientId: client.id, month })
  const [ticking, setTicking] = useState<Statement | null>(null)
  const submit = api.payroll.submitStatement.useMutation({ success: 'Als abgegeben vermerkt', onSuccess: () => setTicking(null) })
  const place = usePayPlace()
  const pay = api.payroll.payStatements.useMutation({ success: (r) => `${plural(r.added, 'Zahlung', 'Zahlungen')} ${place.handed}` })
  if (error && !data) return <Callout tone="plain">{error.message}</Callout>
  if (!data) return <Spinner />
  if (data.list.length === 0) return <Card><Empty icon={FileCheck2} title="Keine Beiträge">{`Im ${formatMonth(month)} ist niemand sozialversichert beschäftigt.`}</Empty></Card>
  const total = data.list.reduce((n, s) => n + s.total, 0)
  const payable = data.payments.filter((p) => !p.done && !p.other)
  const pensions = data.list.filter((s) => s.payer)
  const dates = pensions.length === data.list.length ? pensions[0]!.dates : data.dates
  return (
    <>
      <Stats>
        <Stat label="Abgeben bis" value={formatDate(dates.due)} delta={`liegt am ${formatDate(dates.arrives)} um 0 Uhr vor`} />
        <Stat label="Fällig" value={formatDate(dates.pay)} /><Stat label="Beiträge zusammen" value={<Money cents={total} euro />} delta={data.final ? 'endgültig' : data.basis === 'previous' ? 'wie im Vormonat' : 'voraussichtlich'} />
      </Stats>
      {pensions.length > 0 && !data.payerNumber && <Callout tone="warn" actions={<Button size="sm" href="/lohn-einstellungen">Eintragen</Button>}>Für die Beiträge aus Betriebsrenten fehlt die Zahlstellennummer.</Callout>}
      {!data.companyNumber && pensions.length < data.list.length && <Callout tone="warn" actions={<Button size="sm" href="/lohn-einstellungen">Eintragen</Button>}>Die Betriebsnummer des Mandanten fehlt noch.</Callout>}
      {!data.final && <p className="text-muted">{`${formatMonth(month)} ist noch nicht festgeschrieben. Der Nachweis geht mit den voraussichtlichen Beiträgen hinaus, ein Unterschied kommt in den nächsten.`}</p>}
      <div className="flex flex-wrap items-center gap-2 no-print">
        <Button icon={FileText} href={file(client.id, `statements?month=${month}`)}>Blatt zum Eingeben</Button>
        {maySubmit && payable.length > 0 && (data.final || !place.cash) && <Button busy={pay.isPending} onClick={() => pay.mutate({ clientId: client.id, month })}>{place.button}&nbsp;<Money cents={payable.reduce((n, p) => n + p.amount, 0)} euro /></Button>}
        {maySubmit && payable.length > 0 && <PaidButton month={month} runId={null} refs={payable.map((p) => p.ref)} />}
        {payable.length === 0 && <span className="text-muted">Zahlungen sind übergeben oder werden eingezogen.</span>}
      </div>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        {data.list.map((s) => (
          <Card key={s.insurer} flush title={<span className="flex items-center gap-2">{s.name}{s.submittedAt ? <Badge tone="good">{`abgegeben ${formatDate(s.submittedAt)}`}</Badge> : <Badge tone="warn">offen</Badge>}</span>} actions={maySubmit && !s.submittedAt && s.insurer !== '' && <Button size="sm" onClick={() => setTicking(s)}>Abgegeben</Button>}>
            <Table rows={s.groups} rowKey={(g) => g.code} columns={[{ key: 'code', label: 'Gruppe', width: 70, sortable: false }, { key: 'label', label: 'Beitrag', sortable: false }, { key: 'amount', label: 'Betrag', type: 'money', width: 120, sortable: false, total: <Money cents={s.total} /> }]} />
            {(s.payer || s.carried !== 0 || s.open !== 0 || s.ticket) && (
              <div className="px-4 py-2 text-sm text-muted flex flex-col gap-0.5">
                {s.payer && <span>{`Beiträge aus Betriebsrenten: abgeben bis ${formatDate(s.dates.due)}, fällig ${formatDate(s.dates.pay)}`}</span>}
                {s.carried !== 0 && <span>Darin <Money cents={s.carried} euro signed /> Unterschied aus dem Vormonat</span>}
                {s.open !== 0 && <span>Endgültig <Money cents={s.open} euro signed />, kommt in den nächsten Nachweis</span>}
                {s.ticket && <span>Ticket {s.ticket}</span>}
              </div>
            )}
          </Card>
        ))}
      </div>
      {ticking && <SubmittedDialog title={ticking.name} text={<>Beitragsnachweis {formatMonth(month)} über <Money cents={ticking.total} euro />, eingegeben im SV-Meldeportal.</>} busy={submit.isPending} onClose={() => setTicking(null)} onSave={(v) => submit.mutate({ clientId: client.id, month, insurer: ticking.insurer, ...v })} />}
    </>
  )
}
