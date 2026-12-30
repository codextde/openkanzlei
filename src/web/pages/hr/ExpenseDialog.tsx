import { useState } from 'react'
import { today } from '~/core/dates.ts'
import { ApiError } from '../../api.ts'
import { Badge, Button, Callout, Checkbox, DateInput, Dialog, DropZone, Field, Fields, Form, MoneyInput, Segmented, Select, TextArea, TextInput } from '../../kit/index.ts'
import type { Expense, ExpenseValues, TripPort } from './TripBody.tsx'
import type { Trip } from './parts.tsx'

type Kind = Expense['kind']
export const expenseLabels: Record<Kind, string> = { hotel: 'Übernachtung', train: 'Bahn, Bus', taxi: 'Taxi', flight: 'Flug', rental: 'Mietwagen', fuel: 'Tanken', parking: 'Parken, Maut', hospitality: 'Bewirtung von Geschäftsfreunden', other: 'Sonstiges' }
/** Usual VAT of a receipt of this kind. */
const usual: Record<Kind, 7 | 19 | null> = { hotel: 7, train: 7, taxi: 7, flight: null, rental: 19, fuel: 19, parking: 19, hospitality: 7, other: 19 }
export const receiptTypes = 'image/jpeg,image/png,application/pdf'

/** One receipt: a photo, an amount, and what the tax office wants to know. */
export function ExpenseDialog({ expense: e, trip, port, onClose }: { expense?: Expense; trip: Trip['trip']; port: TripPort; onClose: () => void }) {
  const [v, setV] = useState({
    kind: e?.kind ?? ('hotel' as Kind), text: e?.text ?? '', abroad: e?.abroad ?? trip.days.some((d) => d.country !== 'Deutschland'), paidBy: e?.paidBy ?? ('employee' as const), documentId: e?.documentId ?? null, currency: e?.currency ?? 'EUR',
    guests: e?.guests ?? '', occasion: e?.occasion ?? '', place: e?.place ?? '',
  })
  const [day, setDay] = useState<string | null>(e?.day ?? trip.start.slice(0, 10))
  const [amount, setAmount] = useState<number | null>(e?.amount ?? null)
  const [fx, setFx] = useState<number | null>(e?.fxAmount ?? null)
  const [tip, setTip] = useState<number | null>(e?.tip || null)
  /** Gross amounts by rate; until somebody types them they follow the kind. */
  const [taxed, setTaxed] = useState<{ 7: number | null; 19: number | null } | null>(e ? { 7: e.rates.find((r) => r.rate === 7)?.gross ?? null, 19: e.rates.find((r) => r.rate === 19)?.gross ?? null } : null)
  const [file, setFile] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ field?: string; message: string } | null>(null)
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch })
  const at = (field: string) => (error?.field === field ? error.message : undefined)
  const net = Math.max(0, (amount ?? 0) - (tip ?? 0))
  const rates = taxed ?? { 7: usual[v.kind] === 7 ? net || null : null, 19: usual[v.kind] === 19 ? net || null : null }
  const guard = async (run: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    await run().catch((x) => setError(x instanceof ApiError ? x : { message: 'Das hat nicht geklappt.' }))
    setBusy(false)
  }
  const save = () => {
    if (!amount || !day) return
    const values: ExpenseValues = {
      ...v, text: v.text || null, guests: v.guests || null, occasion: v.occasion || null, place: v.place || null, day, amount, tip: v.kind === 'hospitality' ? (tip ?? 0) : 0, currency: v.currency.toUpperCase() || 'EUR', fxAmount: v.currency.toUpperCase() !== 'EUR' ? fx : null,
      rates: v.abroad ? [] : ([7, 19] as const).filter((r) => rates[r]).map((r) => ({ rate: r, gross: rates[r]! })),
    }
    void guard(async () => (await port.saveExpense(trip.id, values, e?.id), onClose()))
  }
  return (
    <Dialog open title={e ? 'Beleg ändern' : 'Beleg'} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="expense" busy={busy} disabled={!amount || !day}>Speichern</Button></>}>
      <Form id="expense" onSubmit={save} className="grid grid-cols-1 gap-3.5">
        <DropZone compact multiple={false} accept={receiptTypes} busy={busy} onFiles={([f]) => f && void guard(async () => (set({ documentId: await port.upload(f) }), setFile(f.name)))}>{v.documentId ? 'Beleg ersetzen' : 'Beleg fotografieren oder auswählen'}</DropZone>
        {v.documentId && <div><Badge tone="good">{file ?? 'Beleg liegt vor'}</Badge></div>}
        {at('documentId') && <Callout tone="bad">{at('documentId')}</Callout>}
        <Fields>
          <Field label="Art"><Select value={v.kind} onChange={(kind) => (setTaxed(null), set({ kind }))} options={expenseLabels} /></Field>
          <Field label="Tag"><DateInput value={day} reference={trip.start.slice(0, 10) || today()} onChange={setDay} /></Field>
          <Field label="Betrag in Euro" error={at('amount')}><MoneyInput value={amount} onChange={setAmount} /></Field>
          <Field label="Wofür (freiwillig)"><TextInput value={v.text} onChange={(text) => set({ text })} placeholder={v.kind === 'hotel' ? 'Name des Hotels' : ''} /></Field>
        </Fields>
        <Segmented value={v.paidBy} onChange={(paidBy) => set({ paidBy })} items={[{ value: 'employee', label: 'Selbst bezahlt' }, { value: 'company', label: 'Von der Firma bezahlt' }]} />
        <Checkbox checked={v.abroad} onChange={(abroad) => set({ abroad })} label="Ausländischer Beleg" />
        {v.abroad ? (
          <Fields><Field label="Währung"><TextInput maxLength={3} value={v.currency} onChange={(currency) => set({ currency: currency.toUpperCase() })} /></Field>{v.currency !== 'EUR' && <Field label={`Betrag in ${v.currency}`}><MoneyInput value={fx} onChange={setFx} /></Field>}</Fields>
        ) : (
          <Fields>
            <Field label="Davon mit 7 % Umsatzsteuer" hint={v.kind === 'hotel' || v.kind === 'hospitality' ? 'Wie auf der Rechnung: Übernachtung und Speisen 7 %, Getränke und Parken 19 %.' : undefined}><MoneyInput value={rates[7]} onChange={(x) => setTaxed({ ...rates, 7: x })} /></Field>
            <Field label="Davon mit 19 % Umsatzsteuer"><MoneyInput value={rates[19]} onChange={(x) => setTaxed({ ...rates, 19: x })} /></Field>
          </Fields>
        )}
        {v.kind === 'hospitality' && (
          <>
            <Field label="Ort" error={at('place')}><TextInput value={v.place} onChange={(place) => set({ place })} placeholder="Gasthof Post, Crailsheim" /></Field>
            <Field label="Alle Teilnehmer mit Firma, auch Sie selbst" error={at('guests')}><TextArea rows={2} value={v.guests} onChange={(guests) => set({ guests })} /></Field>
            <Fields><Field label="Anlass" error={at('occasion')} hint="„Arbeitsessen“ genügt dem Finanzamt nicht."><TextInput value={v.occasion} onChange={(occasion) => set({ occasion })} placeholder="Angebot Empfangstheke" /></Field><Field label="Trinkgeld im Betrag"><MoneyInput value={tip} onChange={setTip} /></Field></Fields>
          </>
        )}
        {error && !['amount', 'place', 'guests', 'occasion', 'documentId'].includes(error.field ?? '') && <Callout tone="bad">{error.message}</Callout>}
      </Form>
    </Dialog>
  )
}
