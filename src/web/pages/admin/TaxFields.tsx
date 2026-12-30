import { useEffect } from 'react'
import { api } from '../../api.ts'
import { Combobox, Field, Select, TextInput } from '../../kit/index.ts'

interface Value {
  state: string
  taxNumber: string | null | undefined
  taxOffice: string | null | undefined
}

/** State, tax office and tax number belong together: the number is checked with the rule of the state, and it names the office. */
export function TaxFields({ value, onChange }: { value: Value; onChange: (change: Partial<Value>) => void }) {
  const list = api.clients.taxOffices.use()
  const number = value.taxNumber?.trim() ?? ''
  const check = api.clients.checkTaxNumber.use(number.replace(/\D/g, '').length >= 7 ? { taxNumber: number, state: value.state, taxOffice: value.taxOffice } : false, { keepPrevious: false })
  const found = check.data?.ok ? check.data.office?.nr : undefined
  useEffect(() => {
    if (found && found !== value.taxOffice) onChange({ taxOffice: found })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found])
  const state = list.data?.states.find((s) => s.value === value.state)
  return (
    <>
      <Field label="Bundesland"><Select value={value.state} onChange={(s) => onChange({ state: s, taxOffice: null })} options={(list.data?.states ?? []).map(({ value: v, label }) => ({ value: v, label }))} /></Field>
      <Field label="Steuernummer" hint={check.data?.ok ? `Prüfziffer stimmt, Finanzamt ${check.data.office?.name}.` : state && `Wie auf dem Bescheid, zum Beispiel ${state.example}.`} error={number && check.data && !check.data.ok && check.data.problem}><TextInput value={value.taxNumber} onChange={(taxNumber) => onChange({ taxNumber })} /></Field>
      <Field label="Finanzamt"><Combobox value={value.taxOffice} onChange={(taxOffice) => onChange({ taxOffice: taxOffice || null })} options={(list.data?.offices ?? []).filter((o) => o.state === value.state).map((o) => ({ value: o.nr, label: o.name }))} placeholder="Nummer oder Name" /></Field>
    </>
  )
}
