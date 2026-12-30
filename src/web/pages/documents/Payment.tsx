import { useId, useState } from 'react'
import { Banknote } from 'lucide-react'
import { formatIban } from '~/core/checks.ts'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Badge, Button, Callout, Checkbox, DateInput, Dialog, Field, Fields, Form, MoneyInput, TextInput } from '../../kit/index.ts'

type Offer = NonNullable<Out<'documents', 'propose'>['payment']>
const states: Record<string, string> = { open: 'in der Zahlungsliste', approved: 'zur Zahlung freigegeben', exported: 'an die Bank gegeben' }

/** Hands the invoice over to the client's payment list. */
export function Payment({ id, offer }: { id: number; offer: Offer }) {
  const mayPay = useCan('bank:write')
  const [open, setOpen] = useState(false)
  if (!mayPay) return null
  return (
    <section className="flex items-center justify-between gap-3 border-t border-line pt-3">
      <span className="text-muted">{offer.paymentId ? 'Zahlung' : (offer.why ?? `Zahlung${offer.discount ? `, mit Skonto ${formatEuro(offer.discount.amount)} bis ${formatDate(offer.discount.until)}` : ` am ${formatDate(offer.date)}`}`)}</span>
      {offer.paymentId ? <Badge tone="good">{states[offer.status ?? 'open']}</Badge> : offer.possible && !offer.why && <Button size="sm" icon={Banknote} onClick={() => setOpen(true)}>Zur Zahlung geben</Button>}
      {open && <PaymentDialog id={id} offer={offer} onClose={() => setOpen(false)} />}
    </section>
  )
}

function PaymentDialog({ id, offer, onClose }: { id: number; offer: Offer; onClose: () => void }) {
  const client = useClient()
  const form = useId()
  const [iban, setIban] = useState(formatIban(offer.iban))
  const [amount, setAmount] = useState<number | null>(offer.discount?.amount ?? offer.amount)
  const [date, setDate] = useState<string | null>(offer.discount ? offer.discount.until : offer.date)
  const [error, setError] = useState<{ field?: string; text: string } | null>(null)
  const pay = api.documents.pay.useMutation({ success: 'Steht in der Zahlungsliste', onSuccess: onClose, onError: (e) => (setError({ field: e.field, text: e.message }), true) })
  const wrong = (field: string) => (error?.field === field ? error.text : undefined)
  return (
    <Dialog open onClose={onClose} title="Zur Zahlung geben" hint={`${offer.name}, ${formatEuro(offer.amount)}`}
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form={form} busy={pay.isPending}>In die Zahlungsliste</Button></>}>
      <Form id={form} onSubmit={() => pay.mutate({ clientId: client.id, id, iban, amount: amount ?? 0, date: date ?? '' })} className="flex flex-col gap-4">
        {error && !error.field && <Callout tone="bad">{error.text}</Callout>}
        {offer.otherIban && <Callout tone="warn" title="Andere Bankverbindung auf der Rechnung">Auf der Rechnung steht {formatIban(offer.otherIban)}, hinterlegt ist {formatIban(offer.iban)}. Fragen Sie beim Lieferanten nach, bevor Sie an die neue Verbindung zahlen.</Callout>}
        <Field label="IBAN" error={wrong('iban')}><TextInput value={iban} onChange={setIban} /></Field>
        <Fields>
          <Field label="Betrag" error={wrong('amount')}><MoneyInput value={amount} onChange={setAmount} /></Field>
          <Field label="Ausführen am" error={wrong('date')}><DateInput value={date} onChange={setDate} /></Field>
        </Fields>
        {offer.discount && <Checkbox checked={amount === offer.discount.amount} onChange={(on) => (setAmount(on ? offer.discount!.amount : offer.amount), setDate(on ? offer.discount!.until : offer.date))} label={`${offer.discount.percent.toLocaleString('de-DE')} % Skonto abziehen, möglich bis ${formatDate(offer.discount.until)}`} />}
        <p className="text-sm text-muted">Freigegeben und an die Bank gesendet wird unter „Bank und Zahlungen“.</p>
      </Form>
    </Dialog>
  )
}
