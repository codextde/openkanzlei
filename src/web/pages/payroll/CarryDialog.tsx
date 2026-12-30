import { useState } from 'react'
import { today } from '~/core/dates.ts'
import { certificateLines } from '~/core/payroll/reports.ts'
import { byBranch } from '~/core/payroll/sv.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, DateInput, Details, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select, Switch } from '../../kit/index.ts'
import type { Person } from './parts.tsx'

const pensions = ['pensionTaxFree', 'pensionSvFree', 'oldInsurance', 'support', 'supported'] as const
type Data = Person['carry'][number]['data']
const formOf = (d?: Data) => ({
  svDays: d?.svDays ?? 0, kvDays: d?.insured?.days.kv ?? null, rvDays: d?.insured?.days.rvAlv ?? null, alvDays: d?.insured ? (d.insured.days.alv ?? d.insured.days.rvAlv) : null, alv: d?.counted.alv ?? null, taxRegular: d?.taxRegular ?? 0, taxOnce: d?.taxOnce ?? 0, kv: d?.counted.kv ?? 0, rv: d?.counted.rvAlv ?? 0, carTrips: d?.carTrips ?? 0, lines: d?.lines ?? {},
  pensionTaxFree: d?.pensionTaxFree ?? 0, pensionSvFree: d?.pensionSvFree ?? 0, oldInsurance: d?.oldInsurance ?? 0, support: d?.support ?? 0, supported: d?.supported ?? 0,
  reportFrom: d?.report?.from ?? null, reportPay: d?.report?.pay ?? null, reportPension: d?.report?.pension ?? null, accidentPay: d?.accident?.pay ?? null, accidentHours: d?.accident?.hours ?? null, accidentOpen: d?.accident?.open ?? false,
})

/** Sums of a year from the program used before; needed for the yearly ceilings, one-time pay and the certificate. */
export function CarryDialog({ person, onClose }: { person: Person; onClose: () => void }) {
  const client = useClient()
  const now = Number(today().slice(0, 4))
  const years = [...new Set([now, now - 1, now - 2, ...person.carry.map((c) => c.year)])].filter((y) => y >= Number(person.record.start.slice(0, 4))).sort((a, b) => b - a)
  const known = (y: number) => person.carry.find((c) => c.year === y)?.data
  const [year, setYear] = useState(person.carry[0]?.year ?? years[0] ?? now)
  const [v, setV] = useState(() => formOf(known(year)))
  const save = api.payroll.saveCarry.useMutation({ success: 'Vortrag gespeichert', onSuccess: onClose })
  const money = (key: 'taxRegular' | 'taxOnce' | 'kv' | 'rv' | (typeof pensions)[number], label: string, hint?: string) => <Field label={label} hint={hint}><MoneyInput value={v[key]} onChange={(n) => setV({ ...v, [key]: n ?? 0 })} /></Field>
  const days = (key: 'kvDays' | 'rvDays' | 'alvDays', label: string) => <Field label={label}><NumberInput digits={0} value={v[key]} placeholder={String(v.svDays)} onChange={(n) => setV({ ...v, [key]: n })} /></Field>
  const apart = v.kvDays !== null || v.rvDays !== null || v.alvDays !== null
  const pay = { kv: v.kv, pv: v.kv, rvAlv: v.rv, alv: v.alv ?? v.rv }
  const insured = { kv: v.kvDays ?? v.svDays, pv: v.kvDays ?? v.svDays, rvAlv: v.rvDays ?? v.svDays, alv: v.alvDays ?? v.svDays }
  const submit = () => save.mutate({
    clientId: client.id, employeeId: person.id, year, svDays: v.svDays, taxRegular: v.taxRegular, taxOnce: v.taxOnce, counted: byBranch((k) => pay[k]), carTrips: v.carTrips, lines: v.lines, pensionTaxFree: v.pensionTaxFree, pensionSvFree: v.pensionSvFree, oldInsurance: v.oldInsurance, support: v.support, supported: v.supported,
    report: v.reportFrom && v.reportPay !== null ? { from: v.reportFrom, pay: v.reportPay, pension: v.reportPension } : null, accident: v.accidentPay !== null ? { pay: v.accidentPay, hours: v.accidentHours ?? 0, open: v.accidentOpen } : null,
    ...(apart ? { insured: { days: byBranch((k) => insured[k]), pay: byBranch((k) => pay[k]) } } : {}),
  })
  return (
    <Dialog open size="lg" onClose={onClose} title="Vortrag aus anderem Lohnprogramm" hint="Summen des Jahres bis zum letzten Monat, der dort abgerechnet wurde" footer={<><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="carry" busy={save.isPending}>Speichern</Button></>}>
      <Form id="carry" className="flex flex-col gap-4" onSubmit={submit}>
        <Fields columns={3}>
          <Field label="Jahr"><Select value={year} options={(years.length ? years : [now]).map((y) => ({ value: y, label: String(y) }))} onChange={(y) => (setYear(y), setV(formOf(known(y))))} /></Field>
          <Field label="SV-Tage"><NumberInput digits={0} value={v.svDays} onChange={(n) => setV({ ...v, svDays: n ?? 0 })} /></Field>
          {person.record.car?.commute === 'trips' ? <Field label="Tage mit Firmenwagen zur Arbeit" hint="Im Jahr zählen höchstens 180"><NumberInput digits={0} value={v.carTrips} onChange={(n) => setV({ ...v, carTrips: n ?? 0 })} /></Field> : <span />}
          {money('kv', 'Beitragspflichtig Kranken und Pflege', '0 bei privater Versicherung')}{money('rv', 'Beitragspflichtig Rente und Arbeitslosen')}<span />
          {money('taxRegular', 'Steuerbrutto laufend')}{money('taxOnce', 'Steuerbrutto sonstige Bezüge')}
        </Fields>
        <Details label="Für die Meldungen: was das alte Programm noch nicht gemeldet hat" open={year === now || v.reportFrom !== null || v.accidentPay !== null}>
          <Fields columns={3}>
            <Field label="Noch nicht gemeldet ab" hint="Meist der 1. Januar. Nach einer Meldung im Jahr, etwa beim Kassenwechsel, der Tag danach"><DateInput value={v.reportFrom} onChange={(reportFrom) => setV({ ...v, reportFrom })} /></Field>
            <Field label="Beitragspflichtiges Entgelt seitdem" hint="Bis zum letzten Monat im alten Programm"><MoneyInput value={v.reportPay} onChange={(reportPay) => setV({ ...v, reportPay })} /></Field>
            <Field label="Entgelt für die Rentenberechnung" hint="Nur im Übergangsbereich"><MoneyInput value={v.reportPension} onChange={(reportPension) => setV({ ...v, reportPension })} /></Field>
            <Field label="Entgelt für die Unfallversicherung im Jahr"><MoneyInput value={v.accidentPay} onChange={(accidentPay) => setV({ ...v, accidentPay })} /></Field>
            <Field label="Arbeitsstunden im Jahr"><NumberInput digits={2} value={v.accidentHours} onChange={(accidentHours) => setV({ ...v, accidentHours })} /></Field>
            {v.accidentPay !== null && <Switch checked={v.accidentOpen} onChange={(accidentOpen) => setV({ ...v, accidentOpen })} label="In den Lohnnachweis aufnehmen" hint="Nur, wenn das alte Programm keinen mit dem Grund „Wechsel des Lohnprogramms“ abgegeben hat" />}
          </Fields>
        </Details>
        <Details label="Betriebliche Altersversorgung: was in diesem Jahr schon frei war" open={pensions.some((k) => v[k] > 0)}>
          <Fields columns={3}>
            {money('pensionTaxFree', 'Steuerfrei nach § 3 Nr. 63 EStG', 'Entgeltumwandlung und Beiträge der Firma')}{money('pensionSvFree', 'Davon beitragsfrei')}{money('oldInsurance', 'Pauschal mit 20 % versteuert', 'Direktversicherung vor 2005')}
            {money('support', 'Unterstützungskasse, Direktzusage', 'Beitragsfrei umgewandelt')}{money('supported', 'Beiträge mit Förderbetrag', '§ 100 EStG')}
          </Fields>
        </Details>
        {year < now && <Callout tone="plain">Das Vorjahr zählt für Einmalzahlungen von Januar bis März (§ 23a Abs. 4 SGB IV). Tragen Sie Tage und beitragspflichtiges Entgelt aus dem Lohnkonto ein, nur aus dieser Beschäftigung. Es gilt die Beitragsgruppe vom Dezember {year}: War sie anders als heute, ändern Sie die Stammdaten mit „Gilt ab“.</Callout>}
        <Details label="In den Zweigen verschieden lang versichert" open={apart || v.alv !== null}>
          <Fields columns={3}>
            {days('kvDays', 'Tage Kranken und Pflege')}{days('rvDays', 'Tage Rente')}{days('alvDays', 'Tage Arbeitslosen')}
            <Field label="Beitragspflichtig Arbeitslosen" hint="Nur, wenn anders als Rente"><MoneyInput value={v.alv} onChange={(alv) => setV({ ...v, alv })} /></Field>
          </Fields>
        </Details>
        <Details label="Zeilen der Lohnsteuerbescheinigung">
          <Fields>{certificateLines.map(([nr, text]) => <Field key={nr} label={`${nr} ${text}`}><MoneyInput value={v.lines[nr] ?? null} onChange={(n) => setV({ ...v, lines: { ...v.lines, [nr]: n ?? 0 } })} /></Field>)}</Fields>
        </Details>
      </Form>
    </Dialog>
  )
}
