import { useState } from 'react'
import type { State } from '~/core/tax/est.ts'
import type { LegalForm } from '~/server/module.ts'
import { api } from '../../api.ts'
import { type ClientInfo, useClient } from '../../context.tsx'
import { Button, Callout, DateInput, Field, Fields, Form, NumberInput, Select, Sheet, Switch, TextArea, TextInput } from '../../kit/index.ts'
import { charts, inRegister, legalForms, paysTradeTax, profitMethods, vatMethods, vatPeriods } from './legal.ts'
import { TradeRateHint } from '../propertyTax/Municipal.tsx'
import { TaxFields } from './TaxFields.tsx'

export type Section = 'company' | 'tax' | 'books' | 'bank' | 'mandate'
const titles: Record<Section, string> = { company: 'Unternehmen', tax: 'Steuern', books: 'Buchführung', bank: 'Bank und Register', mandate: 'Mandat' }
const keys = {
  company: ['number', 'name', 'legalForm', 'industry', 'contact', 'street', 'zip', 'city', 'country', 'email', 'phone'],
  tax: ['state', 'taxNumber', 'taxOffice', 'taxId', 'vatId', 'vatMethod', 'vatPeriod', 'vatExtension', 'tradeTaxRate'],
  books: ['profitMethod'],
  bank: ['bankName', 'iban', 'bic', 'creditorId', 'registerCourt', 'registerNumber'],
  mandate: ['since', 'until', 'notes'],
} as const satisfies Record<Section, readonly (keyof ClientInfo)[]>

/** One section of the master data; only its fields are sent. */
export function MasterForm({ section, onClose }: { section: Section; onClose: () => void }) {
  const client = useClient()
  const [form, setForm] = useState<ClientInfo>(client)
  const [error, setError] = useState<{ field?: string; text: string }>()
  const set = (change: Partial<ClientInfo>) => setForm((f) => ({ ...f, ...change }))
  const options = { onSuccess: onClose, onError: (e: { field?: string; message: string }) => (setError({ field: e.field, text: e.message }), true) }
  const save = api.clients.update.useMutation({ success: 'Gespeichert', ...options })
  const basis = api.clients.setBasis.useMutation({ onError: options.onError })
  const text = (key: keyof ClientInfo, label: string, extra: { hint?: string; placeholder?: string } = {}) => (
    <Field label={label} hint={extra.hint} error={error?.field === key && error.text}><TextInput value={form[key] as string | null} placeholder={extra.placeholder} onChange={(v) => set({ [key]: v })} /></Field>
  )
  const submit = () => {
    setError(undefined)
    const changes = Object.fromEntries(keys[section].filter((k) => form[k] !== client[k]).map((k) => [k, form[k] === '' ? null : form[k]]))
    const update = () => (Object.keys(changes).length ? save.mutate({ clientId: client.id, ...changes }) : onClose())
    if (section === 'books' && (form.chart !== client.chart || form.accountLength !== client.accountLength)) basis.mutate({ clientId: client.id, chart: form.chart, accountLength: form.accountLength }, { onSuccess: update })
    else update()
  }
  return (
    <Sheet open title={titles[section]} hint={client.name} onClose={onClose} footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="master" busy={save.isPending || basis.isPending}>Speichern</Button></>}>
      <Form id="master" onSubmit={submit} className="grid gap-4">
        {section === 'company' && (
          <Fields>
            <Field label="Nummer" error={error?.field === 'number' && error.text}><NumberInput digits={0} value={form.number} onChange={(n) => n && set({ number: n })} /></Field>
            <Field label="Rechtsform"><Select value={form.legalForm} onChange={(legalForm: LegalForm) => set({ legalForm })} options={legalForms} /></Field>
            {text('name', 'Name')}{text('contact', 'Ansprechperson')}{text('street', 'Straße')}
            <div className="grid grid-cols-[110px_1fr] gap-3">{text('zip', 'PLZ')}{text('city', 'Ort')}</div>
            {text('email', 'E-Mail')}{text('phone', 'Telefon')}{text('industry', 'Branche')}
          </Fields>
        )}
        {section === 'tax' && (
          <>
            <Fields>
              <TaxFields value={form} onChange={(c) => set(c as Partial<ClientInfo>)} />
              {text('taxId', 'Identifikationsnummer', { hint: 'Elf Ziffern, nur bei Personen.' })}
              {text('vatId', 'USt-IdNr.', { placeholder: 'DE' })}
              {paysTradeTax(form.legalForm) && <Field label="Hebesatz der Gemeinde" hint={<>In Prozent.<TradeRateHint state={form.state as State} place={form.city ?? ''} value={form.tradeTaxRate} onTake={(tradeTaxRate) => set({ tradeTaxRate })} /></>}><NumberInput digits={0} value={form.tradeTaxRate} onChange={(tradeTaxRate) => set({ tradeTaxRate })} /></Field>}
              <Field label="Umsatzsteuer"><Select value={form.vatMethod} onChange={(vatMethod) => set({ vatMethod, vatPeriod: vatMethod === 'none' ? 'none' : form.vatPeriod })} options={vatMethods} /></Field>
              <Field label="Voranmeldung"><Select value={form.vatPeriod} disabled={form.vatMethod === 'none'} onChange={(vatPeriod) => set({ vatPeriod })} options={vatPeriods} /></Field>
            </Fields>
            {['month', 'quarter'].includes(form.vatPeriod) && <Switch checked={form.vatExtension} onChange={(vatExtension) => set({ vatExtension })} label="Dauerfristverlängerung" hint="Ein Monat mehr Zeit für jede Voranmeldung (§ 46 UStDV)." />}
            {form.vatMethod !== client.vatMethod && <Callout tone="warn">Der Wechsel zwischen Soll und Ist gilt für neue Buchungen. Bitte nur zum Beginn eines Jahres ändern.</Callout>}
          </>
        )}
        {section === 'books' && (
          <Fields>
            <Field label="Gewinnermittlung"><Select value={form.profitMethod} onChange={(profitMethod) => set({ profitMethod })} options={profitMethods} /></Field>
            <Field label="Kontenrahmen" hint="Nur änderbar, solange nichts gebucht ist."><Select value={form.chart} onChange={(chart) => set({ chart })} options={charts} /></Field>
            <Field label="Stellen der Sachkonten" hint="Nur änderbar, solange nichts gebucht ist."><Select value={form.accountLength} onChange={(accountLength) => set({ accountLength })} options={[4, 5, 6, 7, 8].map((n) => ({ value: n, label: String(n) }))} /></Field>
          </Fields>
        )}
        {section === 'bank' && (
          <Fields>
            {text('bankName', 'Bank')}{text('iban', 'IBAN')}{text('bic', 'BIC')}{text('creditorId', 'Gläubiger-ID', { hint: 'Für SEPA-Lastschriften.' })}
            {inRegister(form.legalForm) && text('registerCourt', 'Registergericht')}{inRegister(form.legalForm) && text('registerNumber', 'Registernummer', { placeholder: 'HRB' })}
          </Fields>
        )}
        {section === 'mandate' && (
          <>
            <Fields>
              <Field label="Mandant seit"><DateInput value={form.since} onChange={(since) => set({ since })} /></Field>
              <Field label="Mandat bis" hint="Ab hier läuft die Aufbewahrung der Handakte."><DateInput value={form.until} onChange={(until) => set({ until })} /></Field>
            </Fields>
            <Field label="Notizen" hint="Sieht nur die Kanzlei."><TextArea rows={8} value={form.notes} onChange={(notes) => set({ notes })} /></Field>
          </>
        )}
        {error && <Callout tone="bad">{error.text}</Callout>}
      </Form>
    </Sheet>
  )
}
