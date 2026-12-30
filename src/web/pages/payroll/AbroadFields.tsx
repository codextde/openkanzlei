import { type ReactNode, useState } from 'react'
import { ChevronDown, Plus, Trash2 } from 'lucide-react'
import { addDays, addMonths, formatDate, today } from '~/core/dates.ts'
import { decreeCheck, socialCheck, treatyCheck } from '~/core/payroll/abroadCheck.ts'
import { type Abroad, countryName, decreeActivities, directTargets, establishments, hasTreaty, newAbroad, newStay, payBearers, splitMethods, type Stay, stayTaxes } from '~/core/payroll/abroadKinds.ts'
import { Badge, Button, Callout, Card, cx, DateInput, Field, Fields, NumberInput, Select, Switch, TextInput } from '../../kit/index.ts'
import { BorderFields, PaperFields } from './BorderFields.tsx'
import { countryOptions } from './countryOptions.ts'
import type { FormProps } from './recordFields.tsx'

const period = (s: Stay) => `${formatDate(s.start)} bis ${formatDate(s.end)}`

/** Work abroad: stays with tax and social security, and how the pay is split. */
export function AbroadFields({ r, set, disabled, from }: FormProps) {
  const a = r.abroad ?? null
  const [open, setOpen] = useState<number | null>(a?.stays.length === 1 ? 0 : null)
  const start = from ?? today()
  const add = () => {
    const stays = a?.stays ?? []
    set({ abroad: { ...(a ?? newAbroad()), stays: [...stays, newStay(start, addDays(addMonths(start, 1), -1))] } })
    setOpen(stays.length)
  }
  if (!a?.stays.length) return <BorderFields {...{ r, set, disabled, from }}><Button icon={Plus} onClick={add}>Auslandseinsatz</Button></BorderFields>
  const change = (patch: Partial<Abroad>) => set({ abroad: { ...a, ...patch } })
  const stay = (n: number, patch: Partial<Stay>) => change({ stays: a.stays.map((s, i) => (i === n ? { ...s, ...patch } : s)) })
  const exempt = a.stays.some((s) => s.tax !== 'home')
  return (
    <>
    <Card title="Auslandseinsätze" actions={!disabled && <Button look="quiet" size="sm" icon={Plus} onClick={add}>Weiterer Einsatz</Button>}>
      <div className="flex flex-col gap-3">
        {a.stays.map((s, n) => (
          <section key={n} className="border border-line rounded-lg">
            <button type="button" aria-expanded={open === n} onClick={() => setOpen(open === n ? null : n)} className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-hover rounded-lg">
              <span className="font-medium">{countryName(s.country)}</span>
              <span className="text-muted">{period(s)}</span>
              <span className="flex-1" />
              <Badge tone={s.tax === 'home' ? undefined : s.certificate.received ? 'good' : 'warn'}>{s.tax === 'home' ? 'Steuer in Deutschland' : s.certificate.received ? 'steuerfrei' : 'Bescheinigung fehlt'}</Badge>
              {s.sv === 'foreign' && <Badge>im Ausland versichert</Badge>}
              <ChevronDown size={16} className={cx('text-faint transition-transform', open === n && 'rotate-180')} />
            </button>
            {open === n && <div className="px-3 pt-3 pb-3"><StayFields s={s} all={a.stays} set={(patch) => stay(n, patch)} disabled={disabled} remove={() => (change({ stays: a.stays.filter((_, i) => i !== n) }), setOpen(null))} /></div>}
          </section>
        ))}
        {exempt && <SplitFields a={a} change={change} disabled={disabled} />}
        <p className="text-sm text-muted">Die Einsätze gelten mit ihren eigenen Daten, auch für schon abgerechnete Monate. Steuerfrei bleibt der Lohn am Ende nur, wenn der Mitarbeiter in seiner Steuererklärung die Steuer im Einsatzland nachweist (§ 50d Abs. 8 und 9 EStG). Beim Lohnsteuerabzug spielt das keine Rolle.</p>
      </div>
    </Card>
    {(r.commuter || r.inbound) && <BorderFields {...{ r, set, disabled, from }} />}
    </>
  )
}

function StayFields({ s, all, set, disabled, remove }: { s: Stay; all: Stay[]; set: (patch: Partial<Stay>) => void; disabled: boolean; remove: () => void }) {
  const certificate = (patch: Partial<Stay['certificate']>) => set({ certificate: { ...s.certificate, ...patch } })
  const treaty = treatyCheck(all, s)
  const decree = decreeCheck(all, s)
  const social = socialCheck(s)
  const checked = treaty && s.tax !== 'decree'
    ? { tone: treaty.result === 'home' ? 'plain' as const : 'warn' as const, title: { home: 'Der Lohn bleibt in Deutschland steuerpflichtig', abroad: `${countryName(s.country)} darf den Lohn besteuern`, open: 'Noch nicht entschieden' }[treaty.result], reasons: treaty.reasons }
    : { tone: decree.result === 'yes' ? 'good' as const : 'plain' as const, title: decree.result === 'yes' ? 'Der Auslandstätigkeitserlass ist anwendbar' : 'Der Auslandstätigkeitserlass gilt nicht', reasons: decree.reasons }
  return (
    <div className="flex flex-col gap-3">
      <Fields columns={3}>
        <Field label="Land"><Select value={s.country} onChange={(country) => set({ country })} options={countryOptions} disabled={disabled} /></Field>
        <Field label="Erster Tag"><DateInput value={s.start} onChange={(start) => start && set({ start, ...(s.end < start ? { end: start } : {}) })} disabled={disabled} /></Field>
        <Field label="Letzter Tag"><DateInput value={s.end} onChange={(end) => end && set({ end })} disabled={disabled} /></Field>
        <Field label="Wer trägt den Lohn?"><Select value={s.bears} onChange={(bears) => set({ bears })} options={payBearers} disabled={disabled} /></Field>
        <Field label="Trägt ihn eine Betriebsstätte dort?"><Select value={s.establishment} onChange={(establishment) => set({ establishment })} options={establishments} disabled={disabled} /></Field>
        <Field label="Tage ohne Aufenthalt dort" hint="Zum Beispiel Urlaub an einem anderen Ort"><NumberInput digits={0} value={s.away} onChange={(v) => set({ away: v ?? 0 })} disabled={disabled} /></Field>
      </Fields>
      <div className="max-w-[640px]"><Switch checked={s.weekendsHome} disabled={disabled} onChange={(weekendsHome) => set({ weekendsHome })} label="Wochenenden nicht im Einsatzland" hint="Samstage und Sonntage zählen dann nicht für die 183 Tage" /></div>
      {!hasTreaty(s.country) && (
        <>
          <Fields columns={2}><Field label="Tätigkeit nach dem Auslandstätigkeitserlass"><Select value={s.activity} onChange={(activity) => set({ activity })} options={decreeActivities} disabled={disabled} /></Field></Fields>
          <div className="max-w-[640px]"><Switch checked={s.foreignTax} disabled={disabled} onChange={(foreignTax) => set({ foreignTax })} label="Im Einsatzland fallen im Schnitt mindestens 10 % Steuer an" /></div>
        </>
      )}
      <Callout tone={checked.tone} title={checked.title}><ul>{checked.reasons.map((t) => <li key={t}>{t}</li>)}</ul></Callout>

      <Fields columns={2}><Field label="Lohnsteuer"><Select value={s.tax} onChange={(tax) => set({ tax })} options={stayTaxes} disabled={disabled} /></Field></Fields>
      {s.tax !== 'home' && <PaperFields c={s.certificate} set={certificate} disabled={disabled} />}
      {s.tax !== 'home' && <div className="max-w-[640px]"><Switch checked={s.hypoTax} disabled={disabled} onChange={(hypoTax) => set({ hypoTax })} label="Hypothetische Steuer einbehalten" hint="Der Betrieb behält die Steuer ein, die in Deutschland anfiele, und zahlt dafür die Steuer im Einsatzland. Die Beiträge zur Sozialversicherung rechnet das Programm ohne diesen Abzug, bitte mit der Krankenkasse klären" /></div>}
      <Fields columns={2}><Field label="Sozialversicherung" hint={social.text}><Select value={s.sv} onChange={(sv) => set({ sv })} options={{ german: 'Bleibt in Deutschland (Ausstrahlung)', foreign: 'Geht auf das Einsatzland über' }} disabled={disabled} /></Field></Fields>
      {social.proof && (
        <div className="max-w-[640px]">
          <Switch checked={s.proof} disabled={disabled} onChange={(proof) => set({ proof })} label={`${social.proof} liegt vor`} hint={social.proof.startsWith('A1') ? 'Die Angaben für den Antrag stellen Sie unter Meldungen, Bescheinigungen zusammen' : 'Den Antrag stellen Sie bei der Krankenkasse oder der DVKA'} />
        </div>
      )}
      <Field label="Notiz"><TextInput value={s.note} onChange={(note) => set({ note: note || null })} disabled={disabled} /></Field>
      <div className="flex flex-wrap gap-2">
        {social.proof?.startsWith('A1') && !s.proof && <Button size="sm" href="/lohn-meldungen?ansicht=bescheinigungen">A1 beantragen</Button>}
        {!disabled && <Button size="sm" look="quiet" icon={Trash2} onClick={remove}>Einsatz löschen</Button>}
      </div>
    </div>
  )
}

/** Entries that change the split of the pay by working days. */
function SplitFields({ a, change, disabled }: { a: Abroad; change: (patch: Partial<Abroad>) => void; disabled: boolean }) {
  const month = (a.stays.at(-1)?.start ?? today()).slice(0, 7)
  const bin = (label: string, onClick: () => void) => !disabled && <Button size="sm" look="quiet" icon={Trash2} aria-label={label} onClick={onClick} />
  const group = (title: string, hint: string, action: string, add: () => void, rows: ReactNode[]) => (
    <div>
      <div className="flex items-start justify-between gap-3"><div><div className="font-medium">{title}</div><p className="text-sm text-muted">{hint}</p></div>{!disabled && <Button size="sm" look="quiet" icon={Plus} onClick={add}>{action}</Button>}</div>
      {rows.length > 0 && <div className="flex flex-col gap-2 mt-2">{rows}</div>}
    </div>
  )
  const day = (n: number, patch: Partial<Abroad['days'][number]>) => change({ days: a.days.map((d, i) => (i === n ? { ...d, ...patch } : d)) })
  const count = (n: number, key: 'abroad' | 'home' | 'both', label: string) => <Field label={label}><NumberInput value={a.days[n]![key]} onChange={(v) => day(n, { [key]: v ?? 0 })} disabled={disabled} /></Field>
  const monthField = (value: string, set: (month: string) => void) => <Field label="Monat ab"><DateInput value={`${value}-01`} onChange={(v) => v && set(v.slice(0, 7))} disabled={disabled} /></Field>
  return (
    <section className="flex flex-col gap-4 border-t border-line pt-4">
      <Fields columns={2}><Field label="Aufteilung während des Jahres" hint="Im Dezember oder beim Austritt rechnet das Programm alle Monate nach den wirklichen Arbeitstagen des Jahres nach"><Select value={a.method} onChange={(method) => change({ method })} options={splitMethods} disabled={disabled} /></Field></Fields>
      {group('Abweichende Arbeitstage', 'Sonst zählen Wochenplan, deutsche Feiertage und Fehlzeiten. Feiertage im Einsatzland und einzelne Tage in Deutschland bitte hier berichtigen.', 'Monat', () => change({ days: [...a.days, { month, abroad: 0, home: 0, both: 0 }] }),
        a.days.map((d, n) => <div key={n} className="flex flex-wrap items-end gap-2"><div className="flex-1 min-w-0"><Fields columns={4}>{monthField(d.month, (m) => day(n, { month: m }))}{count(n, 'abroad', 'Im Ausland')}{count(n, 'home', 'In Deutschland')}{count(n, 'both', 'An beiden Orten')}</Fields></div>{bin('Monat löschen', () => change({ days: a.days.filter((_, i) => i !== n) }))}</div>))}
      {group('Bezüge mit eigener Zuordnung', 'Auslandszulage (1650) und Einmalzahlung für den Einsatz (1651) zählen immer zum Einsatz, alle anderen Lohnarten nach Tagen.', 'Lohnart', () => change({ direct: [...a.direct, { nr: '2030', to: 'lastYear' }] }),
        a.direct.map((d, n) => {
          const set = (patch: Partial<typeof d>) => change({ direct: a.direct.map((x, i) => (i === n ? { ...x, ...patch } : x)) })
          return <div key={n} className="flex items-end gap-2"><Field label="Lohnart" className="w-28"><TextInput value={d.nr} maxLength={8} onChange={(nr) => set({ nr })} disabled={disabled} /></Field><Field label="Gehört" className="flex-1"><Select value={d.to} onChange={(to) => set({ to })} options={directTargets} disabled={disabled} /></Field>{bin('Lohnart löschen', () => change({ direct: a.direct.filter((_, i) => i !== n) }))}</div>
        }))}
      {group('Neue Stelle mit neuem Gehalt', 'Mit einer Beförderung beginnt die Aufteilung des laufenden Lohns neu.', 'Stelle', () => change({ periods: [...a.periods, month] }),
        a.periods.map((p, n) => <div key={n} className="flex items-end gap-2"><div className="w-44">{monthField(p, (m) => change({ periods: a.periods.map((x, i) => (i === n ? m : x)) }))}</div>{bin('Stelle löschen', () => change({ periods: a.periods.filter((_, i) => i !== n) }))}</div>))}
    </section>
  )
}
