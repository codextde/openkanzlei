import { Plus, Trash2 } from 'lucide-react'
import { formatDate, formatMonth, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { canSendToFund, type ConstructionSettings, fundData, fundRates, funds, fundSources, hasLevy, minimumSource, newConstruction, type Part, parts, ratesRead, regions, staffKinds, trades } from '~/core/payroll/constructionRates.ts'
import { trainingScheme } from '~/core/payroll/constructionTraining.ts'
import type { EmployeeRecord } from '~/core/payroll/record.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Card, DateInput, Details, Facts, Field, Fields, NumberInput, Select, Switch, TextInput } from '../../kit/index.ts'
import { percent } from './parts.tsx'
import type { FormProps } from './recordFields.tsx'

const partOptions = Object.fromEntries(Object.entries(parts)) as Record<Part, string>
const link = (s: { name: string; url: string }) => <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="underline">{s.name}</a>

/** Fund of a building trade, levy for winter work and the minimum wage of the trade. */
export function ConstructionCard({ value: c, onChange, disabled }: { value: ConstructionSettings; onChange: (value: ConstructionSettings) => void; disabled: boolean }) {
  const files = canSendToFund(c)
  const set = (patch: Partial<ConstructionSettings>) => {
    const next = { ...c, ...patch }
    onChange(canSendToFund(next) ? next : { ...next, filesFrom: '' })
  }
  const month = today().slice(0, 7)
  const rates = fundRates(c, month)
  const fund = c.fund === 'none' ? null : fundData(c.fund)
  const trade = trades[c.trade]
  const list = rates ? [
    ...rates.worker.map((r): [string, string] => [`${parts[r.nr]}, gewerblich`, `${percent(r.percent)}${r.own ? ' (eigener Satz)' : ''}`]),
    ...rates.clerk.map((r): [string, string] => [`${parts[r.nr]}, Angestellte`, `${formatEuro(r.amount)} im Monat`]), ...rates.clerkPercent.map((r): [string, string] => [`${parts[r.nr]}, Angestellte`, percent(r.percent)]),
    ...(rates.levy.employer || rates.levy.employee ? [['Winterumlage', rates.levy.employee ? `Arbeitgeber ${percent(rates.levy.employer)}, Mitarbeiter ${percent(rates.levy.employee)}` : percent(rates.levy.employer)] as [string, string]] : []),
  ] : []
  return (
    <Card title="Baugewerbe und Branchenmindestlohn">
      <Fields columns={3}>
        <Field label="Sozialkasse"><Select value={c.fund} disabled={disabled} onChange={(v) => set({ fund: v })} options={funds} /></Field>
        {fund && <>
          <Field label="Tarifgebiet"><Select value={c.region} disabled={disabled} onChange={(region) => set({ region })} options={regions} /></Field>
          <Field label="Betriebskontonummer"><TextInput value={c.account} disabled={disabled} onChange={(account) => set({ account })} /></Field>
          <Field label="Beiträge ab Monat" hint="Leer: von Anfang an"><TextInput value={c.from} placeholder="2026-01" maxLength={7} disabled={disabled} onChange={(from) => set({ from })} /></Field>
          {files && <Field label="Meldungen als Datei ab Monat" hint="Leer: von Hand. Frühestens 2027-01"><TextInput value={c.filesFrom ?? ''} placeholder="2027-01" maxLength={7} disabled={disabled} onChange={(filesFrom) => set({ filesFrom })} /></Field>}
          <Field label="IBAN der Kasse" hint={fund.iban ? `Sonst ${fund.iban}` : undefined}><TextInput value={c.iban} disabled={disabled || c.debit} onChange={(iban) => set({ iban })} /></Field>
          {c.levy && hasLevy(c.fund) && <Field label="IBAN für die Winterumlage" hint={fund.umlageIban ? `Sonst ${fund.umlageIban}` : undefined}><TextInput value={c.levyIban} disabled={disabled || c.debit} onChange={(levyIban) => set({ levyIban })} /></Field>}
        </>}
        <Field label="Mindestlohn der Branche" hint={trade?.bis ? `${trade.recht}, gilt bis ${formatDate(trade.bis)}` : trade?.recht}><Select value={c.trade} disabled={disabled} onChange={(v) => set({ trade: v })} options={{ '': 'Nur allgemeiner Mindestlohn', ...Object.fromEntries(Object.entries(trades).map(([k, t]) => [k, t.name])) }} /></Field>
      </Fields>
      {fund && (
        <>
          <div className="mt-3 max-w-[640px]">
            <Switch checked={c.debit} disabled={disabled} onChange={(debit) => set({ debit })} label="Die Kasse zieht per Lastschrift ein" />
            {hasLevy(c.fund) && <Switch checked={c.levy} disabled={disabled} onChange={(levy) => set({ levy })} label="Winterbeschäftigungs-Umlage" hint="Der Anteil der Mitarbeiter wird vom Netto einbehalten" />}
            {c.levy && rates!.levy.employee > 0 && <Switch checked={c.levyByEmployer} disabled={disabled} onChange={(levyByEmployer) => set({ levyByEmployer })} label="Der Betrieb übernimmt den Anteil der Mitarbeiter" hint="Der übernommene Betrag ist steuer- und beitragspflichtiger Lohn" />}
          </div>
          <div className="mt-4 grid gap-4 md:grid-cols-2 items-start">
            <div><p className="text-sm font-medium text-muted mb-1.5">Sätze im {formatMonth(month)}</p><Facts items={list} /></div>
            <div className="flex flex-col gap-1.5">
              <p className="text-sm font-medium text-muted">Eigene Sätze für gewerbliche Arbeitnehmer</p>
              {c.rates.map((r, i) => {
                const change = (patch: Partial<typeof r>) => set({ rates: c.rates.map((x, n) => (n === i ? { ...x, ...patch } : x)) })
                return (
                  <div key={i} className="grid grid-cols-[96px_1fr_90px_auto] gap-2">
                    <TextInput aria-label="Ab Monat" placeholder="2026-07" maxLength={7} value={r.from} disabled={disabled} onChange={(from) => change({ from })} />
                    <Select aria-label="Beitrag" value={r.part} disabled={disabled} onChange={(part) => change({ part })} options={partOptions} />
                    <NumberInput aria-label="Prozent" digits={3} value={r.percent} disabled={disabled} onChange={(n) => change({ percent: n ?? 0 })} />
                    {!disabled && <Button look="quiet" icon={Trash2} aria-label="Satz entfernen" onClick={() => set({ rates: c.rates.filter((_, n) => n !== i) })} />}
                  </div>
                )
              })}
              {c.rates.length === 0 && <p className="text-sm text-muted">Keine. Es gelten die veröffentlichten Sätze.</p>}
              {!disabled && <div><Button size="sm" look="quiet" icon={Plus} onClick={() => set({ rates: [...c.rates, { from: month, part: '5200', percent: 0 }] })}>Eigener Satz</Button></div>}
            </div>
          </div>
          {fund.brief && <p className="text-sm text-muted mt-3">Die Kasse veröffentlicht den Satz für {fund.brief} nicht. Bitte tragen Sie ihn aus ihrem Schreiben als eigenen Satz ein. Als Zahltag rechnet das Programm mit dem {fund.faellig}. des Folgemonats.</p>}
          <div className="mt-3"><Details label="Quellen"><p className="text-sm text-muted">Gelesen am {formatDate(ratesRead)}: {[...fundSources, minimumSource].flatMap((s, i) => [i ? ', ' : '', link(s)])}</p></Details></div>
        </>
      )}
    </Card>
  )
}

/** On the contract tab of a person, when the firm belongs to a fund or a trade with its own minimum wage. */
export function ConstructionFields({ r, set, disabled }: FormProps) {
  const client = useClient()
  const settings = api.payroll.settings.use({ clientId: client.id }).data?.settings.construction
  const groups = settings ? Object.entries(trades[settings.trade]?.gruppen ?? {}).filter(([k]) => k !== 'alle') : []
  const fund = settings && settings.fund !== 'none' ? settings.fund : null
  if (!fund && groups.length === 0) return null
  const c = r.construction ?? null
  const change = (patch: Partial<NonNullable<EmployeeRecord['construction']>>) => set({ construction: { ...(c ?? newConstruction()), ...patch } })
  return (
    <Fields columns={3}>
      {fund && r.kind !== 'trainee' && <Field label={fundData(fund).name} hint={c ? undefined : 'Ohne diese Angabe rechnet das Programm keine Beiträge'}><Select value={c?.staff ?? null} empty="Bitte wählen" disabled={disabled} onChange={(staff) => (staff ? change({ staff }) : set({ construction: null }))} options={staffKinds} /></Field>}
      {fund && trainingScheme(fund, settings!.region) && r.kind === 'trainee' && <><Field label="Art der Ausbildung" hint={c ? undefined : 'Danach richtet sich die Erstattung der Kasse'}><Select value={c?.staff ?? null} empty="Bitte wählen" disabled={disabled} onChange={(staff) => (staff ? change({ staff }) : set({ construction: null }))} options={{ worker: 'Gewerblich', clerk: 'Technisch oder kaufmännisch' }} /></Field><Field label="Ausbildung begonnen am" hint="Leer: mit dem Eintritt"><DateInput value={c?.trainingFrom ?? null} disabled={disabled} onChange={(trainingFrom) => change({ trainingFrom })} /></Field></>}
      {fund === 'bau' && c?.staff === 'clerk' && r.kind !== 'trainee' && <Field label="Angestellt als"><Select value={c.foreman ? 'foreman' : 'clerk'} disabled={disabled} onChange={(v) => change({ foreman: v === 'foreman' })} options={{ clerk: 'Technisch oder kaufmännisch', foreman: 'Polier' }} /></Field>}
      {fund && <Field label="Arbeitnehmernummer der Kasse" hint={settings!.filesFrom && !c?.number ? 'Leer: Die Kasse vergibt sie nach der ersten Datei' : undefined}><TextInput value={c?.number ?? ''} disabled={disabled} onChange={(v) => change({ number: v || null })} /></Field>}
      {fund && r.kind !== 'trainee' && c?.staff === 'worker' && <Field label="Lohngruppe"><TextInput value={c.wageGroup} disabled={disabled} onChange={(v) => change({ wageGroup: v || null })} /></Field>}
      {fund === 'maler' && r.kind !== 'trainee' && c?.staff === 'worker' && <Field label="Urlaubstage laut Malerkasse" hint="Steht im Schreiben der Kasse vom Jahresanfang"><Select value={c.holidayDays ? `${c.holidayDays}` : null} empty="Bitte wählen" disabled={disabled} onChange={(v) => change({ holidayDays: v ? (Number(v) as 25 | 28 | 30) : null })} options={{ 25: '25 Tage, 9,5 %', 28: '28 Tage, 10,6 %', 30: '30 Tage, 11,4 %' }} /></Field>}
      {groups.length > 0 && <Field label="Mindestlohn der Branche"><Select value={r.minWageGroup ?? ''} disabled={disabled} onChange={(v) => set({ minWageGroup: v || null })} options={{ '': 'Nur allgemeiner Mindestlohn', ...Object.fromEntries(groups.map(([k, g]) => [k, g.name])) }} /></Field>}
    </Fields>
  )
}
