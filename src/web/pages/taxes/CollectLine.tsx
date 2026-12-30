import { useRef, useState } from 'react'
import { Camera, Pencil, Trash2 } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import { lineKind } from '~/server/modules/taxes/collectLines.ts'
import { api, ApiError, fileUrl, upload } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Badge, Button, confirm, DateInput, Dialog, DropZone, Field, Fields, Form, Money, MoneyInput, Select, Sheet, TextInput, toast } from '../../kit/index.ts'
import type { Collected, Line } from './Collect.tsx'

type Receipt = Line['receipts'][number]

/** One line with its receipts: take a photo first, amounts after. */
export function LineSheet({ current, line, locked, onClose }: { current: Collected; line: Line; locked: boolean; onClose: () => void }) {
  const client = useClient()
  const { purposes, hint } = lineKind(line.key)
  const target = { clientId: client.id, id: current.id }
  const [busy, setBusy] = useState(false)
  /** Receipts just sent, whose amounts are asked for one after the other. */
  const [editing, setEditing] = useState<(number | 'new')[]>([])
  const camera = useRef<HTMLInputElement>(null)
  const needed = api.taxes.setLine.useMutation({ onSuccess: (_, i) => !i.needed && onClose() })
  const remove = api.taxes.removeReceipt.useMutation({ success: 'Beleg zurückgenommen' })
  const send = async (files: File[]) => {
    if (!files.length) return
    setBusy(true)
    try {
      const { ids } = await upload<{ ids: number[] }>(`taxes/${client.id}/collect/${current.id}`, files, { key: line.key })
      if (purposes) setEditing(ids)
      else toast(ids.length === 1 ? 'Beleg gespeichert' : `${ids.length} Belege gespeichert`)
    } catch (error) {
      toast(error instanceof ApiError ? error.message : 'Das Senden hat nicht geklappt. Bitte noch einmal versuchen.', 'bad')
    } finally {
      setBusy(false)
    }
  }
  const askRemove = async (r: Receipt) => (await confirm({ title: 'Beleg zurücknehmen?', text: r.note ?? r.name ?? undefined, action: 'Zurücknehmen', danger: true })) && remove.mutate({ ...target, receiptId: r.id })
  const first = editing[0]
  const edited = first === 'new' ? null : line.receipts.find((r) => r.id === first)
  return (
    <Sheet open size="sm" title={line.title} hint={hint} onClose={onClose}>
      <div className="grid grid-cols-1 gap-4">
        {!locked && (
          <div className="grid grid-cols-1 gap-2">
            <Button look="primary" icon={Camera} busy={busy} className="hidden! pointer-coarse:inline-flex!" onClick={() => camera.current?.click()}>Beleg fotografieren</Button>
            <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => (void send([...(e.target.files ?? [])]), (e.target.value = ''))} />
            <DropZone compact busy={busy} accept="image/jpeg,image/png,application/pdf" onFiles={(files) => void send(files)}>Foto oder PDF auswählen</DropZone>
            {purposes && <Button look="quiet" onClick={() => setEditing(['new'])}>Betrag ohne Beleg eintragen</Button>}
          </div>
        )}
        {line.receipts.length > 0 && (
          <ul className="border border-line rounded-lg">
            {line.receipts.map((r) => (
              <li key={r.id} className="flex items-center gap-2 pl-3 pr-1.5 py-2 min-h-14 border-t border-line first:border-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-3">
                    {r.documentId ? <a className="truncate font-medium text-accent" href={fileUrl(`taxes/${client.id}/collect/${current.id}/files/${r.id}`)} target="_blank" rel="noreferrer">{r.note ?? r.name}</a> : <span className="truncate font-medium">{r.note ?? 'Ohne Beleg'}</span>}
                    <Money cents={r.amount} euro />
                  </div>
                  <div className="text-sm text-muted">{[formatDate(r.date), r.purpose && purposes?.[r.purpose], !r.documentId && 'ohne Beleg'].filter(Boolean).join(', ') || (purposes && !r.amount ? 'Betrag fehlt noch' : '')}</div>
                </div>
                {r.takenAt ? <Badge tone="good">übernommen</Badge> : !locked && (
                  <>
                    {purposes && <Button size="sm" look="quiet" icon={Pencil} className="pointer-coarse:size-10!" aria-label="Angaben ändern" onClick={() => setEditing([r.id])} />}
                    <Button size="sm" look="quiet" icon={Trash2} className="pointer-coarse:size-10!" aria-label="Beleg zurücknehmen" onClick={() => void askRemove(r)} />
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {!locked && line.receipts.length === 0 && (line.state === 'waived'
          ? <Button onClick={() => needed.mutate({ ...target, key: line.key, needed: true })}>Trifft doch zu</Button>
          : line.state !== 'here' && <Button onClick={() => needed.mutate({ ...target, key: line.key, needed: false })}>Trifft auf mich nicht zu</Button>)}
      </div>
      {first !== undefined && (first === 'new' || edited) && <ReceiptDialog key={first} current={current} line={line} receipt={edited ?? null} left={editing.length - 1} onClose={() => setEditing(editing.slice(1))} />}
    </Sheet>
  )
}

function ReceiptDialog({ current, line, receipt, left, onClose }: { current: Collected; line: Line; receipt: Receipt | null; left: number; onClose: () => void }) {
  const client = useClient()
  const kind = lineKind(line.key)
  const [v, setV] = useState({ purpose: receipt?.purpose ?? Object.keys(kind.purposes ?? {})[0] ?? null, date: receipt?.date ?? null, amount: receipt?.amount ?? null, part: receipt?.part ?? null, note: receipt?.note ?? '' })
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<typeof v>) => setV({ ...v, ...change })
  const save = api.taxes.saveReceipt.useMutation({ onSuccess: onClose, onError: (e) => (setError(e), true) })
  const at = (field: string) => (error?.field === field ? error.message : undefined)
  return (
    <Dialog open size="sm" title={receipt ? 'Was ist auf dem Beleg?' : 'Betrag ohne Beleg'} hint={left > 0 ? `Danach noch ${left}` : undefined} onClose={onClose}
      footer={<><Button onClick={onClose}>{receipt ? 'Später' : 'Abbrechen'}</Button><Button look="primary" type="submit" form="receipt" busy={save.isPending}>Speichern</Button></>}>
      <Form id="receipt" className="grid grid-cols-1 gap-3.5" onSubmit={() => (setError(null), save.mutate({ clientId: client.id, id: current.id, receiptId: receipt?.id, key: line.key, ...v }))}>
        {error && !error.field && <p className="text-bad">{error.message}</p>}
        <Field label="Betrag" error={at('amount')}><MoneyInput autoFocus value={v.amount} onChange={(amount) => set({ amount })} /></Field>
        {kind.part && <Field label={kind.part} error={at('part')}><MoneyInput value={v.part} onChange={(part) => set({ part })} /></Field>}
        {kind.purposes && <Field label="Wofür" error={at('purpose')}><Select value={v.purpose} onChange={(purpose) => set({ purpose })} options={kind.purposes} /></Field>}
        <Fields>
          <Field label={kind.note}><TextInput value={v.note} onChange={(note) => set({ note })} /></Field>
          <Field label="Bezahlt am" error={at('date')}><DateInput value={v.date} reference={`${current.year}-12-31`} onChange={(date) => set({ date })} /></Field>
        </Fields>
      </Form>
    </Dialog>
  )
}
