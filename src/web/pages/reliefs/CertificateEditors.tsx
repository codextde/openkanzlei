import { useState } from 'react'
import { addMonths, formatMonth, today, year as yearOf } from '~/core/dates.ts'
import { type Certificate, type CertificateAsset, certificateLaw, type CertificateYear, type Contractor, emptyCertificateYear, type Outside, questionsOf, type WorkPackage } from '~/core/tax/reliefs/certificate.ts'
import { useClient } from '../../context.tsx'
import { Checkbox, Field, Fields, MoneyInput, NumberInput, Select, Switch, TextArea, TextInput } from '../../kit/index.ts'
import { Choice, Editor, Group, newId, State, Text } from '../dutyReports/shared.tsx'
import type { CertificateData } from './Certificate.tsx'

export const contractNames = { none: 'Nein', part: 'Teilweise', all: 'Vollständig' } as const
export type Edit = 'main' | 'texts' | { contractor: number } | { partner: number } | { pack: number } | { asset: number } | { year: number }
interface Props {
  edit: Edit
  found: CertificateData
  busy: boolean
  onSave?: (data: Certificate) => void
  onClose: () => void
}
const replace = <T,>(list: T[], index: number, item: T): T[] => (index < list.length ? list.map((x, n) => (n === index ? item : x)) : [...list, item])
const without = <T,>(list: T[], index: number): T[] => list.filter((_, n) => n !== index)

/** Text with the number of characters the portal still takes. */
function Answer({ label, hint, limit, value, onChange }: { label: string; hint: string; limit: number; value: string; onChange: (value: string) => void }) {
  const over = value.length - limit
  return <Field label={label} hint={`${hint} ${value.length.toLocaleString('de-DE')} von ${limit.toLocaleString('de-DE')} Zeichen.`} error={over > 0 ? `${over.toLocaleString('de-DE')} Zeichen zu lang` : undefined}><TextArea rows={limit > 1000 ? 8 : limit > 500 ? 6 : 3} value={value} onChange={onChange} /></Field>
}

export function Editors({ edit, found, busy, onSave, onClose }: Props) {
  const { data, project, years } = found
  const common = { busy, onClose }
  if (edit === 'main') return <MainEditor {...common} data={data} onSave={onSave} />
  if (edit === 'texts')
    return (
      <Editor {...common} start={data} title="Beschreibung" hint="Auf Deutsch, mit Fachbegriffen und so konkret wie möglich" onSave={onSave}>
        {(d, set) => <>{questionsOf(d).map((q) => <Answer key={q.key} label={q.label} hint={q.hint} limit={q.limit} value={d[q.key]} onChange={(value) => set({ [q.key]: value })} />)}</>}
      </Editor>
    )
  if ('contractor' in edit) {
    const n = edit.contractor
    const known = data.contractors[n]
    return (
      <Editor<Contractor> {...common} start={known ?? { id: newId(), name: '', kind: '', legalForm: '', country: 'DE', address: '', unknown: false, work: '', costs: {} }} title="Auftragnehmer"
        onSave={onSave && ((x) => onSave({ ...data, contractors: replace(data.contractors, n, x) }))} onRemove={known && onSave ? () => onSave({ ...data, contractors: without(data.contractors, n), packages: data.packages.map((w) => ({ ...w, by: w.by.filter((b) => b !== known.id) })) }) : undefined}>
        {(x, set) => <>
          <Switch checked={x.unknown} onChange={(unknown) => set({ unknown })} label="Steht noch nicht fest" hint="Dann genügen Land, Arbeiten und Kosten" />
          <OutsideFields value={x} set={set} short={x.unknown} />
          <Answer label="Welche Arbeiten er durchführt" hint="Was dabei erforscht oder entwickelt wird. Reine Fertigung und Routinemessungen zählen nicht." limit={certificateLaw.contractorLimit} value={x.work} onChange={(work) => set({ work })} />
          <Fields>{years.map((year) => <Field key={year} label={`Kosten ${year}`}><MoneyInput value={x.costs[year] ?? 0} onChange={(v) => set({ costs: { ...x.costs, [year]: v ?? 0 } })} /></Field>)}</Fields>
        </>}
      </Editor>
    )
  }
  if ('partner' in edit) {
    const n = edit.partner
    return (
      <Editor<Outside> {...common} start={data.partners[n] ?? { id: newId(), name: '', kind: '', legalForm: '', country: 'DE', address: '' }} title="Kooperationspartner" size="md"
        onSave={onSave && ((x) => onSave({ ...data, partners: replace(data.partners, n, x) }))} onRemove={data.partners[n] && onSave ? () => onSave({ ...data, partners: without(data.partners, n) }) : undefined}>
        {(x, set) => <OutsideFields value={x} set={set} />}
      </Editor>
    )
  }
  if ('pack' in edit) return <PackageEditor {...common} data={data} index={edit.pack} months={monthsOf(project)} onSave={onSave} />
  if ('asset' in edit) {
    const n = edit.asset
    return (
      <Editor<CertificateAsset> {...common} start={data.assets[n] ?? { name: '', maker: '', model: '', count: 1, why: '', price: 0, year: yearOf(today()), packages: [] }} title="Wirtschaftsgut"
        onSave={onSave && ((x) => onSave({ ...data, assets: replace(data.assets, n, x) }))} onRemove={data.assets[n] && onSave ? () => onSave({ ...data, assets: without(data.assets, n) }) : undefined}>
        {(a, set) => <>
          <Text label="Bezeichnung" value={a.name} onChange={(name) => set({ name })} />
          <Fields>
            <Text label="Hersteller" value={a.maker} onChange={(maker) => set({ maker })} />
            <Text label="Modell" value={a.model} onChange={(model) => set({ model })} />
            <Field label="Stückzahl"><NumberInput value={a.count} onChange={(count) => set({ count: count ?? 1 })} /></Field>
            <Field label="Kosten je Stück"><MoneyInput value={a.price} onChange={(price) => set({ price: price ?? 0 })} /></Field>
            <Field label="Jahr der Anschaffung"><Select value={a.year} onChange={(year) => set({ year })} options={yearsFrom(certificateLaw.assetFrom, Math.max(a.year, yearOf(today()) + 1))} /></Field>
          </Fields>
          <Field label="Beschreibung und Begründung" hint="Welche Aufgabe es im Vorhaben hat, bei mehreren Stück auch, warum so viele nötig sind"><TextArea rows={4} value={a.why} onChange={(why) => set({ why })} /></Field>
          {data.packages.length > 0 && <Group title="Benutzt in"><Picks options={data.packages.map((w) => [w.title, w.title])} value={a.packages} onChange={(packages) => set({ packages })} /></Group>}
        </>}
      </Editor>
    )
  }
  return <YearEditor {...common} data={data} year={edit.year} onSave={onSave} />
}

const yearsFrom = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, n) => ({ value: first + n, label: String(first + n) }))
const monthsOf = (p: { start: string; end: string | null }) => {
  const last = (p.end ?? addMonths(p.start, 36)).slice(0, 7)
  const list: { value: string; label: string }[] = []
  for (let day = `${p.start.slice(0, 7)}-01`; day.slice(0, 7) <= last; day = addMonths(day, 1)) list.push({ value: day.slice(0, 7), label: formatMonth(day.slice(0, 7)) })
  return list
}
const Picks = ({ options, value, onChange }: { options: [id: string, label: string][]; value: string[]; onChange: (value: string[]) => void }) => (
  <div className="grid gap-1.5">{options.map(([id, label]) => <Checkbox key={id} checked={value.includes(id)} onChange={(on) => onChange(on ? [...value, id] : value.filter((v) => v !== id))} label={label} />)}</div>
)
const OutsideFields = ({ value: x, set, short }: { value: Outside; set: (change: Partial<Outside>) => void; short?: boolean }) => (
  <>
    {!short && <Text label="Name" value={x.name} onChange={(name) => set({ name })} />}
    <Fields>
      <State label="Land" value={x.country} onChange={(country) => set({ country })} />
      {!short && <Text label="Rechtsform" value={x.legalForm} onChange={(legalForm) => set({ legalForm })} />}
    </Fields>
    {!short && <>
      <Text label="Art, Beziehung zum Antragsteller" value={x.kind} onChange={(kind) => set({ kind })} placeholder="Unabhängiges Unternehmen, verbundenes Unternehmen, Hochschule" />
      <Text label="Anschrift" value={x.address} onChange={(address) => set({ address })} />
    </>}
  </>
)

type Part = Omit<Props, 'edit' | 'found'> & { data: Certificate }
function MainEditor({ data, ...props }: Part) {
  const [words, setWords] = useState(data.keywords.join(', '))
  const keywords = words.split(',').map((w) => w.trim()).filter(Boolean)
  return (
    <Editor {...props} start={data} title="Angaben" hint="Titel und Laufzeit ändern Sie am Vorhaben selbst" onSave={props.onSave && ((d) => props.onSave!({ ...d, keywords }))}>
      {(d, set) => <>
        <Text label="Forschungszweig mit Unterkategorie" value={d.field} onChange={(field) => set({ field })} hint="Nach dem fachlichen Schwerpunkt des Vorhabens, nicht nach der Branche. Das Portal bietet eine Liste an." />
        <Group title="Wer forscht">
          <Switch checked={d.own} onChange={(own) => set({ own })} label="Eigene Mitarbeiter oder Inhaber" />
          <Choice label="In Auftrag gegeben" value={d.contract} onChange={(contract) => set({ contract })} options={contractNames} />
          <Switch checked={d.cooperation} onChange={(cooperation) => set({ cooperation })} label="Kooperation mit anderen Unternehmen oder Hochschulen" />
        </Group>
        <Text label="Verwertung" value={d.use} onChange={(use) => set({ use })} hint="Wirtschaftlich mit Zeitpunkt der Markteinführung, oder rein wissenschaftlich" />
        <Field label="Schlagworte" hint={`Mit Komma getrennt, mindestens drei. Eingetragen: ${keywords.length}`}><TextInput value={words} onChange={setWords} /></Field>
        <Text label="Vorhaben-ID eines früheren Bescheids" value={d.previous} onChange={(previous) => set({ previous })} hint="Nur wenn das Vorhaben schon beschieden ist und geändert neu eingereicht wird" />
        {d.previous && <Field label="Gründe für die erneute Einreichung"><TextArea rows={3} value={d.reasons} onChange={(reasons) => set({ reasons })} /></Field>}
      </>}
    </Editor>
  )
}

function PackageEditor({ data, index, months, onSave, ...props }: Part & { index: number; months: { value: string; label: string }[] }) {
  const client = useClient()
  const known = data.packages[index]
  const people: [string, string][] = [...(data.own ? [['own', client.name] as [string, string]] : []), ...(data.contract === 'none' ? [] : data.contractors.map((x): [string, string] => [x.id, x.name || 'Noch unbekannt']))]
  return (
    <Editor<WorkPackage> {...props} start={known ?? { title: '', from: months[0]!.value, to: months.at(-1)!.value, by: people.length === 1 ? [people[0]![0]] : [], months: 0, hours: 0 }} title="Arbeitspaket" size="md"
      onSave={onSave && ((x) => onSave({ ...data, packages: replace(data.packages, index, x) }))} onRemove={known && onSave ? () => onSave({ ...data, packages: without(data.packages, index) }) : undefined}>
      {(w, set) => <>
        <Text label="Titel" value={w.title} onChange={(title) => set({ title })} />
        <Fields>
          <Field label="Von"><Select value={w.from} onChange={(from) => set({ from })} options={months} /></Field>
          <Field label="Bis"><Select value={w.to} onChange={(to) => set({ to })} options={months} /></Field>
          <Field label="Personenmonate"><NumberInput digits={2} value={w.months} onChange={(v) => set({ months: v ?? 0 })} /></Field>
          <Field label="Eigenleistung in Stunden" hint="Nur Inhaber und Gesellschafter"><NumberInput digits={2} value={w.hours} onChange={(v) => set({ hours: v ?? 0 })} /></Field>
        </Fields>
        {people.length > 0 && <Group title="Durchführung durch"><Picks options={people} value={w.by} onChange={(by) => set({ by })} /></Group>}
      </>}
    </Editor>
  )
}

function YearEditor({ data, year, onSave, ...props }: Part & { year: number }) {
  const index = data.years.findIndex((y) => y.year === year)
  const money = (y: CertificateYear, set: (change: Partial<CertificateYear>) => void, key: 'pay' | 'material' | 'misc' | 'aidPay' | 'aidContracts', label: string, hint?: string) => <Field label={label} hint={hint}><MoneyInput value={y[key]} onChange={(v) => set({ [key]: v ?? 0 })} /></Field>
  const months = (y: CertificateYear, set: (change: Partial<CertificateYear>) => void, key: 'science' | 'technical' | 'other', label: string) => <Field label={label}><NumberInput digits={2} value={y[key]} onChange={(v) => set({ [key]: v ?? 0 })} /></Field>
  return (
    <Editor {...props} start={data.years[index] ?? emptyCertificateYear(year)} title={`Kosten und Personal ${year}`} hint="Planwerte genügen. Genau abgerechnet wird erst beim Finanzamt." size="md" onSave={onSave && ((y) => onSave({ ...data, years: replace(data.years, index < 0 ? data.years.length : index, y) }))}>
      {(y, set) => <>
        <Fields columns={1}>{money(y, set, 'pay', 'Personalkosten', 'Lohn der Forschenden mit Arbeitgeberanteil')}</Fields>
        <Group title="Personenmonate">
          <Fields columns={3}>{months(y, set, 'science', 'Wissenschaft')}{months(y, set, 'technical', 'Technik')}{months(y, set, 'other', 'Sonstige')}</Fields>
          <Field label="Eigenleistung in Stunden" hint="Nur Inhaber und Gesellschafter, höchstens 40 Stunden je Woche"><NumberInput digits={2} value={y.ownHours} onChange={(v) => set({ ownHours: v ?? 0 })} /></Field>
        </Group>
        <Fields>{money(y, set, 'material', 'Sachkosten')}{money(y, set, 'misc', 'Sonstige Kosten')}{money(y, set, 'aidPay', 'Personalkosten mit anderer Förderung')}{money(y, set, 'aidContracts', 'Auftragskosten mit anderer Förderung')}</Fields>
      </>}
    </Editor>
  )
}
