import { addDays } from '~/core/dates.ts'
import { oldAgeKinds } from '~/core/payroll/kinds.ts'
import { freeing } from '~/core/payroll/pensioner.ts'
import { DateInput, Field, Fields, Select, Switch } from '../../kit/index.ts'
import type { FormProps } from './recordFields.tsx'

type OldAge = NonNullable<FormProps['r']['oldAge']>

/** Pension drawn beside the job, and whether the person has given up the freedom from pension insurance. */
export function OldAgeFields({ r, set, disabled }: FormProps) {
  const p = r.oldAge ?? null
  const at = (change: Partial<OldAge>) => p && set({ oldAge: { ...p, ...change } })
  const choose = (kind: OldAge['kind'] | '') => set({ oldAge: kind === '' ? null : { start: null, waiver: null, received: null, from: null, miner: false, ...p, kind, ...(freeing(kind) ? {} : { waiver: null, received: null, from: null }) } })
  return (
    <>
      <Fields columns={3}>
        <Field label="Rente neben der Beschäftigung" hint="Bei mehreren die, die weiter oben steht"><Select value={p?.kind ?? ''} disabled={disabled} onChange={(kind) => choose(kind as OldAge['kind'] | '')} options={{ '': 'Keine', ...oldAgeKinds }} /></Field>
        {p && <Field label="Beginn der Rente" hint="Laut Rentenbescheid"><DateInput value={p.start} disabled={disabled} onChange={(start) => at({ start })} /></Field>}
        {p && freeing(p.kind) && <Field label="Auf Rentenversicherungsfreiheit verzichtet" hint="Mit einer Erklärung an den Arbeitgeber, bindend für die Dauer der Beschäftigung"><Select value={p.waiver === null ? '' : p.waiver ? 'yes' : 'no'} disabled={disabled} onChange={(v) => at({ waiver: v === '' ? null : v === 'yes', ...(v === 'yes' ? {} : { received: null, from: null }) })} options={[{ value: '', label: 'Noch nicht angegeben' }, { value: 'no', label: 'Nein' }, { value: 'yes', label: 'Ja' }]} /></Field>}
        {p?.waiver && <Field label="Verzicht eingegangen am"><DateInput value={p.received} disabled={disabled} onChange={(received) => at({ received, ...(received && !p.from ? { from: addDays(received, 1) } : {}) })} /></Field>}
        {p?.waiver && <Field label="Verzicht gilt ab" hint="Frühestens am Tag danach"><DateInput value={p.from} disabled={disabled} onChange={(from) => at({ from })} /></Field>}
      </Fields>
      {p && <div className="max-w-[640px]"><Switch checked={p.miner} disabled={disabled} onChange={(miner) => at({ miner })} label="Vor der Rente Anpassungsgeld des Bergbaus bezogen" hint="Die Regelaltersgrenze liegt dann bei 65 Jahren" /></div>}
    </>
  )
}
