import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Combobox, Field, MoneyInput, TextInput } from '../../kit/index.ts'
import type { FormProps } from './recordFields.tsx'

/** Professional pension scheme: its premium, who it is and the number of the member there. */
export function FundFields({ r, set, disabled }: FormProps) {
  const client = useClient()
  const inFund = r.pensionFund > 0
  const { data } = api.payroll.professionalFunds.use(inFund && { clientId: client.id })
  const fund = data?.find((f) => f.id === r.pensionFundOffice)
  return (
    <>
      <Field label="Versorgungswerk im Monat" hint="Nur bei Befreiung von der Rentenversicherung"><MoneyInput value={r.pensionFund} onChange={(v) => set({ pensionFund: v ?? 0 })} disabled={disabled} /></Field>
      {inFund && <Field label="Versorgungswerk" hint={fund?.off ? 'Nimmt keine Dateien an: Bitte melden Sie ihm auf dem eigenen Weg' : 'Bekommt eine Kopie jeder Meldung und jeden Monat Entgelt und Beitrag'}><Combobox value={r.pensionFundOffice} onChange={(v) => set({ pensionFundOffice: v || null })} options={(data ?? []).map((f) => ({ value: f.id, label: f.name }))} placeholder="Beruf und Land" disabled={disabled} /></Field>}
      {inFund && <Field label="Mitgliedsnummer Versorgungswerk" hint={fund ? `Vor der letzten Ziffer steht darin die ${fund.nr}` : undefined}><TextInput value={r.pensionFundNumber} onChange={(v) => set({ pensionFundNumber: v || null })} disabled={disabled} /></Field>}
    </>
  )
}
