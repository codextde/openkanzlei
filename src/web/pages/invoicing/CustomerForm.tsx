import { useState } from 'react'
import { taxCaseInfo, type TaxCase } from '~/core/einvoice/sales.ts'
import type { CustomerInput } from '~/server/modules/invoicing/customers.ts'
import { api, ApiError } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Combobox, DateInput, Details, Field, Fields, Form, MoneyInput, NumberInput, Select, Sheet, TextArea, TextInput } from '../../kit/index.ts'
import { countries, type Customer } from './shared.tsx'

const blank: CustomerInput = {
  name: '', contact: null, street: null, zip: null, city: null, country: 'DE', email: null, phone: null, vatId: null, customerNumber: null, termDays: null, discountDays: null, discountPercent: null, iban: null, bic: null, mandateRef: null, mandateDate: null, notes: null,
  priceListId: null, rebate: null, language: null, format: null, buyerReference: null, taxCase: null, paymentMeans: null, delivery: {}, creditLimit: null,
}
const inputOf = (c: Customer): CustomerInput => Object.fromEntries(Object.keys(blank).map((k) => [k, c[k as keyof Customer]])) as CustomerInput
export const formats = { zugferd: 'PDF mit Rechnungsdaten (ZUGFeRD)', xrechnung: 'XRechnung (Behörden)', pdf: 'Nur PDF' }
export const means = { transfer: 'Überweisung', debit: 'Lastschrift', cash: 'Bar', card: 'Karte', online: 'Online bezahlt', none: 'Ohne Angabe' }
const caseLabels = Object.fromEntries(Object.entries(taxCaseInfo).map(([k, v]) => [k, v.label])) as Record<TaxCase, string>

/** Name and address first; everything else is optional. */
export function CustomerSheet({ customer, name, onClose, onSaved }: { customer: Customer | null; name?: string; onClose: () => void; onSaved?: (id: number) => void }) {
  const client = useClient()
  const settings = api.invoicing.settings.use({ clientId: client.id })
  const lists = api.invoicing.priceLists.use({ clientId: client.id })
  const [form, setForm] = useState<CustomerInput>(() => (customer ? inputOf(customer) : { ...blank, name: name ?? '' }))
  const [error, setError] = useState<ApiError | null>(null)
  const save = api.invoicing.saveCustomer.useMutation({ success: 'Gespeichert', onSuccess: ({ id }) => (onSaved?.(id), onClose()), onError: (e) => (setError(e), Boolean(e.field)) })
  const set = (change: Partial<CustomerInput>) => (setForm({ ...form, ...change }), setError(null))
  const text = (key: keyof CustomerInput, label: string, more: object = {}) => <Field label={label} error={error?.field === key && error.message}><TextInput {...more} value={form[key] as string | null} onChange={(v) => set({ [key]: v || null })} /></Field>
  const foreign = form.country !== 'DE'
  return (
    <Sheet open onClose={onClose} title={customer ? customer.name : 'Neuer Kunde'} hint={customer && `Debitor ${customer.account}`} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="customer" busy={save.isPending}>Speichern</Button></>}>
      <Form id="customer" onSubmit={() => save.mutate({ clientId: client.id, id: customer?.id, customer: { ...form, name: form.name.trim() } })} className="grid gap-5">
        <Fields columns={1}>
          <Field label="Name oder Firma" error={error?.field === 'name' && error.message}><TextInput autoFocus value={form.name} onChange={(v) => set({ name: v })} /></Field>
          <Field label="Straße und Hausnummer"><TextInput value={form.street} onChange={(v) => set({ street: v || null })} /></Field>
        </Fields>
        <div className="grid grid-cols-[110px_1fr] gap-4">{text('zip', 'PLZ')}{text('city', 'Ort')}</div>
        <Fields>
          <Field label="Land"><Combobox value={form.country} options={Object.entries(countries).map(([value, label]) => ({ value, label }))} onChange={(country) => set({ country: country || 'DE' })} /></Field>
          {text('vatId', 'USt-IdNr.', { placeholder: foreign ? 'Für steuerfreie Lieferungen nötig' : '' })}
          {text('email', 'E-Mail für Rechnungen', { type: 'email' })}
          {text('contact', 'Ansprechpartner')}
        </Fields>
        <Details label="Zahlung, Preise und E-Rechnung" open={Boolean(customer)}>
          <Fields>
            <Field label="Zahlungsziel in Tagen"><NumberInput digits={0} placeholder={String(settings.data?.termDays ?? 14)} value={form.termDays} onChange={(v) => set({ termDays: v })} /></Field>
            <Field label="Skonto"><div className="flex items-center gap-2"><NumberInput aria-label="Prozent" placeholder="%" value={form.discountPercent} onChange={(v) => set({ discountPercent: v })} /><span className="text-muted whitespace-nowrap">% bei</span><NumberInput aria-label="Tage" digits={0} placeholder="Tage" value={form.discountDays} onChange={(v) => set({ discountDays: v })} /><span className="text-muted">Tagen</span></div></Field>
            <Field label="Kreditlimit" hint="Darüber warnt jede neue Rechnung."><MoneyInput placeholder="Kein Limit" value={form.creditLimit} onChange={(v) => set({ creditLimit: v })} /></Field>
            <Field label="Rabatt auf alles in %"><NumberInput value={form.rebate} onChange={(v) => set({ rebate: v })} /></Field>
            <Field label="Preisliste"><Select value={form.priceListId} empty="Standardpreise" options={(lists.data ?? []).map((l) => ({ value: l.id, label: l.name }))} onChange={(v) => set({ priceListId: v || null })} /></Field>
            <Field label="Zahlungsart"><Select value={form.paymentMeans} empty="Überweisung" options={means} onChange={(v) => set({ paymentMeans: v || null })} /></Field>
            <Field label="Rechnungsformat"><Select value={form.format} empty={`Wie eingestellt: ${formats[settings.data?.format ?? 'zugferd']}`} options={formats} onChange={(v) => set({ format: v || null })} /></Field>
            {text('buyerReference', 'Leitweg-ID oder Referenz')}
            <Field label="Sprache"><Select value={form.language} empty="Nach dem Land" options={{ de: 'Deutsch', en: 'Englisch' }} onChange={(v) => set({ language: v || null })} /></Field>
            <Field label="Umsatzsteuer"><Select value={form.taxCase} empty="Nach Land und USt-IdNr." options={caseLabels} onChange={(v) => set({ taxCase: v || null })} /></Field>
            {text('customerNumber', 'Kundennummer', { placeholder: customer?.account })}
            {text('phone', 'Telefon')}
          </Fields>
          {form.paymentMeans === 'debit' && <div className="mt-3.5"><Fields>{text('iban', 'IBAN des Kunden')}{text('bic', 'BIC')}{text('mandateRef', 'Mandatsreferenz')}<Field label="Mandat vom"><DateInput value={form.mandateDate} onChange={(v) => set({ mandateDate: v })} /></Field></Fields></div>}
        </Details>
        <Details label="Andere Lieferadresse und Notiz" open={Boolean(form.delivery.street || form.notes)}>
          <Fields>
            {(['name', 'street', 'zip', 'city'] as const).map((k) => <Field key={k} label={{ name: 'Name', street: 'Straße', zip: 'PLZ', city: 'Ort' }[k]}><TextInput value={form.delivery[k]} onChange={(v) => set({ delivery: { ...form.delivery, [k]: v } })} /></Field>)}
          </Fields>
          <Field label="Notiz" className="mt-3.5"><TextArea rows={3} value={form.notes} onChange={(v) => set({ notes: v || null })} /></Field>
        </Details>
      </Form>
    </Sheet>
  )
}
