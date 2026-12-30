import { useMemo } from 'react'
import { formatEuro } from '~/core/money.ts'
import type { State } from '~/core/tax/est.ts'
import { assess, newValueNeeded, yearlyTax } from '~/core/tax/property/assess.ts'
import { FIRST_YEAR } from '~/core/tax/property/tables.ts'
import type { Assessment, Facts } from '~/core/tax/property/types.ts'
import { cx } from '../../kit/index.ts'

/** The result while typing; the browser calculates with the same code as the server. */
function useAssessment(state: State, facts: Facts, year: number): Assessment | null {
  return useMemo(() => {
    try {
      return assess(state, facts, Math.max(FIRST_YEAR, year))
    } catch {
      return null
    }
  }, [state, facts, year])
}

const Figure = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <div><div className="text-sm text-muted">{label}</div><div className={cx('tabular-nums', strong && 'font-semibold')}>{value}</div></div>
)

export function Result({ state, facts, year, rate, before }: { state: State; facts: Facts; year: number; rate?: number | null; before?: Facts }) {
  const now = useAssessment(state, facts, year)
  const old = useAssessment(state, before ?? facts, year)
  if (!now) return null
  const change = before && old ? { value: (now.value ?? 0) - (old.value ?? 0), base: now.base - old.base, needed: newValueNeeded(old, now) } : null
  const limited = now.model === 'bund' || now.model === 'bw'
  return (
    <div className="rounded-md bg-sunken px-4 py-3 grid gap-2" aria-live="polite">
      <div className="flex flex-wrap gap-x-8 gap-y-2">
        {now.value !== null && <Figure label={now.valueLabel} value={formatEuro(now.value)} />}
        <Figure label="Messbetrag" value={formatEuro(now.base)} strong={!rate} />
        {rate ? <Figure label="Grundsteuer im Jahr" value={formatEuro(yearlyTax(state, now.base, rate / 100))} strong /> : null}
        {change && <Figure label="Bisher" value={now.value === null ? formatEuro(old!.base) : formatEuro(old!.value ?? 0)} />}
      </div>
      {change && change.value === 0 && change.base === 0 && <p className="text-sm text-muted">Noch keine Änderung gegenüber der letzten Feststellung.</p>}
      {change && limited && change.value !== 0 && <p className="text-sm text-muted">{change.needed ? 'Der Wert ändert sich um mehr als 15.000 €. Das Finanzamt stellt ihn neu fest.' : 'Der Wert ändert sich um höchstens 15.000 €. Er bleibt bestehen, die Anzeige ist trotzdem Pflicht.'}</p>}
      {now.notes.map((n) => <p key={n} className="text-sm text-muted">{n}</p>)}
    </div>
  )
}
