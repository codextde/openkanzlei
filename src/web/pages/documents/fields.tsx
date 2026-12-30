import { formatDate } from '~/core/dates.ts'
import { formatCents, round } from '~/core/money.ts'
import type { DocumentType, TypeField } from '~/server/modules/documents/types.ts'
import { DateInput, MoneyInput, NumberInput, Select, TextInput } from '../../kit/index.ts'

/** Values of own fields are stored as text that sorts: 2030-12-31, 1850.00. */
export function showValue(field: TypeField, value: string | null | undefined): string {
  if (!value) return ''
  if (field.type === 'date') return formatDate(value)
  if (field.type === 'money') return formatCents(round(Number(value) * 100))
  return field.type === 'number' ? value.replace('.', ',') : value
}

export function FieldInput({ field, value, onChange, empty = 'Keine Angabe', ...rest }: { field: TypeField; value: string | undefined; onChange: (value: string) => void; empty?: string; disabled?: boolean; 'aria-label'?: string; placeholder?: string }) {
  if (field.type === 'date') return <DateInput {...rest} value={value || null} onChange={(date) => onChange(date ?? '')} />
  if (field.type === 'money') return <MoneyInput {...rest} value={value ? round(Number(value) * 100) : null} onChange={(cents) => onChange(cents === null ? '' : (cents / 100).toFixed(2))} />
  if (field.type === 'number') return <NumberInput {...rest} digits={6} value={value ? Number(value) : null} onChange={(n) => onChange(n === null ? '' : String(n))} />
  if (field.type === 'choice') return <Select {...rest} value={value ?? ''} empty={empty} options={Object.fromEntries(field.options.map((o) => [o, o]))} onChange={(v: string) => onChange(v)} />
  return <TextInput {...rest} value={value} onChange={onChange} maxLength={300} />
}

export interface Range {
  field?: string
  from?: string
  to?: string
}
/** Narrows a list down by one field of the own type. Words in a field are found by the search. */
export function FieldFilter({ type, value, onChange }: { type: DocumentType; value: Range; onChange: (range: Range) => void }) {
  const fields = type.fields.filter((f) => f.type !== 'text')
  const chosen = fields.find((f) => f.key === value.field)
  if (fields.length === 0) return null
  return (
    <>
      <div className="w-40"><Select aria-label="Feld" value={value.field ?? ''} empty="Nach Feld filtern" options={Object.fromEntries(fields.map((f) => [f.key, f.label]))} onChange={(field: string) => onChange(field ? { field } : {})} /></div>
      {chosen?.type === 'choice' && <div className="w-40"><FieldInput field={chosen} empty="Alle" aria-label={chosen.label} value={value.from} onChange={(v) => onChange({ field: chosen.key, from: v, to: v })} /></div>}
      {chosen && chosen.type !== 'choice' && (
        <>
          <div className="w-32"><FieldInput field={chosen} aria-label={`${chosen.label} von`} placeholder="von" value={value.from} onChange={(from) => onChange({ ...value, from })} /></div>
          <div className="w-32"><FieldInput field={chosen} aria-label={`${chosen.label} bis`} placeholder="bis" value={value.to} onChange={(to) => onChange({ ...value, to })} /></div>
        </>
      )}
    </>
  )
}
