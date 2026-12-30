import { useEffect, useMemo, useState } from 'react'
import { compactNumber, formatIban, isBic, isIban, isVatId } from '~/core/checks.ts'
import { euCountries } from '~/core/einvoice/ids.ts'
import { api, type ApiError } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { AccountInput, Button, Callout, confirm, DateInput, Field, Fields, Form, NumberInput, Saldo, Select, Sheet, Spinner, Switch, TaxKeyInput, TextArea, TextInput } from '../../kit/index.ts'
import type { PartnerKind, PartnerRow } from './Partners.tsx'

type Draft = Omit<PartnerRow, 'id' | 'clientId' | 'createdAt' | 'balance'>
const empty = (kind: PartnerKind): Draft => ({
  kind, account: '', name: '', contact: null, street: null, zip: null, city: null, country: 'DE', email: null, phone: null, vatId: null, taxNumber: null, iban: null, bic: null, customerNumber: null, termDays: null, discountDays: null, discountPercent: null,
  dunningBlocked: 0, paymentBlocked: 0, mandateRef: null, mandateDate: null, defaultAccount: null, defaultTaxKey: null, notes: null,
})
const memberStates = ['DE', ...euCountries]
const countryNames = new Intl.DisplayNames('de', { type: 'region' })
const countries = [...memberStates, 'CH', 'GB', 'LI', 'NO', 'US', 'TR', 'CN', 'UA', 'RS', 'CA', 'JP'].map((value) => ({ value, label: countryNames.of(value)! })).sort((a, b) => a.label.localeCompare(b.label, 'de'))

/** What is wrong with the numbers people copy from paper. */
export function partnerErrors(d: Draft): Partial<Record<keyof Draft, string>> {
  const prefix = d.country === 'GR' ? 'EL' : d.country
  return {
    ...(d.iban && !isIban(d.iban) && { iban: 'Die Prüfziffer oder die Länge stimmt nicht.' }),
    ...(d.bic && !isBic(d.bic) && { bic: 'Ein BIC hat 8 oder 11 Zeichen.' }),
    ...(d.vatId && memberStates.includes(d.country) && (!isVatId(d.vatId) ? { vatId: `So ist keine USt-IdNr. aufgebaut${d.country === 'DE' ? ' (DE und neun Ziffern)' : ''}.` } : !compactNumber(d.vatId).startsWith(prefix) ? { vatId: `Die Nummer gehört nicht zu ${countryNames.of(d.country)}.` } : {})),
    ...(d.email && !/^\S+@\S+\.\S+$/.test(d.email) && { email: 'Bitte eine vollständige Adresse eintragen.' }),
    ...(d.discountPercent && !d.discountDays && { discountDays: 'Wie viele Tage?' }),
  }
}

export function PartnerForm({ kind, id, onClose }: { kind: PartnerKind; id: number | null; onClose: () => void }) {
  const client = useClient()
  const mayWrite = useCan('rewe:write')
  const list = api.ledger.partners.use({ clientId: client.id, kind })
  const saved = id ? list.data?.find((p) => p.id === id) : null
  const nextAccount = api.ledger.nextPartnerAccount.use(id ? false : { clientId: client.id, kind })
  const [draft, setDraft] = useState<Draft | null>(id ? null : empty(kind))
  const [error, setError] = useState<ApiError | null>(null)
  useEffect(() => {
    if (!saved || draft) return
    const { id: _id, clientId: _clientId, createdAt: _createdAt, balance: _balance, ...rest } = saved
    setDraft({ ...rest, iban: rest.iban && formatIban(rest.iban) })
  }, [saved, draft])

  const errors = useMemo(() => (draft ? partnerErrors(draft) : {}), [draft])
  const save = api.ledger.savePartner.useMutation({ success: 'Adresse gespeichert', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const remove = api.booking.removePartner.useMutation({ success: 'Adresse gelöscht', onSuccess: onClose })
  const twin = draft && draft.name.trim().length > 2 ? list.data?.find((p) => p.id !== id && p.name.trim().toLowerCase() === draft.name.trim().toLowerCase()) : undefined
  const customer = kind === 'customer'

  const submit = () => {
    if (!draft || Object.keys(errors).length) return
    setError(null)
    const text = (v: string | null) => v?.trim() || null
    save.mutate({
      clientId: client.id, id: id ?? undefined,
      partner: {
        ...draft, account: draft.account || undefined, name: draft.name.trim(), contact: text(draft.contact), street: text(draft.street), zip: text(draft.zip), city: text(draft.city), email: text(draft.email), phone: text(draft.phone), taxNumber: text(draft.taxNumber), customerNumber: text(draft.customerNumber),
        vatId: draft.vatId ? compactNumber(draft.vatId) : null, iban: draft.iban ? compactNumber(draft.iban) : null, bic: draft.bic ? compactNumber(draft.bic) : null, mandateRef: text(draft.mandateRef), defaultAccount: draft.defaultAccount || null, defaultTaxKey: draft.defaultTaxKey || null, notes: text(draft.notes),
        dunningBlocked: Boolean(draft.dunningBlocked), paymentBlocked: Boolean(draft.paymentBlocked),
      },
    })
  }
  const askRemove = async () => {
    if (id && (await confirm({ title: `${draft?.name} löschen?`, text: 'Das geht nur, solange auf dem Konto nichts gebucht ist.', action: 'Löschen', danger: true }))) remove.mutate({ clientId: client.id, id })
  }
  if (!draft) return <Sheet open onClose={onClose} title="Adresse">{list.data && !saved ? <Callout tone="plain">Diese Adresse gibt es nicht mehr.</Callout> : <Spinner />}</Sheet>

  const set = (change: Partial<Draft>) => (setError(null), setDraft({ ...draft, ...change }))
  const text = (key: 'contact' | 'street' | 'zip' | 'city' | 'email' | 'phone' | 'vatId' | 'taxNumber' | 'iban' | 'bic' | 'customerNumber' | 'mandateRef', maxLength: number) => ({ value: draft[key], maxLength, disabled: !mayWrite, onChange: (v: string) => set({ [key]: v }) })

  return (
    <Sheet open onClose={onClose} size="lg" title={id ? draft.name || 'Adresse' : customer ? 'Neuer Kunde' : 'Neuer Lieferant'} hint={saved ? <>{draft.account}, Saldo <Saldo cents={saved.balance} /></> : undefined}
      footer={
        <>
          {id && <span className="mr-auto flex gap-2"><Button href={`/konten/${saved?.account}`}>Kontoblatt</Button><Button href={`/op/${saved?.account}`}>Offene Posten</Button></span>}
          {id && mayWrite && saved?.balance === 0 && <Button look="danger" onClick={() => void askRemove()}>Löschen</Button>}
          {mayWrite && <Button look="primary" type="submit" form="partner" busy={save.isPending} disabled={!draft.name.trim() || Object.keys(errors).length > 0}>Speichern</Button>}
        </>
      }>
      <Form id="partner" onSubmit={submit} className="grid gap-6">
        {error && error.field !== 'account' && <Callout tone="bad">{error.message}</Callout>}
        <Fields>
          <Field label="Name" hint={twin && <span className="text-warn">Gibt es schon: {twin.account} {twin.name}</span>}><TextInput autoFocus={!id} disabled={!mayWrite} maxLength={120} value={draft.name} onChange={(name) => set({ name })} /></Field>
          <Field label="Kontonummer" error={error?.field === 'account' && error.message}><TextInput disabled={!mayWrite || Boolean(id)} inputMode="numeric" maxLength={client.accountLength + 1} placeholder={nextAccount.data ? `${nextAccount.data} (nächste freie)` : ''} value={draft.account} onChange={(account) => set({ account: account.replace(/\D/g, '') })} /></Field>
          <Field label="Ansprechpartner"><TextInput {...text('contact', 120)} /></Field>
          <Field label={customer ? 'Kundennummer' : 'Unsere Kundennummer dort'}><TextInput {...text('customerNumber', 40)} /></Field>
          <Field label="Straße und Hausnummer"><TextInput {...text('street', 120)} /></Field>
          <div className="grid grid-cols-[96px_1fr] gap-3"><Field label="PLZ"><TextInput {...text('zip', 12)} /></Field><Field label="Ort"><TextInput {...text('city', 80)} /></Field></div>
          <Field label="Land"><Select disabled={!mayWrite} value={draft.country} onChange={(country) => set({ country })} options={countries.some((c) => c.value === draft.country) ? countries : [...countries, { value: draft.country, label: countryNames.of(draft.country) ?? draft.country }]} /></Field>
          <Field label="E-Mail" error={errors.email}><TextInput type="email" {...text('email', 120)} /></Field>
          <Field label="Telefon"><TextInput type="tel" {...text('phone', 40)} /></Field>
        </Fields>
        <Group title="Steuer und Bank">
          <Field label="USt-IdNr." error={errors.vatId} hint={draft.vatId && !errors.vatId && memberStates.includes(draft.country) ? 'Aufbau stimmt' : undefined}><TextInput {...text('vatId', 20)} /></Field>
          <Field label="Steuernummer"><TextInput {...text('taxNumber', 20)} /></Field>
          <Field label="IBAN" error={errors.iban} hint={draft.iban && !errors.iban ? 'Prüfziffer stimmt' : undefined}><TextInput {...text('iban', 42)} onBlur={() => draft.iban && !errors.iban && set({ iban: formatIban(draft.iban) })} /></Field>
          <Field label="BIC" error={errors.bic}><TextInput {...text('bic', 11)} /></Field>
          {customer && <Field label="Mandatsreferenz (Lastschrift)"><TextInput {...text('mandateRef', 35)} /></Field>}
          {customer && <Field label="Mandat vom"><DateInput disabled={!mayWrite} value={draft.mandateDate} onChange={(mandateDate) => set({ mandateDate })} /></Field>}
        </Group>
        <Group title="Zahlungsbedingungen" columns={3}>
          <Field label="Zahlungsziel in Tagen"><NumberInput digits={0} disabled={!mayWrite} value={draft.termDays} onChange={(v) => set({ termDays: v })} /></Field>
          <Field label="Skonto in Prozent"><NumberInput disabled={!mayWrite} value={draft.discountPercent} onChange={(v) => set({ discountPercent: v })} /></Field>
          <Field label="Skonto bis Tag" error={errors.discountDays}><NumberInput digits={0} disabled={!mayWrite} value={draft.discountDays} onChange={(v) => set({ discountDays: v })} /></Field>
        </Group>
        <Group title="Beim Buchen vorschlagen">
          <Field label="Gegenkonto"><AccountInput only="ledger" disabled={!mayWrite} value={draft.defaultAccount} onChange={(defaultAccount) => set({ defaultAccount })} /></Field>
          <Field label="Steuerschlüssel"><TaxKeyInput disabled={!mayWrite} value={draft.defaultTaxKey} onChange={(defaultTaxKey) => set({ defaultTaxKey })} /></Field>
        </Group>
        <div>
          {customer && <Switch label="Nicht mahnen" disabled={!mayWrite} checked={Boolean(draft.dunningBlocked)} onChange={(v) => set({ dunningBlocked: Number(v) })} />}
          <Switch label="Nicht in Zahlungsvorschläge aufnehmen" disabled={!mayWrite} checked={Boolean(draft.paymentBlocked)} onChange={(v) => set({ paymentBlocked: Number(v) })} />
        </div>
        <Field label="Notiz"><TextArea disabled={!mayWrite} maxLength={4000} value={draft.notes} onChange={(notes) => set({ notes })} /></Field>
      </Form>
    </Sheet>
  )
}

const Group = ({ title, columns = 2, children }: { title: string; columns?: 2 | 3; children: React.ReactNode }) => (
  <section>
    <h3 className="font-semibold mb-2.5">{title}</h3>
    <Fields columns={columns}>{children}</Fields>
  </section>
)
