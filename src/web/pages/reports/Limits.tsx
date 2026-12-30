import type { WarningLimits } from '~/core/reports/warnings.ts'
import { Checkbox, NumberInput, Switch } from '../../kit/index.ts'

type Key = Exclude<keyof WarningLimits, 'cash'>
const rows: { key: Key; label: string; before: string; unit: string; start: number }[] = [
  { key: 'reach', label: 'Liquidität', before: 'Kasse und Bank reichen für weniger als', unit: 'Monate', start: 1 },
  { key: 'plan', label: 'Ergebnis unter Plan', before: 'Ergebnis seit Jahresbeginn schlechter als geplant um', unit: '%', start: 20 },
  { key: 'equity', label: 'Eigenkapital', before: 'Eigenkapitalquote unter', unit: '%', start: 15 },
  { key: 'overdue', label: 'Überfällige Forderungen', before: 'mehr als dieser Teil eines Monatsumsatzes', unit: '%', start: 50 },
  { key: 'vat', label: 'Umsatzsteuer', before: 'noch zu zahlen ist mehr als dieser Teil von Kasse und Bank', unit: '%', start: 50 },
]

/** One line per limit; without a tick it is off. */
export function Limits({ value, onChange, disabled }: { value: WarningLimits; onChange: (value: WarningLimits) => void; disabled?: boolean }) {
  return (
    <div className="divide-y divide-line">
      {rows.map(({ key, label, before, unit, start }) => (
        <div key={key} className="flex items-center justify-between gap-4 py-2">
          <div className="min-w-0">
            <Checkbox label={label} disabled={disabled} checked={value[key] !== null} onChange={(on) => onChange({ ...value, [key]: on ? start : null })} />
            <div className="pl-6 -mt-1 text-sm text-muted">{before}</div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <NumberInput aria-label={label} className="w-20!" disabled={disabled || value[key] === null} min={0} value={value[key]} onChange={(n) => n !== null && onChange({ ...value, [key]: n })} />
            <span className="w-14 text-muted">{unit}</span>
          </div>
        </div>
      ))}
      <div className="pt-1"><Switch label="Kasse im Minus" hint="Eine Kasse kann nicht unter null sein. Dann fehlt eine Buchung." disabled={disabled} checked={value.cash} onChange={(cash) => onChange({ ...value, cash })} /></div>
    </div>
  )
}
