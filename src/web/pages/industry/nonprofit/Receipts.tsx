import { useState } from 'react'
import { FileText } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { donationKinds } from '~/core/industry/nonprofit/receipts.ts'
import { formatEuro } from '~/core/money.ts'
import { api, documentUrl, type Out } from '../../../api.ts'
import { useCan } from '../../../context.tsx'
import { Button, Callout, DateInput, Dialog, Facts, Field, Form, Preview, Sheet, Table, TextInput } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import type { Gift, Receipt } from './Donations.tsx'

/** One receipt for the chosen gifts of one person. */
export function GiveDialog({ gifts, feesDeductible, onClose, onDone }: { gifts: Gift[]; feesDeductible: boolean; onClose: () => void; onDone: () => void }) {
  const { clientId } = useRange()
  const [date, setDate] = useState<string | null>(today())
  const [wrong, setWrong] = useState<string | null>(null)
  const [done, setDone] = useState<Out<'industry', 'npGiveReceipt'> | null>(null)
  const give = api.industry.npGiveReceipt.useMutation({ onSuccess: setDone, onError: (e) => (setWrong(e.message), true) })
  if (done) return (
    <Dialog open size="lg" title={`Zuwendungsbestätigung ${done.nr}`} hint={`Für ${gifts[0]!.donor}. Bitte unterschreiben und verschicken, das Doppel liegt unter Dokumente.`} onClose={onDone} footer={<><Button icon={FileText} href={documentUrl(clientId, done.documentId)}>PDF öffnen</Button><Button look="primary" onClick={onDone}>Fertig</Button></>}>
      <Preview url={documentUrl(clientId, done.documentId)} mime="application/pdf" name={`Zuwendungsbestätigung ${done.nr}`} className="h-[62vh]!" />
    </Dialog>
  )
  return (
    <Dialog
      open title={gifts.length > 1 ? 'Sammelbestätigung ausstellen' : 'Bestätigung ausstellen'} hint={gifts[0]!.donor} onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="np-give" busy={give.isPending}>Ausstellen</Button></>}
    >
      {wrong && <div className="mb-3"><Callout tone="bad" title="So lässt sich keine Bestätigung ausstellen">{wrong}</Callout></div>}
      <Table
        rows={gifts} rowKey={(g) => g.id}
        columns={[{ key: 'date', label: 'Datum', type: 'date', width: 96 }, { key: 'donor', label: 'Zuwendender', wide: true }, { key: 'kind', label: 'Art', value: (g) => donationKinds[g.kind] }, { key: 'amount', label: 'Betrag', type: 'money', total: true }]}
      />
      <Form id="np-give" className="mt-4 max-w-56" onSubmit={() => (date ? give.mutate({ clientId, ids: gifts.map((g) => g.id), date }) : setWrong('Geben Sie das Datum der Bestätigung an.'))}>
        <Field label="Datum der Bestätigung"><DateInput value={date} onChange={setDate} /></Field>
      </Form>
      <p className="mt-3 text-sm text-muted">Der Text folgt den amtlichen Mustern des Bundesfinanzministeriums. Nach dem Ausstellen lässt sich die Zuwendung nicht mehr ändern, die Bestätigung aber zurückziehen.{feesDeductible && ' Mitgliedsbeiträge sind enthalten, wenn Sie sie gewählt haben.'}</p>
    </Dialog>
  )
}

/** Receipts for everything open of a year. */
export function GiveAllDialog({ year, count, onClose }: { year: number; count: number; onClose: () => void }) {
  const { clientId } = useRange()
  const [date, setDate] = useState<string | null>(today())
  const [done, setDone] = useState<Out<'industry', 'npGiveAll'> | null>(null)
  const give = api.industry.npGiveAll.useMutation({ onSuccess: setDone })
  if (done) return (
    <Dialog open title={done.given.length === 1 ? 'Eine Bestätigung ausgestellt' : `${done.given.length} Bestätigungen ausgestellt`} hint={done.given.length ? 'Sie stehen unter „Bestätigungen“ und als PDF unter Dokumente.' : undefined} onClose={onClose} footer={<Button look="primary" onClick={onClose}>Fertig</Button>}>
      {done.given.length > 0 && <Table rows={done.given} rowKey={(g) => g.nr} columns={[{ key: 'nr', label: 'Nummer', width: 110 }, { key: 'donor', label: 'Zuwendender' }]} />}
      {done.skipped.length > 0 && <div className="mt-4"><h3 className="font-semibold mb-2">Nicht ausgestellt</h3><Table rows={done.skipped} rowKey={(g) => `${g.donor}${g.reason}`} columns={[{ key: 'donor', label: 'Zuwendender' }, { key: 'reason', label: 'Grund' }]} /></div>}
    </Dialog>
  )
  return (
    <Dialog
      open size="sm" title={`Alle Zuwendungen ${year} bestätigen`} onClose={onClose}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="np-give-all" disabled={!date} busy={give.isPending}>Bestätigungen ausstellen</Button></>}
    >
      <Form id="np-give-all" onSubmit={() => date && give.mutate({ clientId, year, date })}>
        <Field label="Datum der Bestätigungen"><DateInput value={date} onChange={setDate} /></Field>
        <p className="mt-3 text-muted">{count === 1 ? 'Eine Zuwendung hat' : `${count} Zuwendungen haben`} noch keine Bestätigung. Jede Person bekommt eine über alle Geldzuwendungen des Jahres, Sachspenden bekommen je eine eigene.</p>
      </Form>
    </Dialog>
  )
}

export function ReceiptSheet({ receipt: r, kind, onClose }: { receipt: Receipt; kind: string; onClose: () => void }) {
  const { clientId } = useRange()
  const mayWrite = useCan('rewe:write')
  const [cancelling, setCancelling] = useState(false)
  const [reason, setReason] = useState('')
  const cancel = api.industry.npCancelReceipt.useMutation({ success: 'Bestätigung zurückgezogen', onSuccess: onClose })
  return (
    <Sheet
      open size="lg" title={`Zuwendungsbestätigung ${r.nr}`} hint={r.donor} onClose={onClose}
      footer={<>{mayWrite && !r.cancelledAt && <Button look="danger" className="mr-auto" onClick={() => setCancelling(true)}>Zurückziehen</Button>}{r.documentId && <Button icon={FileText} href={documentUrl(clientId, r.documentId)}>PDF öffnen</Button>}</>}
    >
      <div className="flex flex-col gap-4 h-full">
        {r.cancelledAt && <Callout tone="warn" title={`Zurückgezogen am ${formatDate(r.cancelledAt.slice(0, 10))}`}>{r.reason}</Callout>}
        <Facts columns={2} items={[['Art', kind], ['Betrag', formatEuro(r.amount)], ['Ausgestellt am', formatDate(r.date)]]} />
        {r.documentId ? <Preview url={documentUrl(clientId, r.documentId)} mime="application/pdf" name={`Zuwendungsbestätigung ${r.nr}`} className="flex-1" /> : <p className="text-muted">Das PDF wurde aus den Dokumenten entfernt.</p>}
      </div>
      {cancelling && (
        <Dialog
          open size="sm" title={`Bestätigung ${r.nr} zurückziehen?`} onClose={() => setCancelling(false)}
          footer={<><Button onClick={() => setCancelling(false)}>Abbrechen</Button><Button look="danger" type="submit" form="np-cancel" disabled={reason.trim().length < 3} busy={cancel.isPending}>Zurückziehen</Button></>}
        >
          <Form id="np-cancel" onSubmit={() => cancel.mutate({ clientId, id: r.id, reason })}>
            <Field label="Grund"><TextInput value={reason} onChange={setReason} /></Field>
            <p className="mt-3 text-muted">Fordern Sie das Original zurück, bevor Sie eine neue Bestätigung ausstellen. Die Nummer bleibt vergeben.</p>
          </Form>
        </Dialog>
      )}
    </Sheet>
  )
}
