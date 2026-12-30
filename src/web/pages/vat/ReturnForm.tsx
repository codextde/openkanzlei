import { useState } from 'react'
import { formatCents, formatWhole } from '~/core/money.ts'
import { fieldTax } from '~/core/vat/form.ts'
import type { Out } from '../../api.ts'
import { Card, cx, Switch } from '../../kit/index.ts'

export type Period = Out<'vat', 'period'>
type Field = Period['fields'][number]
interface Line {
  field: Field
  base: number | null
  tax: number | null
}

/** The lines of the form with base and tax side by side; the tax comes from the field beside it, from the rate, or is the figure itself. */
function linesOf({ fields, figures }: Period): Line[] {
  const { values } = figures
  return fields.flatMap((field): Line[] => {
    if (field.baseKz || field.result) return []
    const value = values[field.kz]
    if (field.type === 'tax') return [{ field, base: null, tax: value === undefined ? null : field.sign * value }]
    const tax = field.taxKz ? values[field.taxKz] : field.rate && value !== undefined ? fieldTax(field, value) : undefined
    return [{ field, base: value ?? null, tax: tax ?? null }]
  })
}
const short = (section: string) => section.replace(/^[A-Z]\. /, '').replace(' nach § 17 Absatz 1 Sätze 1 und 2 in Verbindung mit Absatz 2 Nummer 1 Satz 1 UStG', ' (§ 17 UStG)')
const label = (text: string) => text.replace(/: Bemessungsgrundlage$/, '')

/** The return in the order of the paper form. Every line opens its bookings. */
export function ReturnForm({ data, onLine }: { data: Period; onLine: (field: { kz: string; label: string }) => void }) {
  const [all, setAll] = useState(false)
  const lines = linesOf(data).filter((l) => all || l.base !== null || l.tax !== null)
  const sections = [...new Set(lines.map((l) => l.field.section))]
  const { lines: sums, payable } = data.figures
  const cell = 'text-right whitespace-nowrap tabular-nums'
  const total = (text: string, amount: number, strong = false) => (
    <tr className={strong ? 'font-semibold' : undefined}><td /><td>{text}</td><td className="max-md:hidden" /><td className={cell}>{formatCents(amount)}</td></tr>
  )
  return (
    <Card flush className="overflow-hidden" title="Voranmeldung" actions={<Switch checked={all} onChange={setAll} label="Alle Zeilen" />}>
      <div className="overflow-x-auto">
        <table className="grid-table">
          <thead><tr><th style={{ width: 48 }}>Kz</th><th>Bezeichnung</th><th style={{ width: 116 }} className="text-right! max-md:hidden">Bemessung</th><th style={{ width: 116 }} className="text-right!">Steuer</th></tr></thead>
          {sections.map((section) => (
            <tbody key={section}>
              <tr><td colSpan={4} className="bg-sunken text-sm font-medium text-muted">{short(section)}</td></tr>
              {lines.filter((l) => l.field.section === section).map(({ field, base, tax }) => {
                const filled = base !== null || tax !== null
                const open = () => onLine({ kz: field.kz, label: label(field.label) })
                return (
                  <tr key={field.kz} tabIndex={filled ? 0 : undefined} onClick={filled ? open : undefined} onKeyDown={filled ? (e) => e.key === 'Enter' && open() : undefined} className={cx(filled ? 'is-row cursor-pointer outline-offset-[-2px]' : 'text-faint')}>
                    <td className="tabular-nums align-top py-2!">{field.kz}</td>
                    <td className="align-top py-2!"><span className={cx(!all && 'line-clamp-2')} title={field.label}>{label(field.label)}</span></td>
                    <td className={cx(cell, 'align-top py-2! max-md:hidden')}>{base === null ? '' : formatWhole(base)}</td>
                    <td className={cx(cell, 'align-top py-2!')}>{tax === null ? '' : formatCents(tax)}{base !== null && <span className="md:hidden block text-sm text-muted">{tax === null ? '' : 'aus '}{formatWhole(base)}</span>}</td>
                  </tr>
                )
              })}
            </tbody>
          ))}
          <tfoot>
            {total('Umsatzsteuer', sums.tax)}
            {total('Vorsteuer', sums.remaining - sums.tax)}
            {total(payable < 0 ? 'Erstattung (Kz 83)' : 'Zahllast (Kz 83)', payable, true)}
          </tfoot>
        </table>
      </div>
      {data.figures.rounding !== 0 && <p className="px-4 py-2.5 text-sm text-muted border-t border-line">Auf den Steuerkonten stehen {formatCents(data.figures.booked)} €. Der Unterschied von {formatCents(data.figures.rounding)} € entsteht, weil der Vordruck mit vollen Euro rechnet.</p>}
    </Card>
  )
}
