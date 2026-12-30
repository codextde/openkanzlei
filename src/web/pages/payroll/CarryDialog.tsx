import { useState } from 'react'
import { today } from '~/core/dates.ts'
import { certificateLines } from '~/core/payroll/reports.ts'
import { byBranch } from '~/core/payroll/sv.ts'
import { api } from '../../api.ts'
import { useClient } from '../../context.tsx'
import { Button, Callout, Details, Dialog, Field, Fields, Form, MoneyInput, NumberInput, Select } from '../../kit/index.ts'
import type { Person } from './parts.tsx'

type Data = Person['carry'][number]['data']
const formOf = (d?: Data) => ({
  svDays: d?.svDays ?? 0, kvDays: d?.insured?.days.kv ?? null, rvDays: d?.insured?.days.rvAlv ?? null, alvDays: d?.insured ? (d.insured.days.alv ?? d.insured.days.rvAlv) : null, alv: d?.counted.alv ?? null, taxRegular: d?.taxRegular ?? 0, taxOnce: d?.taxOnce ?? 0, kv: d?.counted.kv ?? 0, rv: d?.counted.rvAlv ?? 0, carTrips: d?.carTrips ?? 0, lines: d?.lines ?? {},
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
  const money = (key: 'taxRegular' | 'taxOnce' | 'kv' | 'rv', label: string, hint?: string) => <Field label={label} hint={hint}><MoneyInput value={v[key]} onChange={(n) => setV({ ...v, [key]: n ?? 0 })} /></Field>
  const days = (key: 'kvDays' | 'rvDays' | 'alvDays', label: string) => <Field label={label}><NumberInput digits={0} value={v[key]} placeholder={String(v.svDays)} onChange={(n) => setV({ ...v, [key]: n })} /></Field>
  const apart = v.kvDays !== null || v.rvDays !== null || v.alvDays !== null
  const pay = { kv: v.kv, pv: v.kv, rvAlv: v.rv, alv: v.alv ?? v.rv }
  const insured = { kv: v.kvDays ?? v.svDays, pv: v.kvDays ?? v.svDays, rvAlv: v.rvDays ?? v.svDays, alv: v.alvDays ?? v.svDays }
  const submit = () => save.mutate({
    clientId: client.id, employeeId: person.id, year, svDays: v.svDays, taxRegular: v.taxRegular, taxOnce: v.taxOnce, counted: byBranch((k) => pay[k]), carTrips: v.carTrips, lines: v.lines,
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
