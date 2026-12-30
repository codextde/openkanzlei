import { useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { formatEuro } from '~/core/money.ts'
import { type DisclosureResult, disclosureResults, type EntryReason, entryReasons } from '~/core/public/measures.ts'
import { api, documentUrl, type Out } from '../../api.ts'
import { Badge, Button, Callout, Card, DateInput, Field, Fields, Menu, MoneyInput, Select, Switch, Table, TextArea, TextInput } from '../../kit/index.ts'
import { CourtFileSheet } from './CourtFile.tsx'
import type { Case } from './Enforcement.tsx'
import { FormDialog, type TownScope } from './shared.tsx'

type Disclosure = Out<'public', 'disclosures'>[number]
type Step = 'served' | 'finish' | 'deposit' | 'enter' | 'entryServed' | 'entrySent' | 'entryEnded'
function state(d: Disclosure) {
  if (d.entryOn && !d.entryEndedOn) return !d.entryServedOn ? <Badge tone="warn">Eintragung zustellen</Badge> : !d.open && !d.entrySentOn ? <Badge tone="good">Gezahlt, bitte aufheben</Badge> : d.entrySentOn ? <Badge tone="accent">Eintragung übermittelt</Badge> : <Badge tone="warn">Übermitteln ab {formatDate(d.sendFrom!)}</Badge>
  if (d.result) return <Badge tone={d.result === 'given' || d.result === 'paid' ? 'good' : d.result === 'dropped' ? 'plain' : 'bad'}>{disclosureResults[d.result]}</Badge>
  if (d.office) return <Badge tone="accent">Beim Gerichtsvollzieher</Badge>
  if (d.tooEarly) return <Badge tone="bad">Termin zu früh</Badge>
  return d.servedOn ? <Badge tone="accent">Termin {formatDate(d.day!)}</Badge> : <Badge tone="warn">Zustellung fehlt</Badge>
}
/** Who has to say what he owns, and who goes into the list of debtors. */
export function Disclosures({ scope, may, reference }: { scope: TownScope; may: boolean; reference?: string }) {
  const { clientId, day } = scope
  const { data } = api.public.disclosures.use({ clientId, reference, day })
  const [asked, setAsked] = useState<{ step: Step; d: Disclosure } | null>(null)
  const [filed, setFiled] = useState<Disclosure | null>(null)
  if (!data?.length) return null
  const open = (id: number | null) => id && window.open(documentUrl(clientId, id), '_blank')
  const act = (label: string, step: Step, d: Disclosure, when: boolean) => may && when && { label, onSelect: () => setAsked({ step, d }) }
  return (
    <Card title="Vermögensauskunft" flush>
      <Table<Disclosure>
        rows={data} rowKey={(d) => d.id} height={320}
        columns={[
          { key: 'nr', label: 'Nr.', width: 60 }, { key: 'name', label: 'Person', render: (d) => <span className="block py-1">{d.name}<span className="block text-sm text-muted">{d.office ? d.office.name : `Termin ${formatDate(d.day!)}, ${d.time} Uhr`}</span></span> },
          { key: 'date', label: 'Vom', type: 'date', wide: true }, { key: 'open', label: 'Offen', type: 'money', wide: true }, { key: 'state', label: 'Stand', sortable: false, render: state },
          { key: 'x', label: '', sortable: false, width: 60, render: (d) => <Menu trigger={(props) => <Button size="sm" look="quiet" aria-label={`Vermögensauskunft ${d.nr} bearbeiten`} {...props}>…</Button>} items={[
            { label: d.office ? 'Auftrag ansehen' : 'Ladung ansehen', onSelect: () => open(d.documentId) }, d.recordId !== null && { label: 'Niederschrift ansehen', onSelect: () => open(d.recordId) }, d.entryId !== null && { label: 'Anordnung ansehen', onSelect: () => open(d.entryId) },
            !d.office && (d.result === 'given' || d.entryOn !== null) && { label: 'Datei für das Gericht', onSelect: () => setFiled(d) },
            act('Zustellung eintragen', 'served', d, !d.office && !d.servedOn && !d.result), act('Ergebnis eintragen', 'finish', d, !d.result), act('Hinterlegung eintragen', 'deposit', d, d.result === 'given' && !d.office && !d.depositedOn),
            act('Eintragung anordnen', 'enter', d, d.reasons.length > 0), act('Zustellung der Anordnung eintragen', 'entryServed', d, d.entryOn !== null && !d.entryServedOn && !d.entryEndedOn), act('Übermittlung an das Gericht eintragen', 'entrySent', d, d.entryServedOn !== null && !d.entrySentOn && !d.entryEndedOn), act('Anordnung aufheben', 'entryEnded', d, d.entryOn !== null && !d.entryEndedOn),
          ]} /> },
        ]}
      />
      {asked && <StepDialog scope={scope} {...asked} onClose={() => setAsked(null)} />}
      {filed && <CourtFileSheet scope={scope} may={may} d={filed} onClose={() => setFiled(null)} />}
    </Card>
  )
}

const steps: Record<Exclude<Step, 'finish' | 'enter'>, { title: string; label: string; hint: string }> = {
  served: { title: 'Zustellung der Ladung', label: 'Zugestellt am', hint: 'Tag auf der Zustellungsurkunde. Zugestellt wird der Person selbst. Damit entsteht die Gebühr, und es laufen zwei Wochen zum Zahlen.' },
  deposit: { title: 'Hinterlegung', label: 'Hinterlegt am', hint: 'Die Datei für das zentrale Vollstreckungsgericht schreibt das Programm im selben Menü. Lesen Sie seine Antwort ein, trägt sich dieser Tag selbst ein.' },
  entryServed: { title: 'Zustellung der Anordnung', label: 'Zugestellt am', hint: 'Tag auf der Zustellungsurkunde.' },
  entrySent: { title: 'Übermittlung', label: 'Übermittelt am', hint: 'Die Datei für das zentrale Vollstreckungsgericht schreibt das Programm im selben Menü. Prüfen Sie vorher, ob inzwischen alles gezahlt ist.' },
  entryEnded: { title: 'Anordnung aufheben', label: 'Aufgehoben am', hint: 'Zum Beispiel, weil alles gezahlt ist. Steht die Person schon im Verzeichnis, teilen Sie dem Gericht die Zahlung mit.' },
}
function StepDialog({ scope: { clientId, day }, step, d, onClose }: { scope: TownScope; step: Step; d: Disclosure; onClose: () => void }) {
  const [date, setDate] = useState<string | null>(day)
  const [result, setResult] = useState<DisclosureResult>('given')
  const [assets, setAssets] = useState('')
  const [fee, setFee] = useState<number | null>(d.fee || null)
  const [reason, setReason] = useState<EntryReason>(d.reasons[0] ?? 'absent')
  const done = { onSuccess: onClose }
  const serve = api.public.serveSummons.useMutation({ success: (r) => `Zahlen bis ${formatDate(r.payBy)}, Termin frühestens am ${formatDate(r.first)}`, ...done })
  const finish = api.public.finishDisclosure.useMutation({ success: 'Ergebnis eingetragen', ...done })
  const deposit = api.public.depositDisclosure.useMutation({ success: 'Hinterlegung eingetragen', ...done })
  const enter = api.public.orderEntry.useMutation({ success: 'Anordnung geschrieben. Bitte lassen Sie sie zustellen.', ...done })
  const follow = api.public.followEntry.useMutation({ success: 'Eingetragen', ...done })
  const id = d.id
  if (step === 'finish') {
    const held = result === 'given' || result === 'absent' || result === 'refused'
    return (
      <FormDialog title={`Ergebnis der Vermögensauskunft ${d.nr}`} hint={d.name} action="Eintragen" busy={finish.isPending} disabled={!date || (result === 'given' && assets.trim().length < 5)} onClose={onClose} onSubmit={() => finish.mutate({ clientId, id, result, date: date!, assets: held ? assets : '', fee: fee ?? 0 })}>
        <Fields><Field label="Ergebnis"><Select value={result} onChange={(v) => setResult(v ?? result)} options={disclosureResults} /></Field><Field label="Am"><DateInput min={d.servedOn ?? d.date} value={date} onChange={setDate} /></Field></Fields>
        {held && <Field label={result === 'given' ? 'Angaben zum Vermögen' : 'Verlauf'} hint={result === 'given' ? 'Konten, Einkünfte, Fahrzeuge, Grundstücke, Forderungen, Verkäufe an Nahestehende und Geschenke' : undefined}><TextArea rows={5} value={assets} onChange={setAssets} /></Field>}
        <Field label={d.office ? 'Kosten des Gerichtsvollziehers' : 'Gebühr'} hint={d.office ? 'Aus seiner Kostenrechnung' : 'Entfällt der Termin, können Sie die Gebühr senken oder erlassen.'}><MoneyInput value={fee} onChange={setFee} /></Field>
      </FormDialog>
    )
  }
  if (step === 'enter') return (
    <FormDialog title="Eintragung in das Schuldnerverzeichnis" hint={`${d.name}, ${formatEuro(d.open)} offen`} action="Anordnen" busy={enter.isPending} disabled={!date} onClose={onClose} onSubmit={() => enter.mutate({ clientId, id, reason, date: date! })}>
      <Field label="Grund"><Select value={reason} onChange={(v) => setReason(v ?? reason)} options={Object.fromEntries(d.reasons.map((r) => [r, entryReasons[r]])) as Record<EntryReason, string>} /></Field>
      <Field label="Am"><DateInput min={d.heldOn ?? d.date} value={date} onChange={setDate} /></Field>
      <Callout>Prüfen Sie vorher, ob die Eintragung angemessen ist. Bei kleinen Beträgen oder wenn die Person in Raten zahlt, ist sie es oft nicht.</Callout>
    </FormDialog>
  )
  const text = steps[step]
  const save = () => step === 'served' ? serve.mutate({ clientId, id, servedOn: date! }) : step === 'deposit' ? deposit.mutate({ clientId, id, date: date! }) : follow.mutate({ clientId, id, step: step === 'entryServed' ? 'served' : step === 'entrySent' ? 'sent' : 'ended', date: date! })
  return (
    <FormDialog size="sm" title={text.title} hint={d.name} action="Eintragen" busy={serve.isPending || deposit.isPending || follow.isPending} disabled={!date} onClose={onClose} onSubmit={save}>
      <Field label={text.label} hint={text.hint}><DateInput min={d.date} value={date} onChange={setDate} /></Field>
    </FormDialog>
  )
}

export function SummonDialog({ scope: { clientId, day }, found, onClose }: { scope: TownScope; found: Case; onClose: () => void }) {
  const { data: terms } = api.public.disclosureTerms.use({ clientId, reference: found.reference, date: day })
  const [form, setForm] = useState({ bailiff: undefined as boolean | undefined, checkedOn: null as string | null, again: '', day: undefined as string | null | undefined, time: '10:00', place: undefined as string | undefined, fee: undefined as number | null | undefined, name: 'Gerichtsvollzieherverteilerstelle beim Amtsgericht', street: '', zip: '', city: '' })
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change })
  const summon = api.public.summon.useMutation({ success: (r) => `Schreiben ${r.nr} liegt bereit`, onSuccess: onClose })
  const bailiff = form.bailiff ?? Boolean(terms?.limited)
  const appointment = { day: form.day === undefined ? (terms?.first ?? null) : form.day, place: form.place ?? terms?.place ?? '', fee: form.fee === undefined ? (terms?.fee ?? null) : form.fee }
  const { name, street, zip, city } = form
  return (
    <FormDialog
      title="Vermögensauskunft verlangen" hint={`${found.name}, ${formatEuro(found.sums.total)} offen`} action={bailiff ? 'Auftrag schreiben' : 'Ladung schreiben'} busy={summon.isPending} onClose={onClose}
      disabled={!terms || !form.checkedOn || (terms.given !== null && form.again.trim().length < 10) || (bailiff ? !name || !city : !appointment.day || !appointment.place)}
      onSubmit={() => summon.mutate({ clientId, reference: found.reference, date: day, checkedOn: form.checkedOn, again: form.again || null, office: bailiff ? { name, street, zip, city } : null, day: appointment.day, time: form.time, place: appointment.place, fee: appointment.fee ?? 0 })}
    >
      {terms?.limited && <Callout tone="warn">{terms.limited}</Callout>}
      <Field label="Beim zentralen Vollstreckungsgericht abgefragt am" hint="Liegt dort ein Verzeichnis aus den letzten zwei Jahren, brauchen Sie keine neue Auskunft."><DateInput max={day} value={form.checkedOn} onChange={(checkedOn) => set({ checkedOn })} /></Field>
      {terms?.given && <Field label="Was hat sich wesentlich geändert?" hint={`Die letzte Auskunft ist vom ${formatDate(terms.given)}. Ohne Grund ist eine neue erst ab ${formatDate(terms.askAgain!)} möglich.`}><TextArea rows={2} value={form.again} onChange={(again) => set({ again })} /></Field>}
      {terms?.officer && <Switch checked={bailiff} onChange={(v) => set({ bailiff: v })} label="Der Gerichtsvollzieher nimmt die Auskunft ab" />}
      {bailiff ? (
        <Fields><Field label="Stelle"><TextInput value={name} onChange={(v) => set({ name: v })} /></Field><Field label="Straße"><TextInput value={street} onChange={(v) => set({ street: v })} /></Field><Field label="Postleitzahl"><TextInput value={zip} onChange={(v) => set({ zip: v })} /></Field><Field label="Ort"><TextInput value={city} onChange={(v) => set({ city: v })} /></Field></Fields>
      ) : <>
        <Fields><Field label="Termin am" hint={terms ? `Frühestens ab ${formatDate(terms.first)}, wenn die Post vier Tage braucht` : undefined}><DateInput value={appointment.day} onChange={(v) => set({ day: v })} /></Field><Field label="Uhrzeit"><TextInput type="time" value={form.time} onChange={(time) => set({ time })} /></Field></Fields>
        <Field label="Ort"><TextInput value={appointment.place} onChange={(place) => set({ place })} /></Field>
        <Field label="Gebühr" hint={terms?.feeLaw || undefined}><MoneyInput value={appointment.fee} onChange={(fee) => set({ fee })} /></Field>
        <Callout>Das Schreiben fordert zuerst zur Zahlung in zwei Wochen auf. Lassen Sie es der Person selbst förmlich zustellen.</Callout>
      </>}
    </FormDialog>
  )
}
