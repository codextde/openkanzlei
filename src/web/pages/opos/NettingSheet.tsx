import { useState } from 'react'
import { today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, fileUrl, type Out } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Button, Card, DateInput, Empty, Field, Fields, Form, MoneyInput, Sheet, Spinner } from '../../kit/index.ts'
import { query } from './parts.tsx'

type Pair = Out<'opos', 'nettingPairs'>[number]

/** Sets off claims against debts of the same partner. */
export function NettingSheet({ onClose }: { onClose: () => void }) {
  const client = useClient()
  const pairs = api.opos.nettingPairs.use({ clientId: client.id }).data
  const [date, setDate] = useState<string | null>(today())
  const [manual, setManual] = useState(false)
  return (
    <Sheet open onClose={onClose} title="Kunden mit Lieferanten verrechnen" hint="Wer Kunde und Lieferant ist, zahlt nur den Unterschied (§ 387 BGB).">
      <div className="grid gap-4">
        <Field label="Buchungstag" className="max-w-40"><DateInput value={date} onChange={setDate} /></Field>
        {!pairs ? <Spinner /> : pairs.length === 0 && !manual ? (
          <Empty title="Kein Partner ist auf beiden Seiten offen" action={<Button onClick={() => setManual(true)}>Konten selbst wählen</Button>}>Gesucht wird nach gleicher USt-IdNr., Steuernummer, IBAN oder gleichem Namen.</Empty>
        ) : (
          <>
            {pairs.map((p) => <PairForm key={p.customer.account + p.supplier.account} pair={p} date={date} />)}
            {manual ? <PairForm date={date} /> : <Button look="quiet" className="justify-self-start" onClick={() => setManual(true)}>Andere Konten wählen</Button>}
          </>
        )}
      </div>
    </Sheet>
  )
}

function PairForm({ pair, date }: { pair?: Pair; date: string | null }) {
  const client = useClient()
  const [customer, setCustomer] = useState(pair?.customer.account ?? '')
  const [supplier, setSupplier] = useState(pair?.supplier.account ?? '')
  const [amount, setAmount] = useState<number | null>(pair ? Math.min(pair.customer.open, pair.supplier.open) : null)
  const net = api.opos.net.useMutation({ success: 'Verrechnet und gebucht.' })
  const ready = Boolean(customer && supplier && amount && date)
  return (
    <Card title={pair ? pair.customer.name : 'Andere Konten'} actions={pair && <span className="text-sm text-muted">{pair.reason}</span>}>
      <Form className="grid gap-3" onSubmit={() => ready && net.mutate({ clientId: client.id, customer, supplier, amount: amount!, date: date! })}>
        {pair ? (
          <div className="text-muted">Schuldet uns {formatEuro(pair.customer.open)} auf {pair.customer.account}. Wir schulden {formatEuro(pair.supplier.open)} auf {pair.supplier.account}.</div>
        ) : (
          <Fields>
            <Field label="Debitor"><AccountInput only="customer" value={customer} onChange={setCustomer} /></Field>
            <Field label="Kreditor"><AccountInput only="supplier" value={supplier} onChange={setSupplier} /></Field>
          </Fields>
        )}
        <div className="flex items-end gap-2 flex-wrap">
          <Field label="Betrag" className="w-36"><MoneyInput value={amount} onChange={setAmount} /></Field>
          <Button type="submit" look="primary" disabled={!ready} busy={net.isPending}>Verrechnen</Button>
          {ready && <Button href={fileUrl(`opos/${client.id}/netting.pdf?${query({ customer, supplier, amount: amount!, date: date! })}`)}>Schreiben als PDF</Button>}
        </div>
      </Form>
    </Card>
  )
}
