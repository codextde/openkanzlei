import { Check, Download, Send, X } from 'lucide-react'
import { useState } from 'react'
import { type RecallKind, recallKind, recallReasons, reversalUntil } from '~/core/bank/recall.ts'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, confirm, Dialog, Field, Form, Money, Segmented, Select, Table } from '../../kit/index.ts'

type Sent = Out<'bank', 'run'>['payments'][number]
type Recall = Out<'bank', 'run'>['recalls'][number]
const names: Record<RecallKind, string> = { recall: 'Rückruf', reversal: 'Storno' }

/** Debits of a file the bank can still take back today, and how. */
export const recallable = (list: Sent[], kind: RecallKind) => list.filter((p) => p.kind === 'debit' && !p.recalled && !p.returnedOn && recallKind(p.date, today()) === kind && (kind === 'recall' ? p.status === 'exported' : today() <= reversalUntil(p.date)))

export function RecallDialog({ payments, onClose }: { payments: Sent[]; onClose: () => void }) {
  const client = useClient()
  const kinds = (['recall', 'reversal'] as const).filter((k) => recallable(payments, k).length > 0)
  const [kind, setKind] = useState<RecallKind>(kinds[0]!)
  const rows = recallable(payments, kind)
  const [selected, setSelected] = useState(new Set<string | number>())
  const [reason, setReason] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const make = api.bank.recall.useMutation({ success: (r) => (r.waiting ? 'Das Storno wartet auf die Freigabe durch eine zweite Person.' : r.ids.length === 1 ? 'Die Datei für die Bank ist erstellt.' : `${r.ids.length} Dateien für die Bank sind erstellt.`), onSuccess: onClose, onError: (e) => setError(e.message) })
  const chosen = rows.filter((p) => selected.has(p.id))
  return (
    <Dialog open onClose={onClose} title="Lastschriften zurückholen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="recall" disabled={chosen.length === 0 || !reason} busy={make.isPending}>Datei erstellen</Button></>}>
      <Form id="recall" className="grid gap-4" onSubmit={() => (setError(null), make.mutate({ clientId: client.id, ids: chosen.map((p) => p.id), kind, reason }))}>
        {kinds.length > 1 && <Segmented label="Art" value={kind} onChange={(k) => (setKind(k), setSelected(new Set()), setReason(''))} items={[{ value: 'recall', label: 'Noch nicht fällig' }, { value: 'reversal', label: 'Schon eingezogen' }]} />}
        <p className="text-muted">{kind === 'recall' ? 'Der Rückruf bittet die Bank, die Lastschrift nicht einzuziehen. Ob sie das noch kann, sagt sie Ihnen.' : 'Mit dem Storno zahlt die Bank dem Kunden den vollen Betrag zurück. Das geht bis fünf Banktage nach der Fälligkeit.'}</p>
        <Table rows={rows} rowKey={(p) => p.id} height={320} selection={{ selected, onChange: setSelected }} columns={[
          { key: 'name', label: 'Zahler', render: (p) => <div className="py-1 min-w-0 max-w-[22ch] md:max-w-[36ch]"><div className="truncate">{p.name}</div><div className="truncate text-sm text-muted">fällig {formatDate(p.date)}{p.text && `, ${p.text}`}</div></div> },
          { key: 'amount', label: 'Betrag', type: 'money', width: 110, render: (p) => <Money cents={p.amount} /> },
        ]} />
        <Field label="Grund" error={error}><Select value={reason} onChange={setReason} options={[{ value: '', label: 'Bitte wählen' }, ...Object.entries(recallReasons[kind]).map(([value, label]) => ({ value, label: label as string }))]} /></Field>
        {chosen.length > 0 && <p className="font-medium">{chosen.length === 1 ? 'Eine Lastschrift' : `${chosen.length} Lastschriften`} über {formatEuro(sum(chosen.map((p) => p.amount)))}</p>}
      </Form>
    </Dialog>
  )
}

/** The files that take debits back, and what the bank answered. */
export function RecallList({ list }: { list: Recall[] }) {
  const client = useClient()
  const mayCommit = useCan('bank:commit')
  const { data: banks } = api.bank.ebics.use({ clientId: client.id })
  const send = api.bank.sendRecall.useMutation({ success: (text) => text })
  const close = api.bank.recallDone.useMutation({ success: 'Der Stand ist gespeichert.' })
  const approve = api.bank.approveRecall.useMutation({ success: 'Das Storno ist freigegeben, die Datei für die Bank ist erstellt.' })
  const answer = async (r: Recall, done: boolean) => {
    const text = !done ? 'Die Lastschriften bleiben, wie sie sind. Sie lassen sich noch einmal zurückholen.' : r.kind === 'recall' ? 'Die Lastschriften kommen zurück in die Zahlungsliste und die Rechnungen bleiben offen.' : 'Gebucht wird das Storno mit dem Kontoauszug. Steht es dort, brauchen Sie diesen Schritt nicht.'
    if (await confirm({ title: done ? `${names[r.kind]} ausgeführt?` : 'Nicht ausgeführt?', text, action: 'Speichern' })) close.mutate({ clientId: client.id, id: r.id, done })
  }
  const about = (r: Recall) => `${r.count === 1 ? 'Eine Lastschrift' : `${r.count} Lastschriften`} über ${formatEuro(r.amount)}`
  const release = async (r: Recall) => (await confirm({ title: 'Storno freigeben?', text: `${about(r)}. Das Geld geht an die Zahler zurück, sobald die Bank die Datei hat.`, action: 'Freigeben' })) && approve.mutate({ clientId: client.id, id: r.id })
  const drop = async (r: Recall) => (await confirm({ title: 'Storno verwerfen?', text: 'Es ist noch nichts bei der Bank. Die Lastschriften bleiben, wie sie sind.', action: 'Verwerfen' })) && close.mutate({ clientId: client.id, id: r.id, done: false })
  const transmit = async (r: Recall, bank: NonNullable<typeof banks>[number]) =>
    (await confirm({ title: `${names[r.kind]} an ${bank.bankName} senden?`, text: `${about(r)}. ${bank.transport ? 'Danach geben Sie den Auftrag in der App oder im Portal der Bank frei.' : 'Der Auftrag wird mit der elektronischen Unterschrift gleich freigegeben.'}`, action: 'Senden' })) && send.mutate({ clientId: client.id, id: r.id, ebicsId: bank.id })
  return (
    <section className="grid gap-3">
      <h3 className="font-semibold">Zurückgeholt</h3>
      {list.map((r) => (
        <Callout key={r.id} title={<span className="flex flex-wrap items-center gap-2">{names[r.kind]} über {formatEuro(r.amount)}<Badge tone={r.state === 'done' ? 'good' : r.state === 'refused' ? 'bad' : r.state === 'waiting' ? 'warn' : 'accent'}>{r.state === 'done' ? 'ausgeführt' : r.state === 'refused' ? (r.documentId ? 'nicht ausgeführt' : 'verworfen') : r.state === 'waiting' ? 'wartet auf Freigabe' : r.sentAt ? 'bei der Bank' : 'erstellt'}</Badge></span>}
          actions={<>
            {r.documentId && <Button size="sm" icon={Download} href={fileUrl(`bank/${client.id}/recalls/${r.id}/file`)}>Datei</Button>}
            {mayCommit && r.state === 'waiting' && <>{!r.mine && <Button size="sm" icon={Check} busy={approve.isPending} onClick={() => void release(r)}>Freigeben</Button>}<Button size="sm" icon={X} onClick={() => void drop(r)}>Verwerfen</Button></>}
            {mayCommit && r.state === 'open' && !r.sentAt && banks?.filter((b) => b.state === 'ready').map((b) => <Button key={b.id} size="sm" icon={Send} busy={send.isPending} onClick={() => void transmit(r, b)}>An {b.bankName} senden</Button>)}
            {mayCommit && r.state === 'open' && <><Button size="sm" icon={Check} onClick={() => void answer(r, true)}>Ausgeführt</Button><Button size="sm" icon={X} onClick={() => void answer(r, false)}>Nicht ausgeführt</Button></>}
          </>}>
          {r.count === 1 ? 'Eine Lastschrift' : `${r.count} Lastschriften`}, Grund: {r.reasonText}, {formatDate(r.createdAt.slice(0, 10))}, {r.messageId}{r.state === 'waiting' && r.mine && '. Freigeben muss es eine zweite Person.'}
        </Callout>
      ))}
    </section>
  )
}
