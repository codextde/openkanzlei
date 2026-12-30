import { useEffect, useState } from 'react'
import { spread } from '~/core/booking/schedule.ts'
import { addDays, addMonths, formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { api, type ApiError } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { AccountInput, Badge, Button, Callout, confirm, CostInput, DateInput, Dialog, Field, Fields, Form, MoneyInput, Segmented, Sheet, Switch, Table, TextInput } from '../../kit/index.ts'
import type { RecurringRow } from './Recurring.tsx'

/** Spreads an invoice for several months: deferred item first, then a share per month. */
export function AccrualForm({ entryId, onClose }: { entryId: number | null; onClose: () => void }) {
  const client = useClient()
  const start = `${today().slice(0, 7)}-01`
  const [name, setName] = useState('')
  const [amount, setAmount] = useState<number | null>(null)
  const [account, setAccount] = useState('')
  const [accrualAccount, setAccrualAccount] = useState('')
  const [from, setFrom] = useState<string | null>(start)
  const [to, setTo] = useState<string | null>(addDays(addMonths(start, 12), -1))
  const [by, setBy] = useState<'months' | 'days'>('months')
  const [cost1, setCost1] = useState('')
  const [doc1, setDoc1] = useState('')
  const [transfer, setTransfer] = useState(true)
  const [bookedOn, setBookedOn] = useState<string | null>(start)
  const [error, setError] = useState<ApiError | null>(null)

  const accounts = api.ledger.accounts.use({ clientId: client.id })
  const standard = api.booking.accrualAccounts.use({ clientId: client.id })
  const draft = api.booking.accrualDraft.use(entryId ? { clientId: client.id, entryId } : false)
  useEffect(() => {
    if (!draft.data) return
    const d = draft.data
    setName(d.name.slice(0, 50))
    setAmount(d.amount)
    setAccount(d.account)
    setDoc1(d.doc1 ?? '')
    setCost1(d.cost1 ?? '')
    setBookedOn(d.date)
    setFrom(d.date)
    setTo(addDays(addMonths(d.date, 12), -1))
    if (!d.date.endsWith('-01')) setBy('days')
  }, [draft.data])
  const kind = accounts.data?.find((a) => a.nr === account)?.kind
  useEffect(() => {
    if (standard.data && (kind === 'expense' || kind === 'revenue')) setAccrualAccount(standard.data[kind])
  }, [kind, standard.data])

  const save = api.booking.saveAccrual.useMutation({ success: 'Abgrenzung angelegt', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const plan = amount && from && to && to > from && to < addMonths(from, 120) ? spread(amount, from, to, by) : []
  const thisYear = from ? plan.filter((p) => p.month.slice(0, 4) === from.slice(0, 4)) : []
  const rest = (amount ?? 0) - sum(thisYear.map((p) => p.amount))
  const wrongKind = account && kind && kind !== 'expense' && kind !== 'revenue'
  const submit = () => {
    if (!amount || !from || !to) return
    setError(null)
    save.mutate({ clientId: client.id, name, amount, account, accrualAccount, from, to, by, cost1: cost1 || null, doc1: doc1 || null, transferOn: transfer ? bookedOn : null })
  }
  return (
    <Dialog open size="lg" onClose={onClose} title="Rechnung auf Monate verteilen" hint="Für Versicherungen, Wartung oder Beiträge, die im Voraus bezahlt sind."
      footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="accrual" busy={save.isPending} disabled={!name.trim() || plan.length < 2 || !account || !accrualAccount || (transfer && !bookedOn)}>Abgrenzung anlegen</Button></>}>
      <Form id="accrual" onSubmit={submit} className="grid gap-5">
        {client.profitMethod === 'euer' && <Callout tone="warn">In der Einnahmenüberschussrechnung zählt grundsätzlich der Tag der Zahlung (§ 11 EStG). Eine Abgrenzung verändert dort den Gewinn und passt nur in Ausnahmefällen.</Callout>}
        {(error ?? draft.error) && <Callout tone="bad">{(error ?? draft.error)!.message}</Callout>}
        <Fields columns={3}>
          <Field label="Bezeichnung" className="lg:col-span-2"><TextInput autoFocus maxLength={50} placeholder="Zum Beispiel Maschinenversicherung" value={name} onChange={setName} /></Field>
          <Field label="Betrag ohne Vorsteuer"><MoneyInput value={amount} onChange={setAmount} /></Field>
          <Field label="Aufwands- oder Erlöskonto" error={wrongKind && 'Hier passt nur ein Aufwands- oder Erlöskonto.'}><AccountInput only="ledger" value={account} onChange={setAccount} /></Field>
          <Field label="Rechnungsabgrenzung"><AccountInput only="ledger" value={accrualAccount} onChange={setAccrualAccount} /></Field>
          <Field label="Kost1"><CostInput dimension={1} value={cost1} onChange={setCost1} /></Field>
          <Field label="Zeitraum von"><DateInput value={from} onChange={setFrom} /></Field>
          <Field label="bis"><DateInput reference={from ?? undefined} value={to} onChange={setTo} /></Field>
          <Field label="Aufteilung"><Segmented value={by} onChange={setBy} items={[{ value: 'months', label: 'Gleiche Raten' }, { value: 'days', label: 'Nach Tagen' }]} /></Field>
        </Fields>
        <div>
          <Switch label="Die Rechnung steht schon auf dem Aufwands- oder Erlöskonto" hint="Dann wird sie zuerst auf die Rechnungsabgrenzung umgebucht. Ausschalten, wenn sie gleich dorthin gebucht wurde." checked={transfer} onChange={setTransfer} />
          {transfer && <div className="w-40 mt-1"><Field label="Umbuchen am"><DateInput value={bookedOn} onChange={setBookedOn} /></Field></div>}
        </div>
        {plan.length > 1 && (
          <p className="text-muted">{plan.length} Monate, {formatMonth(plan[0]!.month)} {formatEuro(plan[0]!.amount)}{plan[1]!.amount !== plan[0]!.amount ? `, danach ${formatEuro(plan[1]!.amount)}` : ''}. {rest > 0 ? <>Für die Zeit nach dem 31.12.{from!.slice(0, 4)} bleiben <span className="text-text font-medium">{formatEuro(rest)}</span> abgegrenzt.</> : 'Alles liegt in einem Kalenderjahr.'}</p>
        )}
      </Form>
    </Dialog>
  )
}

/** Plan of an accrual with what is booked already. */
export function AccrualSheet({ row, onClose }: { row: RecurringRow; onClose: () => void }) {
  const client = useClient()
  const remove = api.booking.removeRecurring.useMutation({ success: 'Abgrenzung beendet', onSuccess: onClose })
  const plan = Object.entries(row.amounts ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([month, amount]) => ({ month, amount, booked: row.booked.includes(month) }))
  const open = sum(plan.filter((p) => !p.booked).map((p) => p.amount))
  const askRemove = async () => {
    if (await confirm({ title: 'Abgrenzung beenden?', text: `Gebuchte Raten bleiben stehen. Auf der Rechnungsabgrenzung bleiben ${formatEuro(open)}, die Sie dann selbst ausbuchen.`, action: 'Beenden', danger: true })) remove.mutate({ clientId: client.id, id: row.id })
  }
  return (
    <Sheet open onClose={onClose} title={row.name} hint={`${row.entry.account} an ${row.entry.contra}, noch abgegrenzt ${formatEuro(open)}`} footer={<Button look="danger" onClick={() => void askRemove()}>{open ? 'Beenden' : 'Löschen'}</Button>}>
      <Table rows={plan} rowKey={(p) => p.month} columns={[
        { key: 'month', label: 'Monat', render: (p) => formatMonth(p.month) },
        { key: 'amount', label: 'Rate', type: 'money', total: true },
        { key: 'booked', label: '', width: 110, render: (p) => (p.booked ? <Badge tone="good">gebucht</Badge> : <Badge>offen</Badge>) },
      ]} />
      <p className="text-muted mt-3">Die Raten werden am Monatsende fällig, die nächste am {formatDate(plan.find((p) => !p.booked) ? addDays(addMonths(`${plan.find((p) => !p.booked)!.month}-01`, 1), -1) : null) || 'Ende der Laufzeit'}.</p>
    </Sheet>
  )
}
