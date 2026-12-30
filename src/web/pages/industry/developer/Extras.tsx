import { useState } from 'react'
import { formatDate, today } from '~/core/dates.ts'
import { securityFor } from '~/core/industry/developer/plan.ts'
import { formatEuro } from '~/core/money.ts'
import { api } from '../../../api.ts'
import { useCan, useClient } from '../../../context.tsx'
import { Button, Card, DateInput, Dialog, Field, Form, MoneyInput, Table, TextInput } from '../../../kit/index.ts'
import type { UnitRow } from './shared.tsx'

type Extra = UnitRow['extras'][number]
type Row = Extra & { at: number }

/** Changes of the price after the contract. */
export function Extras({ unit: u }: { unit: UnitRow }) {
  const mayWrite = useCan('rewe:write') && (!u.final || u.final.state === 'planned')
  const [editing, setEditing] = useState<Row | 'new' | null>(null)
  const more = u.total - u.price
  return (
    <Card flush title="Nachträge" actions={mayWrite && <Button onClick={() => setEditing('new')}>Nachtrag anlegen</Button>}>
      <Table<Row>
        rows={u.extras.map((e, at) => ({ ...e, at }))} rowKey={(e) => e.at} onRow={mayWrite ? setEditing : undefined}
        empty={<p className="px-4 py-6 text-muted text-center">Der Preis ist noch der aus dem Kaufvertrag.</p>}
        columns={[
          { key: 'text', label: 'Was sich geändert hat', sortable: false, render: (e) => <span className="block py-1.5">{e.text}<span className="block text-sm text-muted">{formatDate(e.date)}</span></span> },
          { key: 'amount', label: 'Betrag', type: 'money', total: u.extras.length > 1 },
        ]}
      />
      {more > 0 && u.consumer === 1 && (
        <p className="px-4 py-3 text-muted">
          {u.secured > securityFor(u.price, true, u.contractOn ?? today())
            ? `Die Nachträge machen mehr als 10 % des Preises aus. Der Käufer bekommt dafür weitere 5 % Sicherheit, zusammen ${formatEuro(u.secured)} (§ 650m Abs. 2 BGB).`
            : 'Bis 10 % Aufpreis bleibt die Sicherheit des Käufers gleich (§ 650m Abs. 2 BGB).'}
        </p>
      )}
      {editing && <ExtraForm unit={u} row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}

function ExtraForm({ unit: u, row, onClose }: { unit: UnitRow; row: Row | null; onClose: () => void }) {
  const { id: clientId } = useClient()
  const [text, setText] = useState(row?.text ?? '')
  const [date, setDate] = useState<string | null>(row?.date ?? today())
  const [amount, setAmount] = useState<number | null>(row?.amount ?? null)
  const save = api.industry.devSaveExtras.useMutation({ success: row ? 'Nachträge gespeichert' : 'Nachtrag gespeichert', onSuccess: () => onClose() })
  const others = u.extras.filter((_, i) => i !== row?.at)
  return (
    <Dialog
      open title={row ? 'Nachtrag ändern' : 'Nachtrag anlegen'} hint={`${u.nr} ${u.name}`} onClose={onClose}
      footer={<>{row && <Button look="danger" className="mr-auto" onClick={() => save.mutate({ clientId, unitId: u.id, extras: others })}>Löschen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="extra" disabled={!text.trim() || !date || !amount} busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="extra" className="grid gap-4" onSubmit={() => save.mutate({ clientId, unitId: u.id, extras: [...others, { date: date!, text, amount: amount! }] })}>
        <Field label="Was sich geändert hat"><TextInput value={text} placeholder="Zum Beispiel Parkett statt Teppich" onChange={setText} /></Field>
        <Field label="Vereinbart am"><DateInput value={date} onChange={setDate} /></Field>
        <Field label="Betrag" hint="Mit Minus, wenn der Preis sinkt"><MoneyInput value={amount} onChange={setAmount} /></Field>
        <p className="text-muted">Berechnete Raten bleiben, wie sie sind. Die nächste Rate holt den Anteil für fertige Abschnitte nach.</p>
      </Form>
    </Dialog>
  )
}
