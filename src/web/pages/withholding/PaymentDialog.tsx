import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { rights } from '~/core/tax/deductions/bzstCsv.ts'
import { type ForeignKind, foreignKinds } from '~/core/tax/deductions/foreign.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Checkbox, DateInput, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'
import type { Area, Party, Payment } from './List.tsx'

type Input = Omit<Parameters<typeof api.withholding.savePayment.call>[0], 'clientId' | 'id'>
const kindOptions: { value: ForeignKind | 'ordered'; label: string }[] = (Object.keys(foreignKinds) as ForeignKind[]).map((value) => ({ value, label: foreignKinds[value].label }))
const orderOption = { value: 'ordered' as const, label: 'Anordnung des Finanzamts' }

const start = (area: Area, parties: Party[], p: Payment | null): Input => p
  ? { partyId: p.partyId, kind: p.kind, paidOn: p.paidOn, amount: p.amount, costs: p.costs, expenses: p.expenses, net: Boolean(p.net), shows: p.shows, members: p.members, right: p.rightKind, rightText: p.rightText, invoiceNo: p.invoiceNo, invoiceDate: p.invoiceDate, description: p.description, reverse: p.reverseVat > 0, flats: Boolean(p.flats), expected: p.expected, certificateId: p.certificateId, orderId: p.orderId, secondStage: Boolean(p.secondStage), kept: Boolean(p.kept) }
  : { partyId: parties[0]!.id, kind: area === 'builder' ? 'building' : 'rights', paidOn: today(), amount: 0, costs: 0, expenses: 0, net: false, shows: [], members: 1, right: area === 'builder' ? null : 'copyright', rightText: '', invoiceNo: '', invoiceDate: null, description: '', reverse: false, flats: false, expected: 0, certificateId: null, orderId: null, secondStage: false, kept: true }

export function PaymentDialog({ area, parties, payment, onClose }: { area: Area; parties: Party[]; payment: Payment | null; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState(() => start(area, parties, payment))
  const set = (change: Partial<Input>) => setForm((f) => ({ ...f, ...change }))
  const party = parties.find((p) => p.id === form.partyId)
  const input = { ...form, clientId: client.id, id: payment?.id }
  const { data: preview } = api.withholding.previewPayment.use(form.amount > 0 ? input : false)
  const save = api.withholding.savePayment.useMutation({ success: 'Zahlung gespeichert', onSuccess: onClose })
  const building = area === 'builder'
  return (
    <Dialog open size="lg" onClose={onClose} title={payment ? 'Zahlung ändern' : building ? 'Zahlung für eine Bauleistung' : 'Zahlung ins Ausland'} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="payment" busy={save.isPending}>Speichern</Button></>}>
      <Form id="payment" className="grid gap-5" onSubmit={() => save.mutate(input)}>
        <Fields columns={3}>
          <Field label={building ? 'Bauunternehmen' : 'Empfänger'}><Select value={form.partyId} onChange={(partyId) => set({ partyId, certificateId: null, ...(form.kind === 'ordered' ? { kind: 'rights', right: 'copyright', orderId: null } : {}) })} options={parties.map((p) => ({ value: p.id, label: p.name }))} /></Field>
          <Field label="Gezahlt am"><DateInput value={form.paidOn} onChange={(paidOn) => paidOn && set({ paidOn })} /></Field>
          <Field label={building ? 'Rechnungsbetrag' : form.net ? 'Ausgezahlter Betrag' : 'Vereinbarte Vergütung'}><MoneyInput value={form.amount || null} onChange={(amount) => set({ amount: amount ?? 0 })} /></Field>
        </Fields>
        {building ? <Building form={form} set={set} party={party} /> : <Foreign form={form} set={set} party={party} />}
        <div>
          {building && <Checkbox checked={form.reverse} onChange={(reverse) => set({ reverse })} label="Rechnung ohne Umsatzsteuer, der Mandant schuldet sie (§ 13b UStG)" />}
          {building && <Checkbox checked={form.flats} onChange={(flats) => set({ flats })} label="Für eine Wohnung, und der Mandant vermietet höchstens zwei (§ 48 Abs. 1 Satz 2 EStG)" />}
          {!building && <Checkbox checked={form.net} onChange={(net) => set({ net, kept: true })} label="Nettovereinbarung: Der Mandant trägt die Steuer zusätzlich" />}
          {!building && form.kind !== 'ordered' && <Checkbox checked={form.secondStage} onChange={(secondStage) => set({ secondStage })} label="Zweite Stufe: Der Mandant sitzt im Ausland, und seine Einnahme unterlag schon dem vollen Abzug (§ 50a Abs. 4 EStG)" />}
          {!form.net && !form.secondStage && <Checkbox checked={!form.kept} onChange={(paid) => set({ kept: !paid })} label="Voll ausgezahlt, die Steuer wurde nicht einbehalten" />}
        </div>
        {preview && form.amount > 0 && <Preview data={preview} form={form} />}
      </Form>
    </Dialog>
  )
}

interface PartProps {
  form: Input
  set: (change: Partial<Input>) => void
  party: Party | undefined
}
function Building({ form, set, party }: PartProps) {
  const jobs = party?.certificates.filter((c) => c.onlyFor) ?? []
  return (
    <Fields columns={3}>
      <Field label="Art der Bauleistung"><TextInput value={form.description} onChange={(description) => set({ description })} /></Field>
      <Field label="Rechnungsnummer"><TextInput value={form.invoiceNo} onChange={(invoiceNo) => set({ invoiceNo })} /></Field>
      <Field label="Rechnungsdatum"><DateInput value={form.invoiceDate} onChange={(invoiceDate) => set({ invoiceDate })} /></Field>
      <Field label="In diesem Jahr noch erwartet" hint="Zählt für die Freigrenze schon bei dieser Zahlung."><MoneyInput value={form.expected || null} onChange={(n) => set({ expected: n ?? 0 })} /></Field>
      {jobs.length > 0 && <Field label="Bescheinigung für diese Bauleistung"><Select value={form.certificateId === null ? '' : String(form.certificateId)} onChange={(id) => set({ certificateId: Number(id) || null })} empty="Keine" options={jobs.map((c) => ({ value: String(c.id), label: `${c.number}, ${c.onlyFor}` }))} /></Field>}
    </Fields>
  )
}

function Foreign({ form, set, party }: PartProps) {
  const show = form.kind === 'performance'
  const setShow = (index: number, change: Partial<Input['shows'][number]>) => set({ shows: form.shows.map((s, i) => (i === index ? { ...s, ...change } : s)) })
  return (
    <>
      <Fields columns={3}>
        <Field label="Wofür"><Select value={form.kind as ForeignKind | 'ordered'} options={party?.orders.length ? [...kindOptions, orderOption] : kindOptions}
          onChange={(kind) => set({ kind, right: kind === 'rights' ? (form.right ?? 'copyright') : null, shows: kind === 'performance' && !form.shows.length ? [{ date: form.paidOn, count: 1 }] : form.shows, orderId: kind === 'ordered' ? (party?.orders[0]?.id ?? null) : null })} /></Field>
        {form.kind === 'ordered' && party && <Field label="Anordnung"><Select value={form.orderId} onChange={(orderId) => set({ orderId })} options={party.orders.map((o) => ({ value: o.id, label: `${o.income || 'Alle Einnahmen'}, ${formatDate(o.orderedOn)}` }))} /></Field>}
        {form.kind === 'rights' && <Field label="Art der Rechte"><Select value={form.right} onChange={(right) => set({ right })} options={rights} /></Field>}
        {form.kind === 'rights' && form.right === 'other' && <Field label="Bezeichnung der Rechte"><TextInput value={form.rightText} onChange={(rightText) => set({ rightText })} /></Field>}
        <Field label="Beschreibung"><TextInput value={form.description} onChange={(description) => set({ description })} /></Field>
        <Field label="Rechnungsnummer"><TextInput value={form.invoiceNo} onChange={(invoiceNo) => set({ invoiceNo })} /></Field>
        <Field label="Übernommene Kosten" hint="Ohne tatsächliche Reisekosten und Verpflegung bis zur Pauschale."><MoneyInput value={form.costs || null} onChange={(n) => set({ costs: n ?? 0 })} /></Field>
        {form.kind !== 'rights' && form.kind !== 'ordered' && Boolean(party?.eea) && <Field label="Nachgewiesene Betriebsausgaben" hint="Leer lassen, wenn der Bruttobetrag besteuert werden soll."><MoneyInput value={form.expenses || null} onChange={(n) => set({ expenses: n ?? 0 })} /></Field>}
        {show && party?.form === 'transparent' && <Field label="Personen in der Gruppe"><NumberInput digits={0} min={1} value={form.members} onChange={(n) => set({ members: n ?? 1 })} /></Field>}
      </Fields>
      {show && (
        <div className="grid gap-2">
          {form.shows.map((s, i) => (
            <div key={i} className="grid grid-cols-[150px_110px_34px] gap-2 items-end">
              <Field label="Auftrittstag"><DateInput value={s.date} onChange={(date) => date && setShow(i, { date })} /></Field>
              <Field label="Auftritte"><NumberInput digits={0} min={1} value={s.count} onChange={(n) => setShow(i, { count: n ?? 1 })} /></Field>
              <Button look="quiet" icon={X} aria-label="Auftrittstag entfernen" disabled={form.shows.length === 1} onClick={() => set({ shows: form.shows.filter((_, n) => n !== i) })} />
            </div>
          ))}
          <div><Button size="sm" icon={Plus} onClick={() => set({ shows: [...form.shows, { date: form.shows.at(-1)?.date ?? form.paidOn, count: 1 }] })}>Auftrittstag</Button></div>
        </div>
      )}
    </>
  )
}

type PreviewData = Awaited<ReturnType<typeof api.withholding.previewPayment.call>>
function Preview({ data, form }: { data: PreviewData; form: Input }) {
  const total = data.tax + data.soli
  const cheaper = data.without && data.without.tax + data.without.soli < total
  return (
    <div className="rounded-md bg-sunken px-4 py-3 grid gap-1">
      <p>{total ? <>Steuer <strong>{formatEuro(data.tax)}</strong>{data.soli > 0 && <> und Solidaritätszuschlag <strong>{formatEuro(data.soli)}</strong></>}. {form.kept && <>Auszahlung {formatEuro(data.payout)}.</>}</> : <strong>Kein Steuerabzug.</strong>}</p>
      <p className="text-muted">{data.reason}.</p>
      {data.reverseVat > 0 && <p className="text-muted">Die Gegenleistung ist der Rechnungsbetrag mit {formatEuro(data.reverseVat)} Umsatzsteuer (§ 48 Abs. 3 EStG), auch wenn sie nicht auf der Rechnung steht.</p>}
      {cheaper && <p className="text-muted">Ohne Betriebsausgaben wären es nur {formatEuro(data.without!.tax + data.without!.soli)}, weil dann 15 statt 30 % gelten.</p>}
      {total > 0 && !form.kept && <Callout tone="warn">Der Mandant haftet für die nicht einbehaltene Steuer ({form.kind === 'building' ? '§ 48a Abs. 3 EStG' : '§ 50a Abs. 5 Satz 5 EStG'}). Er muss sie trotzdem anmelden und zahlen und kann sie vom Empfänger zurückfordern.</Callout>}
      {data.key?.startsWith('ausland') && !total && <p className="text-muted">Die Anmeldung beim BZSt ist trotzdem nötig, Zufluss am {formatDate(form.paidOn)}.</p>}
    </div>
  )
}
