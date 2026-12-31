import { Check, Circle, X } from 'lucide-react'
import { formatDate } from '~/core/dates.ts'
import type { TransferConditions } from '~/core/payroll/transfer.ts'
import type { Out } from '../../api.ts'
import { Card, DateInput, Field, Fields, Switch } from '../../kit/index.ts'

type Unit = Out<'payroll', 'shortTime'>['units'][number]
const icons = { done: [Check, 'text-good', 'Erfüllt'], open: [Circle, 'text-warn', 'Offen'], failed: [X, 'text-bad', 'Nicht erfüllt'] } as const

/** Transfer companies with the conditions of § 111 SGB III. */
export const TransferUnits = ({ units }: { units: Unit[] }) =>
  units.map((u) => {
    const done = u.checks.filter((c) => c.state === 'done').length
    return (
      <Card key={u.id} title={`Voraussetzungen: ${u.name || 'Transfergesellschaft'}`}>
        <p className="mb-3 text-sm text-muted">{formatDate(u.start)} bis {formatDate(u.end)}, {u.people} {u.people === 1 ? 'Person' : 'Personen'}, {done} von {u.checks.length} erfüllt. Zuschüsse zu Transfermaßnahmen vor dem Übergang (§ 110 SGB III), etwa zum Profiling, beantragen Sie bei der Agentur für Arbeit gesondert.</p>
        <ul className="flex flex-col gap-2.5">
          {u.checks.map((c) => {
            const [Icon, tone, label] = icons[c.state]
            return (
              <li key={c.key} className="flex items-start gap-2.5">
                <Icon size={16} className={`shrink-0 mt-0.5 ${tone}`} aria-label={label} />
                <span className="min-w-0"><span className="block">{c.label}</span>{c.note && <span className="block text-sm text-muted">{c.note}</span>}</span>
              </li>
            )
          })}
        </ul>
      </Card>
    )
  })

/** The days a transfer company needs, in the form of the short-time work. */
export function TransferConditionFields({ value: v, onChange }: { value: TransferConditions; onChange: (v: TransferConditions) => void }) {
  const set = (patch: Partial<TransferConditions>) => onChange({ ...v, ...patch })
  return (
    <>
      <Fields>
        <Field label="Beratung durch die Agentur am" hint="Vor der Einigung über Interessenausgleich und Sozialplan"><DateInput value={v.advised} onChange={(advised) => set({ advised })} /></Field>
        <Field label="Einigung am"><DateInput value={v.agreed} onChange={(agreed) => set({ agreed })} /></Field>
        <Field label="Anzeige eingegangen am" hint="Geld gibt es ab diesem Monat"><DateInput value={v.reported} onChange={(reported) => set({ reported })} /></Field>
        {!v.quality && <Field label="Zulassung des Trägers bis" hint="Steht im Zertifikat des Trägers"><DateInput value={v.licensedUntil} onChange={(licensedUntil) => set({ licensedUntil })} /></Field>}
        <Field label="Abschlussbericht abgegeben am" hint="Fällig einen Monat nach dem Ende"><DateInput value={v.finished} onChange={(finished) => set({ finished })} /></Field>
      </Fields>
      <Switch checked={v.quality} onChange={(quality) => set({ quality, licensedUntil: null })} label="Der Betrieb führt die Transfergesellschaft selbst" hint="Er sichert die Qualität mit einem eigenen System" />
    </>
  )
}
