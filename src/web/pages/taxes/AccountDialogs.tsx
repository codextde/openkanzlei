import { useEffect, useState } from 'react'
import { today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { taxNames } from '~/server/modules/taxes/states.ts'
import { api, type Out } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, Spinner, TextInput } from '../../kit/index.ts'
import type { Due } from './Account.tsx'
import { bookable, BookToo } from './Booking.tsx'

type Quarter = Out<'taxes', 'prepayments'>[number]
type Payees = Out<'taxes', 'account'>['payees']
type Tax = 'est' | 'kst' | 'gewst'

export function PrepaymentDialog({ initialYear, tax: initialTax, proposal, onClose }: { initialYear: number; tax?: Tax; proposal?: Quarter[]; onClose: () => void }) {
  const client = useClient()
  const { data: list } = api.taxes.returns.use({ clientId: client.id })
  const taxes = (list?.kinds ?? []).filter((k): k is Tax => k !== 'fest')
  const [chosen, setTax] = useState<Tax | null>(initialTax ?? null)
  const [inYear, setYear] = useState(initialYear)
  const tax = chosen ?? taxes[0]
  const { data } = api.taxes.prepayments.use(tax ? { clientId: client.id, tax, year: inYear } : false, { keepPrevious: false })
  const [quarters, setQuarters] = useState<Quarter[] | null>(proposal ?? null)
  const save = api.taxes.savePrepayments.useMutation({ success: 'Vorauszahlungen gespeichert', onSuccess: onClose })
  useEffect(() => void (data && !quarters && setQuarters(data)), [data, quarters])
  const change = (n: number, part: Partial<Quarter>) => setQuarters((old) => old!.map((q, i) => (i === n ? { ...q, ...part } : q)))
  // Usually all four are the same: the first amount fills the empty ones below.
  const spread = (field: 'main' | 'soli' | 'church') => setQuarters((old) => old && old.slice(1).every((q) => !q[field]) ? old.map((q) => ({ ...q, [field]: old[0]![field] })) : old)
  const columns = [['main', tax ? taxNames[tax] : 'Steuer'], ...(tax === 'gewst' ? [] : [['soli', 'SolZ']]), ...(tax === 'est' ? [['church', 'Kirchensteuer']] : [])] as ['main' | 'soli' | 'church', string][]
  return (
    <Dialog open size="lg" onClose={onClose} title="Vorauszahlungen" hint="Wie im Vorauszahlungsbescheid festgesetzt. Die Termine kommen in den Fristenkalender." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="prepayments" busy={save.isPending} disabled={!quarters || !tax}>Speichern</Button></>}>
      <Form id="prepayments" className="grid gap-4" onSubmit={() => tax && quarters && save.mutate({ clientId: client.id, tax, year: inYear, quarters })}>
        <Fields columns={3}>
          <Field label="Steuer"><Select value={tax} onChange={(t) => (setTax(t), setQuarters(null))} options={taxes.map((t) => ({ value: t, label: taxNames[t] }))} /></Field>
          <Field label="Jahr"><NumberInput digits={0} value={inYear} onChange={(y) => y && y > 2019 && y < 2100 && (setYear(y), setQuarters(null))} /></Field>
        </Fields>
        {!quarters ? <Spinner /> : (
          <div className="grid gap-2">
            {quarters.map((q, n) => (
              <div key={q.quarter} className="grid gap-3 items-end" style={{ gridTemplateColumns: `minmax(120px,1fr) repeat(${columns.length}, minmax(80px,1fr))` }}>
                <Field label={`${q.quarter}. Quartal, fällig`}><DateInput value={q.due} onChange={(due) => due && change(n, { due })} /></Field>
                {columns.map(([field, label]) => <Field key={field} label={label}><MoneyInput value={q[field] || null} onChange={(v) => change(n, { [field]: v ?? 0 })} onBlur={n === 0 ? () => spread(field) : undefined} /></Field>)}
              </div>
            ))}
            <p className="text-right text-muted">Im Jahr {formatEuro(sum(quarters.map((q) => q.main + q.soli + q.church)))}</p>
          </div>
        )}
      </Form>
    </Dialog>
  )
}

export function PayDialog({ due, onClose }: { due: Due; onClose: () => void }) {
  const client = useClient()
  const refund = due.open < 0
  const [date, setDate] = useState<string | null>(due.due < today() ? due.due : today())
  const [amount, setAmount] = useState<number | null>(Math.abs(due.open))
  const signed = amount && (refund ? -Math.abs(amount) : Math.abs(amount))
  const mayBook = useCan('rewe:write')
  const { data: proposal } = api.taxes.paymentProposal.use(date && signed ? { clientId: client.id, id: due.id, date, amount: signed } : false)
  const [wanted, setWanted] = useState<boolean | null>(null)
  const book = mayBook && Boolean(proposal) && bookable([proposal!]) && (wanted ?? proposal!.usual)
  const pay = api.taxes.pay.useMutation({ success: ({ booked }) => (booked === 'posted' ? 'Eingetragen und gebucht' : booked === 'linked' ? 'Eingetragen und mit der Buchung verknüpft' : 'Eingetragen'), onSuccess: onClose })
  return (
    <Dialog open size="sm" onClose={onClose} title={refund ? 'Erstattung eintragen' : 'Zahlung eintragen'} hint={due.title} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="pay" busy={pay.isPending}>Eintragen</Button></>}>
      <Form id="pay" className="grid gap-4" onSubmit={() => date && signed && pay.mutate({ clientId: client.id, id: due.id, date, amount: signed, note: null, book })}>
        <Field label="Am"><DateInput value={date} onChange={setDate} /></Field>
        <Field label="Betrag"><MoneyInput value={amount} onChange={setAmount} /></Field>
        {proposal && <BookToo proposals={[proposal]} checked={book} onChange={setWanted} />}
      </Form>
    </Dialog>
  )
}

export function PayeesDialog({ payees, onClose }: { payees: Payees; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState(payees)
  const save = api.taxes.savePayees.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const row = (key: keyof Payees, title: string) => (
    <fieldset className="grid gap-3">
      <legend className="font-medium mb-1">{title}</legend>
      <Field label="Empfänger"><TextInput value={form[key].name} onChange={(name) => setForm({ ...form, [key]: { ...form[key], name } })} /></Field>
      <Fields><Field label="IBAN"><TextInput value={form[key].iban} onChange={(iban) => setForm({ ...form, [key]: { ...form[key], iban } })} /></Field><Field label="BIC"><TextInput value={form[key].bic} onChange={(bic) => setForm({ ...form, [key]: { ...form[key], bic } })} /></Field></Fields>
    </fieldset>
  )
  return (
    <Dialog open onClose={onClose} title="Bankverbindung der Empfänger" hint="Steht auf jedem Bescheid. Das Programm nutzt sie für Überweisungen." footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="payees" busy={save.isPending}>Speichern</Button></>}>
      <Form id="payees" className="grid gap-6" onSubmit={() => save.mutate({ clientId: client.id, ...form })}>
        {row('office', 'Finanzamt')}
        {client.legalForm !== 'privat' && client.legalForm !== 'freiberufler' && row('city', 'Stadt oder Gemeinde (Gewerbesteuer)')}
      </Form>
    </Dialog>
  )
}

export function OrderDialog({ dues, payees, onPayees, onClose, onDone }: { dues: Due[]; payees: Payees; onPayees: () => void; onClose: () => void; onDone: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(null)
  const order = api.taxes.orderPayments.useMutation({ success: (o) => `${o.count} ${o.count === 1 ? 'Überweisung steht' : 'Überweisungen stehen'} in der Zahlungsliste`, onSuccess: onDone })
  const missing = [dues.some((d) => d.tax !== 'gewst') && !payees.office.iban && payees.office.name, dues.some((d) => d.tax === 'gewst') && !payees.city.iban && payees.city.name].filter(Boolean)
  return (
    <Dialog open onClose={onClose} title="Steuern überweisen" hint="Die Überweisungen kommen in die Zahlungsliste und werden dort freigegeben."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="order" disabled={missing.length > 0} busy={order.isPending}>In die Zahlungsliste</Button></>}>
      <Form id="order" className="grid gap-4" onSubmit={() => order.mutate({ clientId: client.id, ids: dues.map((d) => d.id), date: date ?? undefined })}>
        {missing.length > 0 && <Callout tone="warn" title={`Die IBAN von ${missing.join(' und ')} fehlt.`} actions={<Button size="sm" onClick={onPayees}>Eintragen</Button>} />}
        <ul className="grid gap-1">{dues.map((d) => <li key={d.id} className="flex justify-between gap-4"><span>{d.title}</span><span className="tabular-nums">{formatEuro(d.open)}</span></li>)}<li className="flex justify-between gap-4 font-semibold border-t border-line pt-1.5 mt-1"><span>Summe</span><span className="tabular-nums">{formatEuro(sum(dues.map((d) => d.open)))}</span></li></ul>
        <Field label="Ausführen am" hint="Leer heißt: jede am Tag der Fälligkeit, überfällige sofort" className="max-w-60"><DateInput value={date} onChange={setDate} /></Field>
      </Form>
    </Dialog>
  )
}
