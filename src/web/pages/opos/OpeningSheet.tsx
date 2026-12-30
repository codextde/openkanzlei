import { useState } from 'react'
import { addDays, formatDate } from '~/core/dates.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Button, DateInput, Field, Fields, Form, MoneyInput, Select, Sheet, Switch, TextInput } from '../../kit/index.ts'
import type { Kind } from './parts.tsx'

/** Open items a client brings along when the books start here. Stays open for the next one. */
export function OpeningSheet({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const client = useClient()
  const start = client.fiscalYears.at(-1)!.start
  const [account, setAccount] = useState('')
  const [doc1, setDoc1] = useState('')
  const [date, setDate] = useState<string | null>(null)
  const [dueDate, setDueDate] = useState<string | null>(null)
  const [amount, setAmount] = useState<number | null>(null)
  const [credit, setCredit] = useState(false)
  const [tax, setTax] = useState<'UST19' | 'UST7' | ''>('UST19')
  const cash = client.vatMethod === 'ist' && kind === 'customer'
  const save = api.opos.addOpening.useMutation({ success: 'Posten gebucht.', onSuccess: () => (setDoc1(''), setDate(null), setDueDate(null), setAmount(null), document.getElementById('opening-account')?.querySelector('input')?.focus()) })
  const ready = Boolean(account && date && amount)
  return (
    <Sheet open onClose={onClose} title="Anfangsbestand erfassen" hint={`Rechnungen, die am ${formatDate(start)} schon offen waren`}
      footer={<><Button onClick={onClose}>Schließen</Button><Button look="primary" type="submit" form="opening" disabled={!ready} busy={save.isPending}>Posten buchen</Button></>}>
      <Form id="opening" className="grid gap-4" onSubmit={() => ready && save.mutate({ clientId: client.id, account, doc1: doc1 || null, date: date!, dueDate, amount: amount!, credit, taxCode: cash && tax ? tax : null })}>
        <div id="opening-account"><Field label={kind === 'customer' ? 'Debitor' : 'Kreditor'} hint="Eine neue Nummer legt das Konto an."><AccountInput only={kind} value={account} onChange={setAccount} /></Field></div>
        <Fields>
          <Field label="Rechnungsnummer"><TextInput value={doc1} maxLength={36} onChange={setDoc1} /></Field>
          <Field label="Offener Betrag"><MoneyInput value={amount} onChange={setAmount} /></Field>
          <Field label="Rechnungsdatum"><DateInput reference={addDays(start, -1)} value={date} onChange={setDate} /></Field>
          <Field label="Fällig am" hint="Leer: nach dem Zahlungsziel"><DateInput reference={addDays(start, -1)} value={dueDate} onChange={setDueDate} /></Field>
        </Fields>
        {cash && <Field label="Enthaltene Umsatzsteuer" hint="Sie wird mit der Zahlung fällig."><Select value={tax} onChange={setTax} options={[{ value: 'UST19', label: '19 %' }, { value: 'UST7', label: '7 %' }]} empty="Keine" /></Field>}
        <Switch checked={credit} onChange={setCredit} label="Guthaben" hint={kind === 'customer' ? 'Wir schulden dem Kunden den Betrag.' : 'Der Lieferant schuldet uns den Betrag.'} />
        <p className="text-muted">Gebucht wird gegen das Konto Saldenvorträge {kind === 'customer' ? 'Debitoren (9008)' : 'Kreditoren (9009)'}.</p>
      </Form>
    </Sheet>
  )
}
