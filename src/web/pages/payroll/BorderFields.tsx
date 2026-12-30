import type { ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { addDays, addMonths, today } from '~/core/dates.ts'
import { type Commuter, commuterCheck, commuterCountries, commuterLaw, newCommuter } from '~/core/payroll/commuter.ts'
import { type Inbound, inboundBearers, inboundCheck, inboundProof, inboundTaxes, newInbound } from '~/core/payroll/inbound.ts'
import { establishments } from '~/core/payroll/abroadKinds.ts'
import { Button, Callout, Card, DateInput, Field, Fields, NumberInput, Select, Switch, TextInput } from '../../kit/index.ts'
import { countryOptions } from './countryOptions.ts'
import type { FormProps } from './recordFields.tsx'

type Paper = Commuter['certificate']
/** The paper of the Finanzamt that goes to the Lohnkonto. */
export function PaperFields({ c, set, disabled, name = 'Freistellungsbescheinigung', hint, whole = 'Leer: ganzer Einsatz' }: { c: Paper; set: (patch: Partial<Paper>) => void; disabled: boolean; name?: string; hint?: string; whole?: string }) {
  return (
    <>
      <div className="max-w-[640px]"><Switch checked={c.received} disabled={disabled} onChange={(received) => set({ received })} label={`${name} liegt vor`} hint={hint ?? 'Vom Betriebsstättenfinanzamt, sie gehört zum Lohnkonto. Ohne sie wird der volle Lohn versteuert'} /></div>
      {c.received && (
        <Fields columns={4}>
          <Field label="Finanzamt"><TextInput value={c.office} onChange={(v) => set({ office: v || null })} disabled={disabled} /></Field>
          <Field label="Ausgestellt am"><DateInput value={c.issued} onChange={(issued) => set({ issued })} disabled={disabled} /></Field>
          <Field label="Gültig von" hint={whole}><DateInput value={c.from} onChange={(v) => set({ from: v })} disabled={disabled} /></Field>
          <Field label="Gültig bis"><DateInput value={c.until} onChange={(until) => set({ until })} disabled={disabled} /></Field>
        </Fields>
      )}
    </>
  )
}

const Reasons = ({ list }: { list: string[] }) => <ul>{list.map((t) => <li key={t}>{t}</li>)}</ul>
const Remove = ({ label, onClick }: { label: string; onClick: () => void }) => <Button size="sm" look="quiet" icon={Trash2} onClick={onClick}>{label}</Button>

/** Commuters from abroad and staff sent here, with the buttons to begin. */
export function BorderFields({ r, set, disabled, from, children }: FormProps & { children?: ReactNode }) {
  const start = from ?? today()
  const possible = !disabled && r.kind !== 'companyPension'
  return (
    <>
      {r.commuter && <CommuterCard {...{ r, disabled }} c={r.commuter} year={Number(start.slice(0, 4))} set={(commuter) => set({ commuter })} />}
      {r.inbound && <InboundCard s={r.inbound} disabled={disabled} set={(inbound) => set({ inbound })} />}
      {possible && (
        <div className="flex flex-wrap gap-2">
          {children}
          {!r.commuter && !r.inbound && <Button icon={Plus} onClick={() => set({ commuter: newCommuter('FR') })}>Grenzgänger</Button>}
          {!r.inbound && !r.commuter && <Button icon={Plus} onClick={() => set({ inbound: newInbound('PL', r.start, r.end ?? addDays(addMonths(r.start, 6), -1)) })}>Entsandt nach Deutschland</Button>}
        </div>
      )}
    </>
  )
}

function CommuterCard({ r, c, year, set, disabled }: Pick<FormProps, 'r' | 'disabled'> & { c: Commuter; year: number; set: (c: Commuter | null) => void }) {
  const law = commuterLaw[c.country]
  const shown = c.years.some((y) => y.year === year) ? c.years : [...c.years, { year, away: 0, work: null }]
  const change = (n: number, patch: Partial<Commuter['years'][number]>) => set({ ...c, years: shown.map((y, i) => (i === n ? { ...y, ...patch } : y)) })
  const check = commuterCheck(c, r, year)
  return (
    <Card title="Grenzgänger" actions={!disabled && <Remove label="Entfernen" onClick={() => set(null)} />}>
      <div className="flex flex-col gap-3">
        <Fields columns={3}>
          <Field label="Wohnt in"><Select value={c.country} onChange={(country) => set({ ...c, country })} options={commuterCountries} disabled={disabled} /></Field>
        </Fields>
        <Callout tone={check.applies ? 'plain' : 'warn'} title={check.applies ? `${law.tax === 'cap' ? 'Höchstens 4,5 % Lohnsteuer' : 'Keine deutsche Lohnsteuer'} (${law.article})` : 'Zu viele Tage: Der Lohn ist voll steuerpflichtig'}><Reasons list={check.reasons} /></Callout>
        {shown.map((y, n) => (
          <Fields key={y.year} columns={3}>
            <Field label={`Tage ohne Rückkehr oder außerhalb der Grenzzone ${y.year}`}><NumberInput digits={0} value={y.away} onChange={(v) => change(n, { away: v ?? 0 })} disabled={disabled} /></Field>
            {c.country !== 'CH' && <Field label={`Arbeitstage ${y.year}`} hint="Nur bei Teilzeit oder Beginn im Jahr nötig"><NumberInput digits={0} value={y.work} onChange={(work) => change(n, { work })} disabled={disabled} /></Field>}
          </Fields>
        ))}
        <PaperFields c={c.certificate} set={(patch) => set({ ...c, certificate: { ...c.certificate, ...patch } })} disabled={disabled} name={law.paper} whole="Leer: ohne Anfang" hint={c.country === 'CH' ? 'Sie gilt für ein Kalenderjahr und gehört zum Lohnkonto. Ohne sie wird der volle Lohn versteuert' : undefined} />
        <Field label="Notiz"><TextInput value={c.note} onChange={(note) => set({ ...c, note: note || null })} disabled={disabled} /></Field>
        <p className="text-sm text-muted">Die Sozialversicherung bleibt in Deutschland. Mehr Tage im Jahr rechnen alle Monate des Jahres nach.</p>
      </div>
    </Card>
  )
}

function InboundCard({ s, set, disabled }: { s: Inbound; set: (s: Inbound | null) => void; disabled: boolean }) {
  const change = (patch: Partial<Inbound>) => set({ ...s, ...patch })
  const check = inboundCheck(s)
  const proof = inboundProof(s.country)
  return (
    <Card title="Entsandt nach Deutschland" actions={!disabled && <Remove label="Entfernen" onClick={() => set(null)} />}>
      <div className="flex flex-col gap-3">
        <Fields columns={3}>
          <Field label="Aus"><Select value={s.country} onChange={(country) => change({ country })} options={countryOptions} disabled={disabled} /></Field>
          <Field label="Erster Tag"><DateInput value={s.start} onChange={(start) => start && change({ start, ...(s.end < start ? { end: start } : {}) })} disabled={disabled} /></Field>
          <Field label="Letzter Tag"><DateInput value={s.end} onChange={(end) => end && change({ end })} disabled={disabled} /></Field>
          <Field label="Arbeitgeber im Ausland"><TextInput value={s.employer} onChange={(v) => change({ employer: v || null })} disabled={disabled} /></Field>
          <Field label="Wer trägt den Lohn?"><Select value={s.bears} onChange={(bears) => change({ bears })} options={inboundBearers} disabled={disabled} /></Field>
          <Field label="Betriebsstätte hier trägt ihn"><Select value={s.establishment} onChange={(establishment) => change({ establishment })} options={establishments} disabled={disabled} /></Field>
          <Field label="Tage außerhalb Deutschlands"><NumberInput digits={0} value={s.away} onChange={(v) => change({ away: v ?? 0 })} disabled={disabled} /></Field>
        </Fields>
        <div className="max-w-[640px]"><Switch checked={s.related} disabled={disabled} onChange={(related) => change({ related })} label="Beide Unternehmen gehören zu einer Gruppe" /></div>
        <Callout tone={check.result === 'open' ? 'warn' : 'plain'} title={{ taxed: 'Der Lohn ist in Deutschland steuerpflichtig', exempt: 'Nur der Heimatstaat besteuert den Lohn', open: 'Noch nicht entschieden' }[check.result]}><Reasons list={check.reasons} /></Callout>
        <Fields columns={2}><Field label="Lohnsteuer"><Select value={s.tax} onChange={(tax) => change({ tax })} options={inboundTaxes} disabled={disabled} /></Field></Fields>
        {s.tax === 'treaty' && <PaperFields c={s.certificate} set={(patch) => change({ certificate: { ...s.certificate, ...patch } })} disabled={disabled} />}
        <div className="max-w-[640px]"><Switch checked={s.proof} disabled={disabled} onChange={(value) => change({ proof: value })} label={proof.name ? `${proof.name} liegt vor` : 'Einstrahlung ist geklärt'} hint={proof.text} /></div>
        <Field label="Notiz"><TextInput value={s.note} onChange={(note) => change({ note: note || null })} disabled={disabled} /></Field>
        <p className="text-sm text-muted">Zahlt der Arbeitgeber im Ausland den Lohn, erfassen Sie ihn mit Lohnart 1655, Einmalzahlungen mit 2655: Er zählt für die Steuer, wird aber nicht ausgezahlt und nicht gebucht. Trägt das Unternehmen die Steuer, wählen Sie im Vertrag die Nettolohnvereinbarung.</p>
      </div>
    </Card>
  )
}
