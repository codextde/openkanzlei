import { Undo2 } from 'lucide-react'
import { useState } from 'react'
import { formatIban } from '~/core/checks.ts'
import type { NextStep } from '~/core/bank/returns.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Card, confirm, downloadCsv, Empty, Facts, Field, Money, Output, Sheet, Spacer, Table, TextInput, Toolbar } from '../../kit/index.ts'

type Returns = Out<'bank', 'returns'>
type Row = Returns['rows'][number]

const steps: Record<NextStep, string> = {
  again: 'Noch einmal einreichen', iban: 'IBAN erfragen und berichtigen', account: 'Neue Bankverbindung erfragen', mandate: 'Mandat prüfen oder neu einholen', ask: 'Nachfragen, woran es liegt', file: 'Angaben der Zahlung prüfen',
}
const kindOf = (r: Row) => `${r.debit ? 'Lastschrift' : 'Überweisung'} ${r.kind === 'reject' ? 'abgelehnt' : 'zurück'}`
const stateOf = (r: Row) => (r.againId ? 'neu eingezogen' : r.open ? 'offen' : 'erledigt')

/** Debits and transfers that came back or were refused: why, and what to do now. */
export function ReturnsTab({ data, onAgain }: { data: Returns | undefined; onAgain: () => void }) {
  const [open, setOpen] = useState<number | null>(null)
  const current = data?.rows.find((r) => r.id === open)
  const save = () => downloadCsv('Rueckgaben.csv', ['Datum', 'Art', 'Name', 'IBAN', 'Betrag', 'Gebühr', 'Grund', 'Code', 'Rechnungen', 'Verwendungszweck', 'Stand', 'Notiz'],
    data!.rows.map((r) => [formatDate(r.date), kindOf(r), r.name, r.iban, r.amount / 100, r.fee / 100, r.reasonText, r.reason, r.invoices.join(', '), r.text, stateOf(r), r.note]))
  return (
    <>
      {data && data.hidden > 0 && <p className="text-muted">{data.hidden === 1 ? 'Eine Rückgabe betrifft' : `${data.hidden} Rückgaben betreffen`} Löhne. Sehen kann sie, wer das Recht für Lohn hat.</p>}
      {data && data.rows.length > 0 && <Toolbar><span className="text-muted">Rückgaben erscheinen von selbst, sobald sie auf dem Kontoauszug oder im Protokoll der Bank stehen.</span><Spacer /><Output files={[{ label: 'CSV', onSelect: save }]} /></Toolbar>}
      <Card flush className="overflow-hidden">
        <Table rows={data?.rows} rowKey={(r) => r.id} onRow={(r) => setOpen(r.id)} height="calc(100dvh - 240px)" rowClass={(r) => (r.open ? undefined : 'text-muted')} empty={<Empty icon={Undo2} title="Nichts ist zurückgekommen">Gibt eine Bank eine Lastschrift oder Überweisung zurück, steht sie hier mit dem Grund und dem nächsten Schritt. Dafür genügt der Kontoauszug als CAMT oder MT940.</Empty>} columns={[
          { key: 'date', label: 'Datum', type: 'date', width: 96, wide: true },
          { key: 'name', label: 'Zahlung', render: (r) => <div className="py-1 min-w-0 max-w-[24ch] md:max-w-[34ch]"><div className="truncate">{r.name ?? 'Ohne Namen'}</div><div className="truncate text-sm text-muted">{kindOf(r)}<span className="md:hidden">, {formatDate(r.date)}</span></div><div className="md:hidden truncate text-sm">{r.reasonText}</div></div> },
          { key: 'reasonText', label: 'Grund', wide: true, render: (r) => <span>{r.reasonText}{r.reason && <span className="text-faint"> {r.reason}</span>}</span> },
          { key: 'step', label: 'Nächster Schritt', wide: true, sortable: false, render: (r) => r.open && steps[r.step] },
          { key: 'state', label: 'Stand', width: 128, wide: true, value: stateOf, render: (r) => <Badge tone={r.againId ? 'accent' : r.open ? 'warn' : 'good'}>{stateOf(r)}</Badge> },
          { key: 'amount', label: 'Betrag', type: 'money', width: 116, render: (r) => <Money cents={r.amount} signed /> },
        ]} />
      </Card>
      {current && <ReturnSheet key={current.id} row={current} onClose={() => setOpen(null)} onAgain={onAgain} />}
    </>
  )
}

function ReturnSheet({ row: r, onClose, onAgain }: { row: Row; onClose: () => void; onAgain: () => void }) {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const [note, setNote] = useState(r.note ?? '')
  const again = api.bank.returnAgain.useMutation({ success: 'Der neue Einzug steht in der Zahlungsliste.', onSuccess: onAgain })
  const done = api.bank.returnDone.useMutation({ success: (_, i) => (i.done ? 'Erledigt.' : 'Wieder offen.'), onSuccess: onClose })
  const isDebit = r.kind === 'return' && r.partnerId !== null
  const mayCollect = isDebit && r.booked && !r.mandateProblem && !r.againId
  return (
    <Sheet open onClose={onClose} title={r.name ?? 'Rückgabe'} hint={`${kindOf(r)} am ${formatDate(r.date)}`}
      footer={mayWrite && <>
        {r.open ? <Button look={mayCollect ? 'plain' : 'primary'} busy={done.isPending} onClick={() => done.mutate({ clientId: client.id, id: r.id, done: true, note })}>Erledigt</Button> : !r.againId && <Button onClick={() => done.mutate({ clientId: client.id, id: r.id, done: false })}>Wieder öffnen</Button>}
        {r.open && mayCollect && <Button look="primary" busy={again.isPending} onClick={async () => (await confirm({ title: 'Noch einmal einziehen?', text: `${formatEuro(Math.abs(r.amount) - r.fee)} von ${r.name}. Bitte vorher mit dem Zahler absprechen, sonst kommt auch dieser Einzug zurück und kostet wieder Gebühren.`, action: 'Einziehen' })) && again.mutate({ clientId: client.id, id: r.id })}>Erneut einziehen</Button>}
      </>}>
      <div className="grid gap-5">
        <Callout tone={r.open ? 'warn' : 'plain'} title={r.reasonText}>{r.open && `${steps[r.step]}.`}</Callout>
        <Facts items={[
          ['Betrag', formatEuro(r.amount)], ['davon Gebühr der Bank', r.fee > 0 && formatEuro(r.fee)], ['IBAN', r.iban && formatIban(r.iban)], ['Rechnungen', r.invoices.join(', ')], ['Verwendungszweck', r.text], ['Code der Bank', r.reason],
        ].filter((x) => x[1]) as [string, string][]} />
        {!r.booked && <Callout title="Noch nicht gebucht" actions={<Button size="sm" href="/bank">Zur Bank</Button>}>Buchen Sie zuerst den Umsatz auf dem Konto, dann ist die Rechnung wieder offen.</Callout>}
        {isDebit && r.mandateProblem && !r.againId && <Callout tone="warn" title="So geht kein neuer Einzug" actions={<Button size="sm" href="/zahlungen?ansicht=mandate">Mandate</Button>}>{r.mandateProblem}</Callout>}
        {r.kind === 'reject' && r.open && <p className="text-muted">Die Zahlung steht wieder in der Zahlungsliste. Berichtigen Sie sie dort und reichen Sie sie neu ein.</p>}
        {r.partnerId && <div><Button size="sm" href={`/adressen?art=debitoren&adresse=${r.partnerId}`}>Adresse öffnen</Button></div>}
        {mayWrite && r.open ? <Field label="Notiz" hint="Zum Beispiel, was mit dem Zahler besprochen ist"><TextInput value={note} onChange={setNote} maxLength={200} /></Field> : r.note && <p>{r.note}</p>}
      </div>
    </Sheet>
  )
}
