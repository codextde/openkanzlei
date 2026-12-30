import { useState } from 'react'
import { Link } from 'wouter'
import { BookCheck, MoreHorizontal, PauseCircle, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../api.ts'
import { useCan, useClient, usePeriod } from '../../context.tsx'
import { AccountInput, Badge, Button, Callout, Card, Dialog, Empty, Field, Fields, Form, Menu, Money, MoneyInput, Table, TaxKeyInput, TextArea, TextInput } from '../../kit/index.ts'
import { EntrySheet } from '../booking/EntrySheet.tsx'
import type { FileData, TabProps } from './AuditPage.tsx'
import { TwoLines } from './shared.tsx'

type Row = FileData['corrections'][number]
const states = { proposed: ['warn', 'Vorgeschlagen'], booked: ['good', 'Gebucht'], waived: ['plain', 'Nicht gebucht'] } as const

export function CorrectionsTab({ file, edit }: TabProps) {
  const client = useClient()
  const closed = usePeriod().year.status === 'closed'
  const mayBook = useCan('rewe:write') && !closed
  const [editing, setEditing] = useState<Partial<Row> | null>(null)
  const [waiving, setWaiving] = useState<Row | null>(null)
  const [entry, setEntry] = useState<number | null>(null)
  const settle = api.audit.settleCorrection.useMutation({ success: (_, i) => (i.action === 'book' ? 'Gebucht als Abschlussbuchung' : 'Wieder offen') })
  const remove = api.audit.removeCorrection.useMutation()
  const add = edit && <Button look="primary" icon={Plus} onClick={() => setEditing({})}>Korrektur</Button>
  const { passed, measure } = file
  return (
    <>
      {file.errors.length > 0 && (
        <Card flush title="Fehler aus der Datenanalyse">
          <Table rows={file.errors} rowKey={(e) => e.id} columns={[
            { key: 'title', label: 'Befund', render: (e) => <TwoLines top={e.title}>{e.note || e.reason}</TwoLines> },
            { key: 'amount', label: 'Betrag', type: 'money', width: 120, value: (e) => e.amount || null },
            ...(edit ? [{ key: 'fix', label: '', width: 130, render: (e: (typeof file.errors)[number]) => <Button size="sm" onClick={() => setEditing({ text: e.title.slice(0, 200), amount: e.amount || undefined })}>Korrigieren</Button> }] : []),
          ]} />
        </Card>
      )}
      <Card flush title={file.corrections.length > 0 && 'Korrekturen'} actions={file.corrections.length > 0 && add}>
        <Table rows={file.corrections} rowKey={(c) => c.id} empty={<Empty title="Keine Korrekturen" action={add}>Hier stehen Buchungen, die nach der Prüfung fehlen. Jede wird gebucht oder mit Grund zurückgestellt.</Empty>} columns={[
          { key: 'text', label: 'Korrektur', render: (c) => <TwoLines top={c.text}>{c.debit} {c.debitName} an {c.credit} {c.creditName}{c.reason ? `. Nicht gebucht: ${c.reason}` : ''}</TwoLines> },
          { key: 'amount', label: 'Betrag', type: 'money', width: 120 },
          { key: 'effect', label: 'Ergebnis', type: 'money', width: 120, wide: true, render: (c) => <Money cents={c.effect} signed /> },
          { key: 'state', label: 'Stand', width: 120, render: (c) => <Badge tone={states[c.state][0]}>{states[c.state][1]}</Badge> },
          { key: 'menu', label: '', width: 50, render: (c) => (c.state === 'booked' ? <Button look="quiet" size="sm" icon={BookCheck} aria-label="Buchung ansehen" onClick={() => setEntry(c.entryId)} /> : edit && (
            <Menu trigger={(p) => <Button look="quiet" size="sm" icon={MoreHorizontal} aria-label="Aktionen" {...p} />} items={[
              c.state === 'proposed' && mayBook && { label: 'Buchen', icon: BookCheck, onSelect: () => settle.mutate({ clientId: client.id, id: c.id, action: 'book' }) },
              c.state === 'proposed' ? { label: 'Nicht buchen', icon: PauseCircle, onSelect: () => setWaiving(c) } : { label: 'Wieder öffnen', icon: RotateCcw, onSelect: () => settle.mutate({ clientId: client.id, id: c.id, action: 'reopen' }) },
              { label: 'Ändern', icon: Pencil, onSelect: () => setEditing(c) },
              { label: 'Löschen', icon: Trash2, danger: true, onSelect: () => remove.mutate({ clientId: client.id, id: c.id }) },
            ]} />
          )) },
        ]} />
      </Card>
      {edit && closed && file.corrections.some((c) => c.state === 'proposed') && <Callout>Das Jahr ist abgeschlossen. Zum Buchen muss es unter <Link href="/abschluss/schliessen" className="text-accent hover:underline">Jahr abschließen</Link> wieder geöffnet werden.</Callout>}
      {passed.gross > 0 && (
        <Callout tone={passed.gross < measure.total ? 'accent' : 'bad'} title={`Nicht gebuchte Korrekturen: ${formatEuro(passed.sum)} im Ergebnis`}>
          {passed.gross < measure.total ? `Ohne Verrechnung sind es ${formatEuro(passed.gross)}. Das bleibt unter der Wesentlichkeit von ${formatEuro(measure.total)}.` : `Ohne Verrechnung sind es ${formatEuro(passed.gross)}, mehr als die Wesentlichkeit von ${formatEuro(measure.total)}. So lässt sich der Abschluss nicht bestätigen.`}
        </Callout>
      )}
      {editing && <CorrectionDialog fileId={file.id} row={editing} onClose={() => setEditing(null)} />}
      {waiving && <WaiveDialog row={waiving} trivial={Math.abs(waiving.effect) <= measure.trivial} onClose={() => setWaiving(null)} />}
      {entry !== null && <EntrySheet id={entry} onClose={() => setEntry(null)} />}
    </>
  )
}

function CorrectionDialog({ fileId, row, onClose }: { fileId: number; row: Partial<Row>; onClose: () => void }) {
  const client = useClient()
  const [draft, setDraft] = useState({ text: row.text ?? '', debit: row.debit ?? '', credit: row.credit ?? '', taxKey: row.taxKey ?? '', amount: (row.amount ?? null) as number | null })
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const save = api.audit.saveCorrection.useMutation({ onSuccess: onClose, onError: (e) => (setError(e), true) })
  const set = (change: Partial<typeof draft>) => (setDraft({ ...draft, ...change }), setError(null))
  const ready = draft.text.trim() && draft.debit && draft.credit && draft.amount
  const fault = (...fields: string[]) => (error?.field && fields.includes(error.field) ? error.message : undefined)
  const known = ['debit', 'account', 'credit', 'contra', 'taxKey', 'amount'].includes(error?.field ?? '')
  return (
    <Dialog open onClose={onClose} title={row.id ? 'Korrektur ändern' : 'Neue Korrektur'} hint="Wird mit dem letzten Tag des Jahres als Abschlussbuchung vorgeschlagen" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="correction" disabled={!ready} busy={save.isPending}>Speichern</Button></>}>
      <Form id="correction" className="grid gap-3.5" onSubmit={() => ready && save.mutate({ clientId: client.id, fileId, id: row.id, text: draft.text, debit: draft.debit, credit: draft.credit, taxKey: draft.taxKey || null, amount: draft.amount! })}>
        <Field label="Was wird berichtigt?"><TextInput autoFocus maxLength={200} value={draft.text} onChange={(text) => set({ text })} /></Field>
        <Fields><Field label="Soll" error={fault('debit', 'account')}><AccountInput value={draft.debit} onChange={(debit) => set({ debit })} /></Field><Field label="Haben" error={fault('credit', 'contra')}><AccountInput value={draft.credit} onChange={(credit) => set({ credit })} /></Field></Fields>
        <Fields><Field label="Betrag" error={fault('amount')}><MoneyInput value={draft.amount} onChange={(amount) => set({ amount })} /></Field><Field label="Steuerschlüssel" error={fault('taxKey')} hint="Leer: ohne Umsatzsteuer"><TaxKeyInput placeholder="Ohne Steuer" value={draft.taxKey} onChange={(taxKey) => set({ taxKey })} /></Field></Fields>
        {error && !known && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}
function WaiveDialog({ row, trivial, onClose }: { row: Row; trivial: boolean; onClose: () => void }) {
  const client = useClient()
  const [reason, setReason] = useState(trivial ? 'Unter der Grenze für unbeachtliche Fehler' : '')
  const settle = api.audit.settleCorrection.useMutation({ onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title="Korrektur nicht buchen" hint={row.text} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="waive" disabled={!reason.trim()} busy={settle.isPending}>Zurückstellen</Button></>}>
      <Form id="waive" onSubmit={() => reason.trim() && settle.mutate({ clientId: client.id, id: row.id, action: 'waive', reason })}><Field label="Grund"><TextArea rows={3} autoFocus value={reason} onChange={setReason} /></Field></Form>
    </Dialog>
  )
}
