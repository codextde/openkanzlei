import { useState } from 'react'
import { Plus, ReceiptText } from 'lucide-react'
import { formatMonth } from '~/core/dates.ts'
import { prescriptionClaim } from '~/core/industry/health/pharmacy.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type Out } from '../../../api.ts'
import { useCan, usePeriod } from '../../../context.tsx'
import { Badge, Button, Card, Dialog, Empty, Facts, Field, Fields, Form, Money, MoneyInput, NumberInput, Select, Spinner, Table } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'

type Data = Out<'industry', 'healthPharmacy'>
type Row = Data['prescriptions'][number]
type Draft = Pick<Row, 'month' | 'packs' | 'rx' | 'other' | 'copay' | 'fee' | 'received'> & { id?: number; booked: number[] }

export function Prescriptions() {
  const range = useRange()
  const { months } = usePeriod()
  const mayWrite = useCan('rewe:write')
  const { data } = api.industry.healthPharmacy.use(range)
  const [editing, setEditing] = useState<Draft | null>(null)
  const book = api.industry.healthBookPrescriptions.useMutation({ success: 'Abschlag und Gebühr gebucht' })
  if (!data) return <Spinner />
  const free = months.find((m) => !data.prescriptions.some((p) => p.month === m)) ?? months.at(-1)!
  const add = mayWrite && <Button look="primary" icon={Plus} onClick={() => setEditing({ month: free, packs: 0, rx: 0, other: 0, copay: 0, fee: 0, received: null, booked: [] })}>Abrechnung erfassen</Button>
  return (
    <>
      <Card flush title="Rezeptabrechnung" actions={data.prescriptions.length > 0 && add}>
        <Table<Row>
          rows={data.prescriptions} rowKey={(p) => p.id} onRow={mayWrite ? setEditing : undefined}
          empty={<Empty icon={ReceiptText} title="Noch keine Rezeptabrechnung" action={add}>Tragen Sie die Monatsabrechnung des Rechenzentrums ein. Der Kassenabschlag wird berechnet und mit der Gebühr gebucht.</Empty>}
          columns={[
            { key: 'month', label: 'Monat', render: (p) => formatMonth(p.month) },
            { key: 'packs', label: 'Packungen', type: 'number', wide: true, render: (p) => p.packs.toLocaleString('de-DE') },
            { key: 'gross', label: 'Verkaufspreise', type: 'money', wide: true, value: (p) => p.rx + p.other },
            { key: 'discount', label: 'Kassenabschlag', type: 'money', wide: true },
            { key: 'payout', label: 'Auszahlung', type: 'money' },
            { key: 'difference', label: 'Abweichung', type: 'money', wide: true, render: (p) => (p.difference === null ? <span className="text-faint">Zahlung offen</span> : <Money cents={p.difference} signed />) },
            { key: 'state', label: '', sortable: false, className: 'text-right', render: (p) => (p.booked.length ? <Badge tone="good">Gebucht</Badge> : mayWrite && <Button size="sm" busy={book.isPending && book.variables?.id === p.id} onClick={(e) => (e.stopPropagation(), book.mutate({ clientId: range.clientId, id: p.id }))}>Buchen</Button>) },
          ]}
        />
      </Card>
      <p className="text-sm text-muted">Gebucht werden nur Kassenabschlag und Gebühr gegen das Rezeptabrechnungszentrum. Die Umsätze selbst kommen aus der Kasse. Eine Abweichung ist meist eine Retaxation.</p>
      {editing && <PrescriptionDialog draft={editing} months={months} rates={data.rates} onClose={() => setEditing(null)} />}
    </>
  )
}

function PrescriptionDialog({ draft, months, rates, onClose }: { draft: Draft; months: string[]; rates: Data['rates']; onClose: () => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState(draft)
  const set = (change: Partial<Draft>) => setForm({ ...form, ...change })
  const [wrong, setWrong] = useState<{ field?: string; text: string } | null>(null)
  const save = api.industry.healthSavePrescriptions.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setWrong({ field: e.field, text: e.message }), Boolean(e.field)) })
  const undo = api.industry.healthUnbookPrescriptions.useMutation({ success: 'Buchung zurückgenommen', onSuccess: onClose })
  const remove = api.industry.healthRemovePrescriptions.useMutation({ success: 'Abrechnung gelöscht', onSuccess: onClose })
  const booked = draft.booked.length > 0
  const rate = rates[form.month]!
  const claim = prescriptionClaim(form, rate)
  const { id, month, packs, rx, other, copay, fee, received } = form
  const amount = (key: 'rx' | 'other' | 'copay' | 'fee', label: string, hint?: string) => <Field label={label} hint={hint}><MoneyInput disabled={booked && key !== 'copay'} value={form[key]} onChange={(n) => set({ [key]: n ?? 0 })} /></Field>
  return (
    <Dialog
      open size="lg" title={draft.id ? `Rezeptabrechnung ${formatMonth(draft.month)}` : 'Rezeptabrechnung erfassen'} onClose={onClose}
      footer={
        <>
          {booked ? <Button className="mr-auto" busy={undo.isPending} onClick={() => undo.mutate({ clientId, id: draft.id! })}>Buchung zurücknehmen</Button> : draft.id && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={() => remove.mutate({ clientId, id: draft.id! })}>Löschen</Button>}
          <Button onClick={onClose}>Abbrechen</Button>
          <Button look="primary" type="submit" form="health-rx" busy={save.isPending}>Speichern</Button>
        </>
      }
    >
      <Form id="health-rx" onSubmit={() => save.mutate({ clientId, id, month, packs, rx, other, copay, fee, received })}>
        <Fields columns={3}>
          <Field label="Monat" error={wrong?.field === 'month' ? wrong.text : undefined}><Select disabled={booked} value={month} onChange={(m) => set({ month: m })} options={months.map((m) => ({ value: m, label: formatMonth(m) }))} /></Field>
          <Field label="Packungen" hint="Verschreibungspflichtig, für gesetzliche Kassen"><NumberInput digits={0} disabled={booked} value={packs} onChange={(n) => set({ packs: n ?? 0 })} /></Field>
          {amount('rx', 'Verschreibungspflichtig', 'Verkaufspreise mit USt')}
          {amount('other', 'Sonstige Arzneimittel', 'Verkaufspreise mit USt')}
          {amount('copay', 'Zuzahlungen der Patienten')}
          {amount('fee', 'Gebühr des Rechenzentrums', 'Mit USt')}
          <Field label="Erhalten" hint="Zahlung des Rechenzentrums"><MoneyInput value={received} onChange={(n) => set({ received: n })} /></Field>
        </Fields>
      </Form>
      <div className="mt-4"><Facts items={[[`Kassenabschlag, ${formatEuro(rate.pack)} je Packung`, formatEuro(claim.discountPacks)], [`Kassenabschlag, ${rate.other} % auf sonstige`, formatEuro(claim.discountOther)], ['Forderung an die Kassen', formatEuro(claim.claim)], ['Auszahlung nach Gebühr', <b key="p">{formatEuro(claim.payout)}</b>]]} /></div>
    </Dialog>
  )
}
