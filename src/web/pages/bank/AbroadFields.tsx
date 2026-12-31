import type { Abroad } from '~/core/bank/abroad.ts'
import { countries } from '~/core/einvoice/rules/code-lists.ts'
import { Combobox, Field, Fields, Select, TextInput } from '../../kit/index.ts'

const names = new Intl.DisplayNames('de', { type: 'region', fallback: 'none' })
const countryOptions = countries.split(' ').flatMap((value) => (/^[A-Z]{2}$/.test(value) && value !== 'XI' ? { value, label: names.of(value) ?? value } : [])).sort((a, b) => a.label.localeCompare(b.label, 'de'))
export const currencies = ['EUR', 'USD', 'CHF', 'GBP', 'PLN', 'CZK', 'DKK', 'SEK', 'NOK', 'HUF', 'RON', 'TRY', 'JPY', 'CNY', 'CAD', 'AUD']
export const chargeNames: Record<Abroad['charges'], string> = { SHA: 'Geteilt, jeder zahlt seine Bank', OUR: 'Wir zahlen alle Entgelte', BEN: 'Der Empfänger zahlt alle Entgelte' }
export const noAbroad: Abroad = { charges: 'SHA', street: '', zip: '', city: '', country: '', bank: null }

/** What a payment outside of SEPA needs besides name, account and amount. */
export function AbroadFields({ value, bic, disabled, onChange, onBic }: { value: Abroad; bic: string; disabled: boolean; onChange: (value: Abroad) => void; onBic: (bic: string) => void }) {
  const set = (change: Partial<Abroad>) => onChange({ ...value, ...change })
  const bank = value.bank ?? { name: '', city: '', country: '' }
  const setBank = (change: Partial<typeof bank>) => {
    const next = { ...bank, ...change }
    set({ bank: next.name || next.city || next.country ? next : null })
  }
  return (
    <section className="grid gap-3.5 border-y border-line py-4">
      <h3 className="font-semibold">Auslandszahlung</h3>
      <Field label="Straße"><TextInput value={value.street} disabled={disabled} maxLength={70} onChange={(street) => set({ street })} /></Field>
      <Fields>
        <Field label="Postleitzahl"><TextInput value={value.zip} disabled={disabled} maxLength={16} onChange={(zip) => set({ zip })} /></Field>
        <Field label="Ort"><TextInput value={value.city} disabled={disabled} maxLength={35} onChange={(city) => set({ city })} /></Field>
      </Fields>
      <Field label="Land"><Combobox value={value.country} disabled={disabled} options={countryOptions} onChange={(country) => set({ country })} /></Field>
      <Field label="BIC der Bank" hint={bic ? undefined : 'Ohne BIC tragen Sie darunter die Bank ein.'}><TextInput value={bic} disabled={disabled} maxLength={11} autoComplete="off" onChange={(text) => onBic(text.toUpperCase().replace(/\s/g, ''))} /></Field>
      {!bic && (
        <>
          <Field label="Name der Bank"><TextInput value={bank.name} disabled={disabled} maxLength={70} onChange={(name) => setBank({ name })} /></Field>
          <Fields>
            <Field label="Ort der Bank"><TextInput value={bank.city} disabled={disabled} maxLength={35} onChange={(city) => setBank({ city })} /></Field>
            <Field label="Land der Bank"><Combobox value={bank.country} disabled={disabled} options={countryOptions} onChange={(country) => setBank({ country })} /></Field>
          </Fields>
        </>
      )}
      <Field label="Entgelte der Banken"><Select value={value.charges} disabled={disabled} onChange={(charges) => set({ charges })} options={Object.entries(chargeNames).map(([v, label]) => ({ value: v as Abroad['charges'], label }))} /></Field>
    </section>
  )
}
