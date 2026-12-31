import { Download, FileText, Send, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { formatIban } from '~/core/checks.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Facts, Money, Sheet, Spinner, Table } from '../../kit/index.ts'
import { RecallDialog, RecallList, recallable } from './Recalls.tsx'
import { inCurrency, moment, type Run, runName, State } from './parts.tsx'

type RunCore = Pick<Run, 'id' | 'documentId' | 'sentAt' | 'cancelledAt' | 'messageId' | 'count' | 'amount' | 'currency' | 'kind' | 'scheme' | 'readable'>

const RunState = ({ run }: { run: Run }) =>
  run.cancelledAt ? <Badge tone="bad">zurückgenommen</Badge> : run.paid === run.count ? <Badge tone="good">bezahlt</Badge> : run.paid > 0 ? <Badge tone="good">{run.paid} von {run.count} bezahlt</Badge> : run.sentAt ? <Badge tone="accent">bei der Bank</Badge> : <Badge>erstellt</Badge>

/** Download, accompanying list and, with EBICS, the way straight to the bank. */
export function RunActions({ run, primary }: { run: RunCore; primary?: boolean }) {
  const client = useClient()
  const mayCommit = useCan('bank:commit')
  const { data: banks } = api.bank.ebics.use({ clientId: client.id })
  const ready = banks?.filter((b) => b.state === 'ready') ?? []
  const send = api.bank.sendRun.useMutation({ success: (text) => text })
  return (
    <>
      {run.readable ? <Button look={primary && ready.length === 0 ? 'primary' : 'plain'} icon={Download} href={fileUrl(`bank/${client.id}/runs/${run.id}/file`)}>Datei herunterladen</Button> : <span className="text-sm text-muted self-center">Die Datei enthält Löhne. Herunterladen kann sie, wer das Recht für Lohn hat.</span>}
      <Button icon={FileText} href={fileUrl(`bank/${client.id}/runs/${run.id}/list`)}>Begleitzettel</Button>
      {mayCommit && !run.sentAt && !run.cancelledAt && ready.map((b) => (
        <Button key={b.id} look={primary ? 'primary' : 'plain'} icon={Send} busy={send.isPending} onClick={async () => (await confirm({ title: `An ${b.bankName} senden?`, text: `${run.count} ${runName(run)} über ${inCurrency(run.amount, run.currency)}. ${b.transport ? 'Danach geben Sie den Auftrag in der App oder im Portal der Bank frei.' : 'Der Auftrag wird mit der elektronischen Unterschrift gleich freigegeben.'}`, action: 'Senden' })) && send.mutate({ clientId: client.id, id: run.id, ebicsId: b.id })}>An {b.bankName} senden</Button>
      ))}
    </>
  )
}

export function RunsTab() {
  const client = useClient()
  const { data } = api.bank.runs.use({ clientId: client.id })
  const [open, setOpen] = useState<number | null>(null)
  const current = data?.find((r) => r.id === open)
  return (
    <>
      <Card flush className="overflow-hidden">
        <Table rows={data} rowKey={(r) => r.id} onRow={(r) => setOpen(r.id)} height="calc(100dvh - 200px)" empty={<Empty title="Noch keine Datei">Freigegebene Zahlungen werden in der Zahlungsliste zu einer Datei für die Bank.</Empty>} columns={[
          { key: 'createdAt', label: 'Erstellt', width: 150, wide: true, render: (r) => <span className="whitespace-nowrap">{moment(r.createdAt)}</span> },
          { key: 'messageId', label: 'Datei', render: (r) => <div className="py-1"><div>{runName(r)}</div><div className="text-sm text-muted">{r.messageId}</div></div> },
          { key: 'account', label: 'Konto', wide: true },
          { key: 'date', label: 'Termin', type: 'date', width: 100, wide: true },
          { key: 'count', label: 'Anzahl', type: 'number', width: 76, wide: true },
          { key: 'state', label: 'Status', width: 130, sortable: false, render: (r) => <RunState run={r} /> },
          { key: 'amount', label: 'Summe', type: 'money', width: 124, render: (r) => (r.currency === 'EUR' ? <Money cents={r.amount} /> : <span className="whitespace-nowrap tabular-nums">{inCurrency(r.amount, r.currency)}</span>) },
        ]} />
      </Card>
      {current && <RunSheet run={current} onClose={() => setOpen(null)} />}
    </>
  )
}

function RunSheet({ run, onClose }: { run: Run; onClose: () => void }) {
  const client = useClient()
  const mayCommit = useCan('bank:commit')
  const { data } = api.bank.run.use({ clientId: client.id, id: run.id })
  const [recalling, setRecalling] = useState(false)
  const mayRecall = mayCommit && data !== undefined && (['recall', 'reversal'] as const).some((k) => recallable(data.payments, k).length > 0)
  const cancel = api.bank.cancelRun.useMutation({ success: 'Die Zahlungen stehen wieder in der Zahlungsliste.' })
  const reopen = api.bank.reopen.useMutation({ success: 'Die Zahlung steht wieder in der Zahlungsliste.' })
  const back = async () => {
    const text = `${run.sentAt ? 'Die Datei ist schon bei der Bank. Bitte den Auftrag auch dort löschen, sonst wird trotzdem gezahlt. ' : 'Laden Sie die Datei danach nicht mehr bei der Bank hoch. '}Alle Zahlungen sind wieder offen und brauchen eine neue Freigabe.${run.transit ? ' Die Buchungen gegen Geldtransit werden zurückgenommen.' : ''}`
    if (await confirm({ title: 'Datei zurücknehmen?', text, action: 'Zurücknehmen', danger: true })) cancel.mutate({ clientId: client.id, id: run.id })
  }
  return (
    <Sheet open size="lg" onClose={onClose} title={`${runName(run)} zum ${formatDate(run.date)}`} hint={run.messageId}
      footer={<>{mayCommit && !run.cancelledAt && run.paid === 0 && <Button look="danger" className="mr-auto" onClick={() => void back()}>Zurücknehmen</Button>}<RunActions run={run} /></>}>
      <div className="grid gap-5">
        {run.cancelledAt && <Callout tone="bad" title="Zurückgenommen">{run.note}</Callout>}
        <Facts columns={2} items={[
          ['Konto', run.account], ['Summe', inCurrency(run.amount, run.currency)], ['Erstellt', `${moment(run.createdAt)}${run.byName ? `, ${run.byName}` : ''}`], ['Übertragen', run.sentAt && `${moment(run.sentAt)}${run.orderId ? `, Auftrag ${run.orderId}` : ''}`],
          ['Buchung auf dem Auszug', run.collective ? 'als eine Summe' : 'einzeln'], ['Gebucht', run.transit ? 'gegen Geldtransit' : 'mit dem Kontoauszug'],
        ]} />
        {mayRecall && <div><Button icon={Undo2} onClick={() => setRecalling(true)}>Zurückholen</Button></div>}
        {data && data.recalls.length > 0 && <RecallList list={data.recalls} />}
        {data?.wages && <Callout title={`Löhne und Abgaben: ${data.wages.count} ${data.wages.count === 1 ? 'Zahlung' : 'Zahlungen'} über ${formatEuro(data.wages.amount)}`}>Namen und einzelne Beträge sieht, wer das Recht für Lohn hat.</Callout>}
        {!data ? <Spinner /> : data.payments.length > 0 && (
          <Table rows={data.payments} rowKey={(p) => p.id} columns={[
            { key: 'name', label: 'Empfänger', render: (p) => <div className="py-1 min-w-0 max-w-[34ch]"><div className="truncate">{p.name}</div><div className="truncate text-sm text-muted">{p.abroad ? p.iban : formatIban(p.iban)}</div></div> },
            { key: 'text', label: 'Verwendungszweck', wide: true, render: (p) => <span className="line-clamp-2">{p.text}</span> },
            { key: 'status', label: '', width: 92, render: (p) => <State payment={p} /> },
            { key: 'amount', label: 'Betrag', type: 'money', width: 110, render: (p) => (p.currency === 'EUR' ? <Money cents={p.amount} /> : <span className="whitespace-nowrap tabular-nums">{inCurrency(p.amount, p.currency)}</span>) },
            { key: 'back', label: '', width: 104, sortable: false, render: (p) => mayCommit && p.status === 'exported' && run.count > 1 && <Button size="sm" look="quiet" onClick={async () => (await confirm({ title: `${p.name} nicht ausgeführt?`, text: 'Die Bank hat diese Zahlung abgelehnt oder zurückgegeben. Sie kommt zurück in die Zahlungsliste.', action: 'Zurück in die Liste' })) && reopen.mutate({ clientId: client.id, ids: [p.id] })}>Abgelehnt</Button> },
          ]} />
        )}
      </div>
      {recalling && data && <RecallDialog payments={data.payments} onClose={() => setRecalling(false)} />}
    </Sheet>
  )
}
