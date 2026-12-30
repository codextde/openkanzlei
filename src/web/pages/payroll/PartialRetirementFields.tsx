import { Plus, Trash2 } from 'lucide-react'
import { addDays, addMonths, today } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { weekHours } from '~/core/payroll/kinds.ts'
import { newPartialRetirement, type PartialRetirement, pensionStart, retirementModels } from '~/core/payroll/partialRetirementKinds.ts'
import { Button, Card, DateInput, Field, Fields, MoneyInput, NumberInput, Select, Switch, TextInput } from '../../kit/index.ts'
import type { FormProps } from './recordFields.tsx'

const emptyCredit = { credit: 0, health: 0, unemployment: 0, pension: 0 }

/** The agreement on Altersteilzeit. Everything else in the record follows from it. */
export function PartialRetirementFields({ r, set, disabled, from }: FormProps) {
  const p = r.partialRetirement
  const day = from ?? today()
  if (!p) {
    // Possible from 55; the agreement is often signed earlier.
    if (disabled || r.kind !== 'employee' || !r.birthDate || addMonths(r.birthDate, 53 * 12) > day) return null
    const start = day.endsWith('-01') ? day : `${addMonths(day, 1).slice(0, 7)}-01`
    const pension = pensionStart(r.birthDate)
    const months = Math.min(18, Math.max(3, Math.floor(((Number(pension.slice(0, 4)) - Number(start.slice(0, 4))) * 12 + Number(pension.slice(5, 7)) - Number(start.slice(5, 7))) / 2)))
    return <div><Button icon={Plus} onClick={() => set({ partialRetirement: newPartialRetirement(start, addMonths(start, months), addDays(addMonths(start, 2 * months), -1), weekHours(r)) })}>Altersteilzeit</Button></div>
  }
  const change = (patch: Partial<PartialRetirement>) => set({ partialRetirement: { ...p, ...patch } })
  const block = p.model === 'block'
  const credit = (key: keyof typeof emptyCredit, label: string) => <Field label={label}><MoneyInput value={p.carried![key]} onChange={(v) => change({ carried: { ...p.carried!, [key]: v ?? 0 } })} disabled={disabled} /></Field>
  return (
    <Card title="Altersteilzeit" actions={!disabled && <Button look="quiet" size="sm" icon={Trash2} onClick={() => set({ partialRetirement: null })}>Entfernen</Button>}>
      <p className="mb-3 text-sm text-muted">{`Als ${r.payKind === 'hourly' ? 'Stundenlohn' : 'Gehalt'} bleibt das volle bisherige Entgelt eingetragen (${formatEuro(r.salary)}). Die Abrechnung zahlt davon die Hälfte und die Aufstockung. Personengruppe, Beitragsgruppe, Arbeitszeit und Austritt stellen sich zu den Terminen von selbst um.`}</p>
      <Fields columns={3}>
        <Field label="Modell"><Select value={p.model} onChange={(model) => change({ model, leave: model === 'block' ? addMonths(p.start, 18) : null })} options={retirementModels} disabled={disabled} /></Field>
        <Field label="Beginn"><DateInput value={p.start} onChange={(start) => start && change({ start })} disabled={disabled} /></Field>
        {block && <Field label="Freistellung ab"><DateInput value={p.leave} onChange={(leave) => change({ leave })} disabled={disabled} /></Field>}
        <Field label="Ende" hint="Letzter Tag"><DateInput value={p.end} onChange={(end) => end && change({ end })} disabled={disabled} /></Field>
        <Field label="Bisherige Wochenstunden" hint="Höchstens der Durchschnitt der letzten 24 Monate"><NumberInput value={p.hours} onChange={(v) => change({ hours: v ?? 0 })} disabled={disabled} /></Field>
        <Field label="Aufstockung in Prozent" hint="Vom halben Entgelt, mindestens 20"><NumberInput value={p.topUp} onChange={(v) => change({ topUp: v ?? 0 })} disabled={disabled} /></Field>
        <Field label="Zusage in Prozent vom Netto" hint="Leer: keine. Vom Netto ohne Altersteilzeit"><NumberInput value={p.net} onChange={(net) => change({ net })} disabled={disabled} /></Field>
        <Field label="Zusätzliche Rentenbeiträge aus Prozent" hint="Vom halben Entgelt, mindestens 80. Der Arbeitgeber trägt sie allein"><NumberInput value={p.pension} onChange={(v) => change({ pension: v ?? 0 })} disabled={disabled} /></Field>
        {block && <Field label="Weitere Bezüge ins Wertguthaben" hint="Im Monat, zum Beispiel die Hälfte einer Zulage"><MoneyInput value={p.moreCredit} onChange={(v) => change({ moreCredit: v ?? 0 })} disabled={disabled} /></Field>}
        {block && <Field label="Sicherung gegen Insolvenz" hint="Zum Beispiel Bankbürgschaft, § 8a AltTZG"><TextInput value={p.security} onChange={(v) => change({ security: v || null })} disabled={disabled} /></Field>}
        {block && p.security && <Field label="Nachweis zuletzt am" hint="Alle sechs Monate in Textform"><DateInput value={p.shown} onChange={(shown) => change({ shown })} disabled={disabled} /></Field>}
      </Fields>
      <div className="mt-3 max-w-[640px]">
        <Switch checked={p.all} disabled={disabled} onChange={(all) => change({ all })} label="Auch voll gezahlte Bezüge aufstocken" hint="Zum Beispiel ein Firmenwagen, der nicht halbiert wird (§ 3 Abs. 1a AltTZG)" />
        <Switch checked={p.sickPension ?? false} disabled={disabled} onChange={(sickPension) => change({ sickPension })} label="Zusätzliche Rentenbeiträge auch während des Krankengelds" hint="Nur, wenn der Vertrag oder Tarifvertrag sie zusagt. Bei privat Versicherten nur mit Rentenversicherung auf Antrag (§ 4 Abs. 3 SGB VI)" />
        {block && <Switch checked={p.further} disabled={disabled} onChange={(further) => change({ further })} label="Danach folgt eine weitere Beschäftigung" hint="Dann gilt auch in der Freistellung der allgemeine Beitrag zur Krankenversicherung" />}
        {block && <Switch checked={p.carried !== null} disabled={disabled} onChange={(on) => change({ carried: on ? emptyCredit : null })} label="Wertguthaben aus einem anderen Lohnprogramm" hint="Stand vor dem ersten Monat, der hier abgerechnet wird" />}
      </div>
      {block && p.carried && <div className="mt-3"><Fields columns={4}>{credit('credit', 'Wertguthaben')}{credit('health', 'SV-Luft Kranken, Pflege')}{credit('unemployment', 'SV-Luft Arbeitslosen')}{credit('pension', 'SV-Luft Rente')}</Fields></div>}
    </Card>
  )
}
