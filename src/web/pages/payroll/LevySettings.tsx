import { addMonths, formatDate, formatMonth } from '~/core/dates.ts'
import { insurerName } from '~/core/payroll/params.ts'
import type { Out } from '../../api.ts'
import { Card, Details, Field, Fields, NumberInput, Select, Switch, TextInput } from '../../kit/index.ts'
import { InsurerInput } from './parts.tsx'

type Data = Out<'payroll', 'settings'>
type Settings = Data['settings']
const percent = (n: number) => `${n.toLocaleString('de-DE')} %`

/** U1 with the chosen refund, the levy for insolvency pay, and a fund of the trade. */
export function LevyCard({ s, set, insurers, farm, disabled }: { s: Settings; set: (patch: Partial<Settings>) => void; insurers: Data['insurers']; farm: boolean; disabled: boolean }) {
  // Insurers that refund together are one choice.
  const offers = [...Map.groupBy(insurers.filter((k) => k.u1.length > 1), (k) => k.pool ?? k.id)].map(([key, list]) => ({ key, ids: list.map((k) => k.id), name: list.map((k) => k.name).join(', '), pool: list[0]!.pool !== null, u1: list[0]!.u1 }))
  const chosen = (o: (typeof offers)[number]) => s.u1Refund[o.key] ?? o.ids.map((id) => s.u1Refund[id]).find((n) => n !== undefined)
  const choose = (o: (typeof offers)[number], value: string) => set({ u1Refund: { ...Object.fromEntries(Object.entries(s.u1Refund).filter(([id]) => id !== o.key && !o.ids.includes(id))), ...(value ? { [o.key]: Number(value) } : {}) } })
  const fund = s.levyFund
  const opened = s.events.find((e) => e.kind === 'insolvency')?.day
  const setFund = (patch: Partial<NonNullable<typeof fund>>) => set({ levyFund: { ...fund!, ...patch } })
  return (
    <Card title="Umlagen">
      <Fields>
        <Field label="Insolvenzgeldumlage" hint={opened ? `Endet mit der Insolvenz am ${formatDate(opened)}` : 'Nicht für öffentliche Arbeitgeber und Privathaushalte'}>
          <Select value={s.releasedOnly ? 'released' : s.insolvency ? 'yes' : 'no'} disabled={disabled} onChange={(v) => set({ insolvency: v !== 'no', releasedOnly: v === 'released' })}
            options={{ yes: 'Ja', no: 'Nein', released: 'Nein, hier stehen nur Freigestellte nach einer Insolvenz' }} />
        </Field>
        {(farm || s.levyInsurer) && !(fund?.u1 && fund.u2) && <Field label="Krankenkasse für U1 und U2" hint="Für Mitglieder der landwirtschaftlichen Krankenkasse, sie nimmt keine Umlagen an"><InsurerInput value={s.levyInsurer || null} onChange={(id) => set({ levyInsurer: id ?? '' })} /></Field>}
      </Fields>
      <div className="my-3 max-w-[640px]">
        <Switch checked={s.u1} disabled={disabled} onChange={(u1) => set({ u1 })} label="Umlage U1" hint="Erstattung bei Krankheit, für Betriebe bis 30 Beschäftigte" />
        <Switch checked={fund !== null} disabled={disabled} onChange={(on) => set({ levyFund: on ? { name: '', member: '', iban: '', u1: 0, u2: 0 } : null })} label="Umlagen gehen an eine Ausgleichskasse der Branche" hint="Statt an die Krankenkassen (§ 12 AAG), zum Beispiel bei Augenoptikern. Erstattungen beantragen Sie dann dort" />
      </div>
      {fund && (
        <Fields columns={3}>
          <Field label="Ausgleichskasse"><TextInput value={fund.name} disabled={disabled} onChange={(name) => setFund({ name })} /></Field>
          <Field label="Mitgliedsnummer der Kasse"><TextInput value={fund.member} disabled={disabled} onChange={(member) => setFund({ member })} /></Field>
          <Field label="IBAN der Ausgleichskasse"><TextInput value={fund.iban} disabled={disabled} onChange={(iban) => setFund({ iban })} /></Field>
          <Field label="Satz U1 in Prozent" hint="Leer: U1 geht an die Krankenkassen"><NumberInput value={fund.u1 || null} disabled={disabled} onChange={(n) => setFund({ u1: n ?? 0 })} /></Field>
          <Field label="Satz U2 in Prozent" hint="Leer: U2 geht an die Krankenkassen"><NumberInput value={fund.u2 || null} disabled={disabled} onChange={(n) => setFund({ u2: n ?? 0 })} /></Field>
        </Fields>
      )}
      {s.u1 && !fund?.u1 && offers.length > 0 && (
        <Fields columns={3}>
          {offers.map((o) => {
            const now = chosen(o)
            return (
              <Field key={o.key} label={`Erstattung U1, ${o.name}`} hint={o.pool ? 'Ein Satz für alle Kassen im Ausgleich des BKK-Landesverbands Mitte' : undefined} error={now !== undefined && !o.u1.some((r) => r.erstattung === now) ? `${percent(now)} bietet die Kasse nicht an` : undefined}>
                <Select value={now === undefined ? '' : String(now)} disabled={disabled} onChange={(v) => choose(o, v)}
                  options={[{ value: '', label: `Allgemein: ${percent(o.u1[0]!.erstattung)} für ${percent(o.u1[0]!.satz)}` }, ...o.u1.slice(1).map((r) => ({ value: String(r.erstattung), label: `${percent(r.erstattung)} für ${percent(r.satz)}` })), ...(now !== undefined && !o.u1.slice(1).some((r) => r.erstattung === now) ? [{ value: String(now), label: percent(now) }] : [])]} />
              </Field>
            )
          })}
        </Fields>
      )}
    </Card>
  )
}

const labels: Record<Data['dated'][number], string> = { u1: 'Umlage U1', u1Refund: 'Erstattungssatz U1', insolvency: 'Insolvenzgeldumlage', releasedOnly: 'Freigestellte nach einer Insolvenz', levyInsurer: 'Krankenkasse für die Umlagen', levyFund: 'Ausgleichskasse', partial: 'Gehalt für einen Teil des Monats', canteen: 'Essen im Betrieb' }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** Fields whose values depend on the month and have changed here. */
export const changedDated = (a: Settings, b: Settings, dated: Data['dated']): string[] => dated.filter((k) => !same(a[k], b[k])).map((k) => labels[k])

/** Choice of the month a change applies from: the next open one, or a closed one that is calculated again. */
export function FromMonth({ last, value, onChange, disabled }: { last: string; value: string | null; onChange: (month: string) => void; disabled?: boolean }) {
  const next = addMonths(`${last}-01`, 1).slice(0, 7)
  const months = Array.from({ length: 24 }, (_, i) => addMonths(`${next}-01`, -i).slice(0, 7))
  return (
    <Field label="Änderung gilt ab" hint={value && value <= last ? 'Festgeschriebene Monate seitdem rechnet die nächste Abrechnung nach' : 'Festgeschriebene Monate behalten die alten Werte'}>
      <Select value={value ?? next} disabled={disabled} onChange={onChange} options={months.map((m) => ({ value: m, label: m === next ? `${formatMonth(m)} (nächster offener Monat)` : formatMonth(m) }))} />
    </Field>
  )
}

/** What earlier months are calculated with. */
export function EarlierValues({ s, dated }: { s: Settings; dated: Data['dated'] }) {
  const list = [...s.before].sort((a, b) => b.until.localeCompare(a.until)).filter((b, i, all) => changedDated({ ...s, ...b.values }, { ...s, ...(all[i - 1]?.values ?? {}) }, dated).length > 0)
  if (!list.length) return null
  const text = (v: Settings['before'][number]['values']) => [
    `Umlage U1 ${v.u1 ? 'ja' : 'nein'}`, ...Object.entries(v.u1Refund).map(([id, n]) => `${id === '01029094' ? 'BKK-Landesverband Mitte' : insurerName(id)} ${percent(n)}`), `Insolvenzgeldumlage ${v.insolvency && !v.releasedOnly ? 'ja' : 'nein'}`, ...(v.levyFund ? [v.levyFund.name] : []),
  ].join(', ')
  return (
    <Details label="Frühere Werte">
      <ul className="flex flex-col gap-1 text-sm">
        {list.map((b, i) => <li key={b.until}><span className="font-medium">Bis {formatMonth(b.until)}</span>: {text(b.values)}. Danach geändert: {changedDated({ ...s, ...b.values }, { ...s, ...(list[i - 1]?.values ?? {}) }, dated).join(', ')}</li>)}
      </ul>
    </Details>
  )
}
