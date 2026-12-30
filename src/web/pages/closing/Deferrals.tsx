import { Plus } from 'lucide-react'
import { useState } from 'react'
import { addDays, addMonths, formatDate } from '~/core/dates.ts'
import { api, type Out } from '../../api.ts'
import { AccountInput, Button, Card, Checkbox, DateInput, Dialog, Field, Form, Money, MoneyInput, Segmented, Table, TextInput } from '../../kit/index.ts'
import { useYear } from './parts.tsx'

type Data = Out<'closing', 'deferrals'>
type Item = Omit<Data['list'][number], 'id' | 'opening' | 'closing' | 'change'> & { id?: number }

/** Paid now, belongs to the time after the balance sheet date (§ 250 HGB). */
export function Deferrals() {
  const { key, year, may } = useYear()
  const { data } = api.closing.deferrals.use(key)
  const [current, setCurrent] = useState<Item | null>(null)
  if (!data) return null
  const fresh: Item = { side: 'active', title: '', amount: 0, start: year.start, end: year.end, byDay: false, account: '', booked: year.end, entryId: null }
  return (
    <>
      <Card title="Posten" flush actions={may && <Button size="sm" icon={Plus} onClick={() => setCurrent(fresh)}>Posten</Button>}>
        <Table rows={data.list} rowKey={(d) => d.id} onRow={may ? (d) => setCurrent(d) : undefined} empty={<p className="px-4 pb-4 text-muted">Noch kein Posten für dieses Jahr.</p>} columns={[
          { key: 'title', label: 'Bezeichnung', render: (d) => <>{d.title} <span className="text-muted">{d.side === 'passive' && 'passiv'}</span></> }, { key: 'start', label: 'Zeitraum', className: 'whitespace-nowrap', render: (d) => `${formatDate(d.start)} bis ${formatDate(d.end)}`, width: 200, wide: true },
          { key: 'amount', label: 'Betrag', type: 'money', width: 110 }, { key: 'opening', label: 'Anfang', type: 'money', width: 100, wide: true }, { key: 'closing', label: 'Abzugrenzen', type: 'money', width: 116, total: true },
        ]} />
      </Card>
      {may && data.hints.length > 0 && (
        <Card title="Vielleicht abzugrenzen" flush>
          <Table rows={data.hints} rowKey={(h) => h.entryId} onRow={(h) => setCurrent({ ...fresh, title: h.text || h.name, amount: h.amount, account: h.account, start: h.date, end: addDays(addMonths(h.date, 12), -1), booked: h.date, entryId: h.entryId })} columns={[
            { key: 'date', label: 'Datum', type: 'date', width: 100 }, { key: 'text', label: 'Buchungstext' }, { key: 'name', label: 'Konto', wide: true, render: (h) => <><span className="text-muted">{h.account}</span> {h.name}</> }, { key: 'amount', label: 'Betrag', type: 'money', width: 110 },
          ]} />
        </Card>
      )}
      {current && <DeferralDialog item={current} onClose={() => setCurrent(null)} />}
    </>
  )
}

function DeferralDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const { key, year } = useYear()
  const [form, setForm] = useState(item)
  const set = (change: Partial<Item>) => setForm({ ...form, ...change })
  const save = api.closing.saveDeferral.useMutation({ success: 'Gespeichert', onSuccess: onClose })
  const remove = api.closing.removeDeferral.useMutation({ success: 'Entfernt', onSuccess: onClose })
  const { id, ...rest } = form
  return (
    <Dialog open onClose={onClose} title={id ? 'Abgrenzung ändern' : 'Neue Abgrenzung'}
      footer={<>{id && <Button look="danger" className="mr-auto" onClick={() => remove.mutate({ ...key, id })}>Entfernen</Button>}<Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="deferral" busy={save.isPending}>Speichern</Button></>}>
      <Form id="deferral" onSubmit={() => save.mutate({ ...key, id, item: { side: rest.side, title: rest.title, amount: rest.amount, start: rest.start, end: rest.end, byDay: rest.byDay, account: rest.account, booked: rest.booked, entryId: rest.entryId } })} className="grid gap-3">
        <div><Segmented label="Seite" value={form.side} onChange={(side) => set({ side })} items={[{ value: 'active', label: 'Vorausbezahlter Aufwand' }, { value: 'passive', label: 'Voraus erhaltener Ertrag' }]} /></div>
        <Field label="Bezeichnung"><TextInput value={form.title} onChange={(title) => set({ title })} placeholder="Kfz-Versicherung Transporter" /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Betrag netto"><MoneyInput value={form.amount || null} onChange={(v) => set({ amount: v ?? 0 })} /></Field>
          <Field label="Zeitraum von"><DateInput reference={year.end} value={form.start} onChange={(start) => start && set({ start })} /></Field>
          <Field label="bis"><DateInput reference={year.end} value={form.end} onChange={(end) => end && set({ end })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
          <Field label={form.side === 'active' ? 'Aufwandskonto' : 'Ertragskonto'}><AccountInput only="ledger" value={form.account} onChange={(account) => set({ account })} /></Field>
          <Field label="Gebucht am"><DateInput reference={year.end} value={form.booked} onChange={(booked) => booked && set({ booked })} /></Field>
        </div>
        <Checkbox checked={form.byDay} onChange={(byDay) => set({ byDay })} label="Taggenau statt nach Monaten" />
        {form.end > year.end && form.amount > 0 && <p className="text-sm text-muted">Der Teil nach dem {formatDate(year.end)} wird abgegrenzt und im Folgejahr aufgelöst. Betrag gesamt <Money cents={form.amount} />.</p>}
      </Form>
    </Dialog>
  )
}
