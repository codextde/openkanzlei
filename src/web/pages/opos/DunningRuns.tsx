import { FileText, Mail, Undo2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, documentUrl, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, Empty, Money, Sheet, Spinner, Table, toast } from '../../kit/index.ts'
import { levelNames } from './parts.tsx'

type Run = Out<'opos', 'runs'>[number]

export function DunningRuns({ runs, current, onOpen }: { runs: Run[] | undefined; current: number | null; onOpen: (id: number | null) => void }) {
  return (
    <>
      <Card flush className="overflow-hidden">
        <Table rows={runs} rowKey={(r) => r.id} current={current} onRow={(r) => onOpen(r.id)} rowClass={(r) => (r.cancelledAt ? 'text-faint' : undefined)} empty={<Empty title="Noch kein Mahnlauf">Jeder Lauf steht hier mit seinen Briefen.</Empty>} columns={[
          { key: 'date', label: 'Datum', type: 'date', width: 110 },
          { key: 'letters', label: 'Briefe', type: 'number', width: 80 },
          { key: 'state', label: 'Stand', render: (r) => (r.cancelledAt ? <Badge>zurückgenommen</Badge> : r.sent === r.letters ? <Badge tone="good">per E-Mail verschickt</Badge> : r.sent > 0 ? <Badge tone="warn">{r.sent} per E-Mail verschickt</Badge> : <Badge>als Brief</Badge>) },
          { key: 'createdBy', label: 'Von', wide: true },
          { key: 'open', label: 'Angemahnt', type: 'money', width: 130 },
          { key: 'extra', label: 'Zinsen und Gebühren', type: 'money', width: 160, wide: true, render: (r) => <Money cents={r.extra} blankZero /> },
        ]} />
      </Card>
      {current !== null && <RunSheet id={current} onClose={() => onOpen(null)} />}
    </>
  )
}

function RunSheet({ id, onClose }: { id: number; onClose: () => void }) {
  const client = useClient()
  const mayDun = useCan('bank:write')
  const run = api.opos.run.use({ clientId: client.id, id }, { keepPrevious: false }).data
  const info = api.opos.settings.use({ clientId: client.id }).data
  const cancel = api.opos.cancelRun.useMutation({ success: 'Der Mahnlauf ist zurückgenommen.', onSuccess: onClose })
  const send = api.opos.sendRun.useMutation({ onSuccess: (r) => (r.failed.length ? toast(`${r.sent} verschickt. Nicht verschickt: ${r.failed.map((f) => `${f.name} (${f.error})`).join(', ')}`, 'bad') : toast(r.sent === 1 ? 'Eine E-Mail ist verschickt.' : `${r.sent} E-Mails sind verschickt.`)) })
  if (!run) return <Sheet open onClose={onClose} title="Mahnlauf"><Spinner /></Sheet>
  const ready = run.list.filter((l) => l.email && !l.sentAt)
  const takeBack = async () => {
    const mailed = run.list.filter((l) => l.sentAt).length
    if (await confirm({ title: 'Mahnlauf zurücknehmen?', text: `Die Posten gehen auf ihre vorherige Mahnstufe zurück. Die Briefe bleiben abgelegt.${mailed ? ` ${mailed} davon ${mailed === 1 ? 'ist' : 'sind'} schon per E-Mail verschickt.` : ''}`, action: 'Zurücknehmen', danger: true })) cancel.mutate({ clientId: client.id, id })
  }
  return (
    <Sheet open onClose={onClose} size="lg" title={`Mahnlauf vom ${formatDate(run.date)}`} hint={run.cancelledAt ? 'Zurückgenommen' : `${run.letters} ${run.letters === 1 ? 'Brief' : 'Briefe'} über ${formatEuro(run.open + run.extra)}`}
      footer={!run.cancelledAt && <>
        {mayDun && <Button look="quiet" icon={Undo2} busy={cancel.isPending} onClick={() => void takeBack()}>Zurücknehmen</Button>}
        <Button icon={FileText} href={fileUrl(`opos/${client.id}/runs/${id}/letters.pdf`)}>Alle Briefe als eine PDF</Button>
        {mayDun && info?.mailReady && ready.length > 0 && <Button look="primary" icon={Mail} busy={send.isPending} onClick={() => send.mutate({ clientId: client.id, id, letterIds: ready.map((l) => l.id) })}>{ready.length === 1 ? 'Eine E-Mail senden' : `${ready.length} E-Mails senden`}</Button>}
      </>}>
      <div className="grid gap-4">
        {info && !info.mailReady && !run.cancelledAt && <Callout title="Versand per Post">Für den Versand per E-Mail fehlt noch der Postausgang (Verwaltung, E-Mail). Bis dahin die Briefe als eine PDF drucken, sie passen in Fensterumschläge.</Callout>}
        <Table rows={run.list} rowKey={(l) => l.id} columns={[
          { key: 'name', label: 'Kunde' }, { key: 'level', label: 'Stufe', width: 130, render: (l) => levelNames[l.level] },
          { key: 'total', label: 'Zu zahlen', type: 'money', width: 116, value: (l) => l.open + l.interest + l.fee + l.flatFee, total: true },
          { key: 'sentAt', label: 'Versand', wide: true, render: (l) => (l.sentAt ? <span title={l.sentTo ?? ''}>E-Mail {formatDate(l.sentAt.slice(0, 10))}</span> : <span className="text-muted">{l.email ? 'offen' : 'keine E-Mail-Adresse'}</span>) },
          { key: 'file', label: '', width: 90, sortable: false, render: (l) => l.documentId && <Button size="sm" look="quiet" icon={FileText} href={documentUrl(client.id, l.documentId)}>Brief</Button> },
        ]} />
      </div>
    </Sheet>
  )
}
