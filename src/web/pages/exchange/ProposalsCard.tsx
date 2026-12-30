import { useState } from 'react'
import { Check, X } from 'lucide-react'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Button, Callout, Card, DateInput, Dialog, Field, Fields, Form, MoneyInput, Table, TaxKeyInput, TextArea, TextInput } from '../../kit/index.ts'
import { count } from './shared.tsx'

type Proposal = Out<'exchange', 'proposals'>['rows'][number]

/** Postings of connected programs that wait for somebody to book them. */
export function ProposalsCard() {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const { data } = api.exchange.proposals.use({ clientId: client.id, status: 'open' })
  const [selected, setSelected] = useState<Set<string | number>>(new Set())
  const [editing, setEditing] = useState<Proposal | null>(null)
  const [rejecting, setRejecting] = useState(false)
  const book = api.exchange.bookProposals.useMutation({ success: (n) => `${count(n, 'Buchung', 'Buchungen')} im Journal`, onSuccess: () => setSelected(new Set()) })
  if (!data?.count) return null
  const chosen = data.rows.filter((r) => selected.has(r.id)).map((r) => r.id)
  const ids = chosen.length ? chosen : data.rows.map((r) => r.id)
  return (
    <Card flush title={`${count(data.count, 'Buchung wartet', 'Buchungen warten')}`} actions={mayWrite && <>{chosen.length > 0 && <Button icon={X} onClick={() => setRejecting(true)}>Ablehnen</Button>}<Button look="primary" icon={Check} busy={book.isPending} onClick={() => book.mutate({ clientId: client.id, ids })}>{chosen.length ? `${chosen.length} buchen` : ids.length < data.count ? `Erste ${ids.length} buchen` : 'Alle buchen'}</Button></>}>
      <p className="px-4 pb-3 text-muted">Diese Buchungen hat ein angebundenes Programm vorgeschlagen. Ein Klick auf die Zeile öffnet sie zum Ändern.</p>
      <Table rows={data.rows} rowKey={(r) => r.id} height={420} onRow={mayWrite ? setEditing : undefined} selection={mayWrite ? { selected, onChange: setSelected } : undefined} columns={[
        { key: 'date', label: 'Datum', type: 'date', width: 92, value: (r) => r.posting.date },
        { key: 'text', label: 'Buchung', render: (r) => <span className="block py-1"><span className="block">{r.posting.text || r.posting.number || 'Ohne Text'}</span><span className="block text-sm text-muted">{r.debitName || r.posting.debit} an {r.creditName || r.posting.credit}</span></span> },
        { key: 'number', label: 'Beleg', width: 110, wide: true, value: (r) => r.posting.number ?? '' },
        { key: 'source', label: 'Von', width: 130, wide: true },
        { key: 'amount', label: 'Betrag', type: 'money', width: 120, value: (r) => r.posting.amount },
      ]} />
      {editing && <EditDialog key={editing.id} row={editing} onClose={() => setEditing(null)} />}
      {rejecting && <RejectDialog ids={chosen} onClose={() => setRejecting(false)} onDone={() => (setRejecting(false), setSelected(new Set()))} />}
    </Card>
  )
}

function EditDialog({ row, onClose }: { row: Proposal; onClose: () => void }) {
  const client = useClient()
  const [draft, setDraft] = useState(row.posting)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const save = api.exchange.saveProposal.useMutation({ success: 'Geändert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const set = (change: Partial<typeof draft>) => (setDraft({ ...draft, ...change }), setError(null))
  const fault = (field: string) => (error?.field === field ? error.message : undefined)
  const known = ['date', 'debit', 'credit', 'taxKey', 'amount'].includes(error?.field ?? '')
  return (
    <Dialog open onClose={onClose} title="Vorschlag ändern" hint={`Von ${row.source}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="proposal" busy={save.isPending}>Speichern</Button></>}>
      <Form id="proposal" className="grid gap-3.5" onSubmit={() => save.mutate({ clientId: client.id, id: row.id, posting: draft })}>
        <Fields><Field label="Datum" error={fault('date')}><DateInput value={draft.date} onChange={(date) => date && set({ date })} /></Field><Field label="Betrag" error={fault('amount')}><MoneyInput value={draft.amount} onChange={(amount) => amount !== null && set({ amount })} /></Field></Fields>
        <Fields><Field label="Soll" error={fault('debit')}><AccountInput value={draft.debit} onChange={(debit) => set({ debit })} /></Field><Field label="Haben" error={fault('credit')}><AccountInput value={draft.credit} onChange={(credit) => set({ credit })} /></Field></Fields>
        <Fields><Field label="Steuerschlüssel" error={fault('taxKey')}><TaxKeyInput value={draft.taxKey ?? ''} onChange={(taxKey) => set({ taxKey: taxKey || undefined })} /></Field><Field label="Belegnummer"><TextInput maxLength={36} value={draft.number ?? ''} onChange={(number) => set({ number: number || undefined })} /></Field></Fields>
        <Field label="Text"><TextInput maxLength={60} value={draft.text ?? ''} onChange={(text) => set({ text: text || undefined })} /></Field>
        {error && !known && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}
function RejectDialog({ ids, onClose, onDone }: { ids: number[]; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const [reason, setReason] = useState('')
  const reject = api.exchange.rejectProposals.useMutation({ success: 'Abgelehnt', onSuccess: onDone })
  return (
    <Dialog open size="sm" onClose={onClose} title={`${count(ids.length, 'Vorschlag', 'Vorschläge')} ablehnen`} hint="Das andere Programm sieht den Grund" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="reject" disabled={reason.trim().length < 3} busy={reject.isPending}>Ablehnen</Button></>}>
      <Form id="reject" onSubmit={() => reason.trim().length >= 3 && reject.mutate({ clientId: client.id, ids, reason })}><Field label="Grund"><TextArea rows={3} autoFocus value={reason} onChange={setReason} /></Field></Form>
    </Dialog>
  )
}
