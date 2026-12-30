import { farmFund } from '~/core/payroll/params.ts'
import type { EmployeeRecord } from '~/core/payroll/record.ts'
import { DateInput, Field, Fields, MoneyInput, Select, Switch } from '../../kit/index.ts'
import type { FormProps } from './recordFields.tsx'

type Voluntary = NonNullable<EmployeeRecord['voluntary']>
const none: Voluntary = { selfPays: false, subsidy: 'pay', reducedFrom: null }

/** Private insurance, and voluntary members of the statutory one: who pays the insurer and what the subsidy follows. */
export function HealthFields({ r, set, disabled }: FormProps) {
  const pension = r.kind === 'companyPension'
  const zero = r.contributionGroup[0] === '0'
  const working = r.personGroup !== '' && r.kind !== 'official' && !pension && !['109', '110', '106', '190'].includes(r.personGroup)
  const voluntary = working && (r.contributionGroup[0] === '9' || r.voluntary?.selfPays)
  const farm = farmFund(r.insurer)
  const v = r.voluntary ?? none
  const change = (patch: Partial<Voluntary>) => set({ voluntary: { ...v, ...patch } })
  const premiums = !voluntary && ((working && zero) || r.kind === 'owner' || (pension && r.pension?.cover === 'private'))
  if (!voluntary && !premiums) return null
  return (
    <div className="flex flex-col gap-5">
      <Fields columns={3}>
        {working && zero && (
          <Field label="Krankenversichert">
            <Select value={v.selfPays ? 'self' : 'private'} disabled={disabled} onChange={(x) => (x === 'self' ? set({ voluntary: { ...v, selfPays: true }, privateHealth: 0, privateCare: 0 }) : set({ voluntary: null }))}
              options={{ private: 'Privat', self: 'Freiwillig gesetzlich, zahlt selbst' }} />
          </Field>
        )}
        {premiums && <>
          <Field label="Private Krankenversicherung im Monat"><MoneyInput value={r.privateHealth} onChange={(x) => set({ privateHealth: x ?? 0 })} disabled={disabled} /></Field>
          <Field label="Private Pflegeversicherung im Monat"><MoneyInput value={r.privateCare} onChange={(x) => set({ privateCare: x ?? 0 })} disabled={disabled} /></Field>
        </>}
        {voluntary && farm && (
          <Field label="Beitrag zur Krankenversicherung im Monat" hint={r.privateSickPay ? 'Leer: Beitragsklasse 20 mit Krankengeld' : 'Steht im Bescheid der landwirtschaftlichen Krankenkasse'}>
            <MoneyInput value={v.health ?? null} disabled={disabled} onChange={(x) => change({ health: x || undefined })} />
          </Field>
        )}
        {voluntary && !farm && <>
          <Field label="Zuschuss der Firma" hint="Wirkt, wenn der Lohn unter die Beitragsbemessungsgrenze sinkt">
            <Select value={v.subsidy} disabled={disabled} onChange={(subsidy) => change({ subsidy })} options={{ pay: 'Hälfte des Beitrags aus dem Lohn', ceiling: 'Hälfte des vollen Beitrags' }} />
          </Field>
          <Field label="Beitragsminderung beantragt am" hint="Bei Kurzarbeit, Antrag der Firma bei der Krankenkasse">
            <DateInput value={v.reducedFrom} disabled={disabled} onChange={(reducedFrom) => change({ reducedFrom })} />
          </Field>
        </>}
      </Fields>
      {working && <div className="max-w-[640px]"><Switch checked={r.privateSickPay} disabled={disabled} onChange={(privateSickPay) => set({ privateSickPay })} label="Mit Anspruch auf Krankengeld" /></div>}
    </div>
  )
}
