import { useState } from 'react'
import { CreditCard } from 'lucide-react'
import { today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type ApiError } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Card, DateInput, Dialog, Empty, Field, Fields, Form, MoneyInput, Switch, Table, TextInput } from '../../kit/index.ts'
import type { Book } from './shared.ts'

export function Cards({ book }: { book: Book }) {
  const client = useClient()
  const mayWrite = useCan('bank:write')
  const { data, isPending } = api.cash.cards.use({ clientId: client.id, bookId: book.id })
  const [settling, setSettling] = useState(false)
  return (
    <Card flush title={data ? `Unterwegs zur Bank: ${formatEuro(data.balance)}` : 'Kartenzahlungen'} actions={mayWrite && data && data.balance > 0 && <Button size="sm" onClick={() => setSettling(true)}>Abrechnung des Anbieters</Button>}>
      <Table rows={isPending ? undefined : (data?.rows.toReversed() ?? [])} rowKey={(r) => r.id} height="calc(100dvh - 330px)" empty={<Empty icon={CreditCard} title="Noch keine Kartenzahlungen">Kartenumsätze aus Z-Berichten sammeln sich hier, bis der Anbieter sie auf Ihr Bankkonto überweist.</Empty>} columns={[
        { key: 'date', label: 'Datum', type: 'date', width: 110 }, { key: 'text', label: 'Text' }, { key: 'contra', label: 'Gegenkonto', width: 110, wide: true }, { key: 'amount', label: 'Betrag', type: 'money', width: 120 }, { key: 'balance', label: 'Offen', type: 'money', width: 120, wide: true },
      ]} />
      {settling && data && <SettleDialog book={book} open={data.balance} onClose={() => setSettling(false)} />}
    </Card>
  )
}

function SettleDialog({ book, open, onClose }: { book: Book; open: number; onClose: () => void }) {
  const client = useClient()
  const [date, setDate] = useState<string | null>(today())
  const [gross, setGross] = useState<number | null>(open)
  const [payout, setPayout] = useState<number | null>(null)
  const [taxed, setTaxed] = useState(false)
  const [text, setText] = useState('Gebühr Kartenzahlungen')
  const [error, setError] = useState<ApiError | null>(null)
  const settle = api.cash.settleCards.useMutation({ success: 'Gebühr gebucht', onSuccess: onClose, onError: (e) => (setError(e), Boolean(e.field)) })
  return (
    <Dialog open title="Abrechnung des Kartenanbieters" hint="Der Anbieter behält seine Gebühr ein. Hier wird nur sie gebucht, die Auszahlung kommt mit dem Kontoauszug." onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="settle" busy={settle.isPending}>{gross && payout ? `${formatEuro(gross - payout)} Gebühr buchen` : 'Gebühr buchen'}</Button></>}>
      <Form id="settle" className="grid gap-3.5" onSubmit={() => date && gross && payout !== null && settle.mutate({ clientId: client.id, bookId: book.id, date, gross, payout, taxed, text })}>
        <Fields columns={3}>
          <Field label="Kartenumsätze" error={error?.field === 'gross' && error.message}><MoneyInput value={gross} onChange={(v) => (setGross(v), setError(null))} /></Field>
          <Field label="Ausgezahlt" error={error?.field === 'payout' && error.message}><MoneyInput autoFocus value={payout} onChange={(v) => (setPayout(v), setError(null))} /></Field>
          <Field label="Datum"><DateInput value={date} onChange={setDate} /></Field>
        </Fields>
        <Field label="Text"><TextInput value={text} onChange={setText} /></Field>
        <Switch label="Gebühr enthält 19 % Umsatzsteuer" hint="Meist nicht: Gebühren für den Zahlungsverkehr sind steuerfrei (§ 4 Nr. 8 UStG), Geräte und Service sind es nicht." checked={taxed} onChange={setTaxed} />
      </Form>
    </Dialog>
  )
}
