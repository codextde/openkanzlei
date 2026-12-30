import type { ReactNode } from 'react'
import { year as yearOf, today } from '~/core/dates.ts'
import type { State } from '~/core/tax/est.ts'
import { FIRST_YEAR } from '~/core/tax/property/tables.ts'
import type { Assessment, Group } from '~/core/tax/property/types.ts'
import type { Out } from '../../api.ts'
import { useCan, useMe, usePeriod } from '../../context.tsx'
import { cx, Select } from '../../kit/index.ts'
import { useParam } from '../taxes/shared.tsx'

export type Detail = Out<'propertyTax', 'get'>
export type StatementRow = Detail['statements'][number]

export const STATES: Record<State, string> = { BW: 'Baden-Württemberg', BY: 'Bayern', BE: 'Berlin', BB: 'Brandenburg', HB: 'Bremen', HH: 'Hamburg', HE: 'Hessen', MV: 'Mecklenburg-Vorpommern', NI: 'Niedersachsen', NW: 'Nordrhein-Westfalen', RP: 'Rheinland-Pfalz', SL: 'Saarland', SN: 'Sachsen', ST: 'Sachsen-Anhalt', SH: 'Schleswig-Holstein', TH: 'Thüringen' }
export const percent = (rate: number | null): string => (rate === null ? '–' : `${(rate / 100).toLocaleString('de-DE', { maximumFractionDigits: 2 })} %`)

export function useRights() {
  const staff = useMe().kind === 'staff'
  return { mayWrite: useCan('steuern:write') && staff, mayFile: useCan('steuern:commit') && staff }
}

/** The tax year follows the bar on top; another choice stands in the address, so that it stays when a property is opened. */
export function useTaxYear(): [year: number, set: (year: number) => void, query: string] {
  const bar = Math.max(FIRST_YEAR, yearOf(usePeriod().year.end))
  const [text, setText] = useParam<string>('jahr', String(bar))
  const year = Math.max(FIRST_YEAR, Number(text) || bar)
  return [year, (y) => setText(String(y)), year === bar ? '' : `&jahr=${year}`]
}
export function YearSelect({ value, onChange }: { value: number; onChange: (year: number) => void }) {
  const last = yearOf(today()) + 1
  const years = Array.from({ length: Math.max(last, value) - FIRST_YEAR + 1 }, (_, i) => FIRST_YEAR + i).reverse()
  return <Select aria-label="Steuerjahr" className="w-24!" value={value} onChange={onChange} options={years.map((y) => ({ value: y, label: String(y) }))} />
}

const GroupBlock = ({ group }: { group: Group }) => (
  <section className="break-inside-avoid">
    <h3 className="flex flex-wrap items-baseline justify-between gap-x-3 font-medium pb-1 border-b border-line">{group.title}<span className="text-xs font-normal text-faint">{group.law}</span></h3>
    {group.lines.map((l, i) => (
      <div key={i} className={cx('flex justify-between gap-4 py-1', l.strong && 'font-semibold')}>
        <span className={cx('min-w-0', !l.strong && 'text-muted')}>{l.label}</span>
        <span className="tabular-nums text-right whitespace-nowrap">{l.value}</span>
      </div>
    ))}
  </section>
)
export const Steps = ({ assessment, children }: { assessment: Assessment; children?: ReactNode }) => (
  <div className="lg:columns-2 gap-x-10 *:mb-5">
    {assessment.groups.map((g, i) => <GroupBlock key={i} group={g} />)}
    {children}
  </div>
)
