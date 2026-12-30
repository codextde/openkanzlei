import { useState } from 'react'
import { today } from '~/core/dates.ts'
import { donationKinds, goodsOrigins } from '~/core/industry/nonprofit/receipts.ts'
import { api, type Out } from '../../../api.ts'
import { AccountInput, Button, Checkbox, Combobox, confirm, DateInput, Dialog, Field, Fields, Form, MoneyInput, Select, Switch, TextArea, TextInput } from '../../../kit/index.ts'
import { useRange } from '../../costing/shared.tsx'
import type { Data, Gift } from './Donations.tsx'

export type Draft = Omit<Gift, 'id' | 'receipt' | 'receiptNr' | 'receiptId'> & { id?: number }
export const newGift = (year: { start: string; end: string }): Draft => ({
  date: today() >= year.start && today() <= year.end ? today() : year.end, kind: 'money', amount: 0, donor: '', street: null, zip: null, city: null, partnerId: null, toAssets: 0, goods: null, origin: null, proof: 0, basis: null, note: null, entryId: null,
})
const bookAt = { money: 'Eingegangen auf', goods: 'Konto der Sache', waiver: 'Konto der Aufwendungen', fee: 'Eingegangen auf' }

export function DonationDialog({ draft, donors, onClose, onReceipt }: { draft: Draft; donors: Out<'industry', 'npDonations'>['donors']; onClose: () => void; onReceipt?: () => void }) {
  const { clientId } = useRange()
  const [form, setForm] = useState(draft)
  const [book, setBook] = useState(false)
  const [contra, setContra] = useState('')
  const [wrong, setWrong] = useState<{ field?: string; text: string } | null>(null)
  const set = (change: Partial<Draft>) => setForm({ ...form, ...change })
  const save = api.industry.npSaveDonation.useMutation({ success: 'Gespeichert', onSuccess: onClose, onError: (e) => (setWrong({ field: e.field, text: e.message }), Boolean(e.field)) })
  const remove = api.industry.npRemoveDonation.useMutation({ success: 'Gelöscht', onSuccess: onClose })
  const error = (field: string) => (wrong?.field === field ? wrong.text : undefined)
  const booked = draft.entryId !== null
  const choose = (name: string) => {
    const known: Data['donors'][number] | undefined = donors.find((d) => d.name === name)
    set({ donor: name, ...(known ? { street: known.street, zip: known.zip, city: known.city, partnerId: known.partnerId } : { partnerId: null }) })
  }
  const drop = async () => (await confirm({ title: 'Zuwendung löschen?', text: booked ? 'Eine Buchung, die hier entstanden ist, wird zurückgenommen. Eine Buchung aus der Bank bleibt stehen.' : undefined, action: 'Löschen', danger: true })) && remove.mutate({ clientId, id: draft.id! })
  const { entryId, id, ...values } = form
  const submit = () => {
    if (!form.amount) return setWrong({ field: 'amount', text: 'Geben Sie einen Betrag an.' })
    if (book && !contra) return setWrong({ field: 'contra', text: 'Wählen Sie ein Konto.' })
    save.mutate({
      clientId, id, date: values.date, kind: values.kind, amount: values.amount, donor: values.donor, street: values.street || null, zip: values.zip || null, city: values.city || null, partnerId: values.partnerId, toAssets: values.toAssets === 1, note: values.note || null,
      goods: values.kind === 'goods' ? values.goods || null : null, origin: values.kind === 'goods' ? values.origin : null, proof: values.kind === 'goods' && values.proof === 1, basis: values.kind === 'waiver' ? values.basis || null : null, entryId, contra: book ? contra : null,
    })
  }
  return (
    <Dialog
      open title={id ? 'Zuwendung' : 'Zuwendung erfassen'} onClose={onClose}
      footer={<>{id && <Button look="danger" className="mr-auto" busy={remove.isPending} onClick={() => void drop()}>Löschen</Button>}{onReceipt ? <Button onClick={onReceipt}>Bestätigung ausstellen</Button> : <Button onClick={onClose}>Abbrechen</Button>}<Button look="primary" type="submit" form="np-gift" busy={save.isPending}>Speichern</Button></>}
    >
      <Form id="np-gift" onSubmit={submit}>
        <Fields>
          <Field label="Art" className="sm:col-span-2"><Select value={form.kind} disabled={booked && Boolean(id)} onChange={(kind) => set({ kind })} options={donationKinds} /></Field>
          <Field label="Datum" error={error('date')}><DateInput value={form.date} onChange={(date) => date && set({ date })} /></Field>
          <Field label={form.kind === 'goods' ? 'Wert' : 'Betrag'} error={error('amount')} hint={booked ? 'Wie gebucht' : form.kind === 'goods' ? 'Gemeiner Wert, bei Betriebsvermögen der Entnahmewert mit Umsatzsteuer' : undefined}><MoneyInput value={form.amount || null} disabled={booked} onChange={(amount) => set({ amount: amount ?? 0 })} /></Field>
          <Field label="Zuwendender" className="sm:col-span-2" hint="Wer schon gespendet hat oder Mitglied ist, bringt die Anschrift mit" error={error('donor')}><Combobox free value={form.donor} onChange={choose} options={donors.map((d) => ({ value: d.name, label: d.name, note: d.city ?? undefined }))} /></Field>
          <Field label="Straße und Hausnummer" className="sm:col-span-2"><TextInput value={form.street} onChange={(street) => set({ street })} /></Field>
          <Field label="PLZ"><TextInput inputMode="numeric" value={form.zip} onChange={(zip) => set({ zip })} /></Field>
          <Field label="Ort"><TextInput value={form.city} onChange={(city) => set({ city })} /></Field>
          {form.kind === 'goods' && (
            <>
              <Field label="Beschreibung der Sache" className="sm:col-span-2" hint="Alter, Zustand, Kaufpreis. Steht so in der Bestätigung."><TextArea rows={3} value={form.goods} onChange={(goods) => set({ goods })} /></Field>
              <Field label="Herkunft" className="sm:col-span-2"><Select value={form.origin} onChange={(origin) => set({ origin: origin || null })} options={goodsOrigins} /></Field>
            </>
          )}
          {form.kind === 'waiver' && <Field label="Anspruch, auf den verzichtet wurde" className="sm:col-span-2" hint="Vertrag, Satzung oder Beschluss, geschlossen vor der Tätigkeit" error={error('basis')}><TextInput value={form.basis} onChange={(basis) => set({ basis })} /></Field>}
          <Field label="Bemerkung" className="sm:col-span-2"><TextInput value={form.note} onChange={(note) => set({ note })} /></Field>
        </Fields>
        <div className="mt-3 grid gap-0.5">
          {form.kind === 'goods' && <Checkbox checked={form.proof === 1} onChange={(on) => set({ proof: Number(on) })} label="Rechnung oder Gutachten zum Wert liegt vor" />}
          {(form.kind === 'money' || form.kind === 'goods') && <Checkbox checked={form.toAssets === 1} onChange={(on) => set({ toAssets: Number(on) })} label="Nach dem Willen des Zuwendenden für das Vermögen (§ 62 Abs. 3 AO)" />}
        </div>
        {!booked && (
          <div className="mt-3">
            <Switch checked={book} onChange={setBook} label="Auch buchen" hint="Ausgeschaltet lassen, wenn die Buchung schon vorhanden ist." />
            {book && <div className="mt-3"><Field label={bookAt[form.kind]} error={error('contra')}><AccountInput only="ledger" value={contra} onChange={setContra} /></Field></div>}
          </div>
        )}
      </Form>
    </Dialog>
  )
}
