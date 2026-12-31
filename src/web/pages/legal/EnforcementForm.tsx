import { Plus, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { formatDate } from '~/core/dates.ts'
import { bailiffBill, expectedItems, scheduleSince } from '~/core/legal/bailiffCosts.ts'
import { type FormPerson, type PersonKind, personKinds } from '~/core/legal/forms/fields.ts'
import { settlements, thirdPartyKinds } from '~/core/legal/forms/orderForms.ts'
import { formatEuro } from '~/core/money.ts'
import { api, type ApiError, type Out } from '../../api.ts'
import { Button, Callout, Checkbox, DateInput, Field, Fields, Form, MoneyInput, Segmented, Select, Sheet, Spinner, Switch, TextInput } from '../../kit/index.ts'
import type { MatterData } from './Matter.tsx'

type Input = Out<'legal', 'enforcementDraft'>
type Bailiff = Extract<Input, { kind: 'bailiff' }>
type Attachment = Extract<Input, { kind: 'attachment' }>
export type Enforcement = Out<'legal', 'enforcements'>[number]
const heads = { bailiff: 'Gerichtsvollzieher beauftragen', attachment: 'Forderung pfänden' }

export function EnforcementSheet({ matter, claimId, kind, saved, onClose }: { matter: MatterData; claimId: number; kind: Input['kind']; saved?: Enforcement; onClose: () => void }) {
  const { data, error } = api.legal.enforcementDraft.use(saved ? false : { matterId: matter.id, claimIds: [claimId], kind }, { keepPrevious: false })
  const input = saved?.input ?? data
  if (error) return <Sheet open onClose={onClose} title={heads[kind]}><Callout tone="warn">{error.message}</Callout></Sheet>
  return input ? <Editor matter={matter} first={input} id={saved?.id} onClose={onClose} /> : <Sheet open size="lg" onClose={onClose} title={heads[kind]}><Spinner /></Sheet>
}

function Editor({ matter, first, id, onClose }: { matter: MatterData; first: Input; id?: number; onClose: () => void }) {
  const [form, setForm] = useState<Input>(first)
  const [error, setError] = useState<ApiError | null>(null)
  const set = (change: Partial<Bailiff> | Partial<Attachment>) => setForm((f) => ({ ...f, ...change }) as Input)
  const save = api.legal.saveEnforcement.useMutation({ success: 'Gespeichert. Die Formulare stehen in der Liste.', onSuccess: onClose, onError: (e) => (setError(e), true) })
  const debtorId = matter.claims.find((c) => c.id === first.claimIds[0])?.debtorId
  const titled = matter.claims.filter((c) => c.titleKind && c.debtorId === debtorId && c.status === 'open')
  const { data: costs } = api.legal.enforcementCosts.use(form.claimIds.length ? { matterId: matter.id, claimIds: form.claimIds, kind: form.kind, noInputTax: form.creditor.noInputTax, ...(form.kind === 'bailiff' ? { settlement: form.settlement, seizure: form.seizure, disclosure: form.disclosure } : {}) } : false)
  return (
    <Sheet open size="lg" onClose={onClose} title={heads[form.kind]} footer={<><span className="mr-auto min-w-0 truncate text-muted">{costs && <>Beizutreiben {formatEuro(costs.total)} und laufende Zinsen</>}</span><Button onClick={onClose}>Abbrechen</Button><Button look="primary" type="submit" form="enforcement" busy={save.isPending} disabled={!form.claimIds.length}>Speichern</Button></>}>
      <Form id="enforcement" onSubmit={() => save.mutate({ id, matterId: matter.id, input: form })} className="grid gap-6">
        {error && <Callout tone="bad">{error.message}</Callout>}
        {titled.length > 1 && <Part title="Aus welchen Titeln">{titled.map((c) => <Checkbox key={c.id} checked={form.claimIds.includes(c.id)} onChange={(on) => set({ claimIds: on ? [...form.claimIds, c.id] : form.claimIds.filter((x) => x !== c.id) })} label={`${c.title}, offen ${formatEuro(c.total)}`} />)}</Part>}
        <Office form={form} set={set} />
        <Part title="Schuldner">
          <PersonFields value={form.debtor} onChange={(p) => set({ debtor: { ...form.debtor, ...p } })} error={error?.field === 'debtor' ? 'Bitte wählen' : undefined} />
          <Fields>
            {form.debtor.kind !== 'company' && <Field label="Geburtsdatum" hint="Hilft bei Auskünften, wenn bekannt"><DateInput value={form.debtor.birthDate} onChange={(birthDate) => set({ debtor: { ...form.debtor, birthDate } })} /></Field>}
            {form.debtor.kind === 'company' && <><Field label="Vertreten durch"><TextInput value={form.debtor.representative} onChange={(representative) => set({ debtor: { ...form.debtor, representative } })} /></Field><Field label="Registergericht"><TextInput value={form.debtor.registerCourt} onChange={(registerCourt) => set({ debtor: { ...form.debtor, registerCourt } })} /></Field><Field label="Registernummer"><TextInput value={form.debtor.registerNo} onChange={(registerNo) => set({ debtor: { ...form.debtor, registerNo } })} /></Field></>}
          </Fields>
        </Part>
        {form.kind === 'bailiff' ? <BailiffPart form={form} set={set} /> : <ThirdParties form={form} set={set} />}
        <Part title="Gläubiger und Geld">
          <PersonFields value={form.creditor} onChange={(p) => set({ creditor: { ...form.creditor, ...p } })} error={error?.field === 'creditor' ? 'Bitte wählen' : undefined} />
          <Fields>
            {form.creditor.kind === 'company' && <Field label="Vertreten durch"><TextInput value={form.creditor.representative} onChange={(representative) => set({ creditor: { ...form.creditor, representative } })} /></Field>}
            <Field label="Geld geht an" error={error?.field === 'pay' ? error.message : undefined}><Select value={form.pay} onChange={(pay) => set({ pay })} options={{ trust: 'Anderkonto der Kanzlei', client: 'Konto des Mandanten', none: 'keine Angabe' }} /></Field>
          </Fields>
          <Switch checked={form.creditor.noInputTax} onChange={(noInputTax) => set({ creditor: { ...form.creditor, noInputTax } })} label="Mandant zieht keine Vorsteuer" hint="Dann gehört die Umsatzsteuer auf die Anwaltskosten in die Aufstellung" />
          {matter.inputTax === null && matter.inputTaxDoubt && <Callout tone="warn" title="Vorsteuer bitte prüfen">{matter.inputTaxDoubt}</Callout>}
        </Part>
        <Part title="Unterlagen und Versicherungen">
          <Field label="Titel, Klausel und Zustellungsnachweis"><Select value={form.papers ?? ''} onChange={(papers) => set({ papers: papers || null })} options={{ files: 'elektronisch beigefügt', later: 'folgen, sobald das Aktenzeichen da ist', post: 'gehen gleichzeitig per Post', '': 'keine Angabe, Auftrag auf Papier' }} /></Field>
          <Checkbox checked={form.assurePower} onChange={(assurePower) => set({ assurePower })} label={`Die Vollmacht wird versichert (§ 752a${form.kind === 'bailiff' && form.pay === 'trust' ? ', § 753a' : ''} ZPO)`} />
          {form.papers === 'files' && <Checkbox checked={form.assureCopies} onChange={(assureCopies) => set({ assureCopies })} label={`Dateien und Originale stimmen überein, die Forderung besteht noch in dieser Höhe (${form.kind === 'bailiff' ? '§ 754a' : '§ 829a'} Abs. 3 ZPO)`} />}
          <Fields><Field label="Es unterschreibt"><TextInput value={form.signer} onChange={(signer) => set({ signer })} /></Field><Field label={form.kind === 'bailiff' ? 'Hinweis an den Gerichtsvollzieher' : 'Weiterer Antrag'}><TextInput value={form.note} onChange={(note) => set({ note })} /></Field></Fields>
        </Part>
        {costs && <p className="text-muted">Kosten dieses Schritts: {[...costs.lawyer.map((f) => `${f.label} ${formatEuro(f.total)} aus ${formatEuro(f.value)}`), ...(costs.court ? [`Gericht ${formatEuro(costs.court)}`] : [])].join(', ')}. Grundlage: § 25 RVG, Nr. 3309 VV RVG{costs.court ? ', Nr. 2111 KV GKG' : ''}.{costs.later && ` Scheitert die Pfändung, kommen für die Vermögensauskunft ${formatEuro(costs.later.total)} dazu. Sie buchen sie dann in der Liste mit „Pfändung gescheitert“.`}{form.kind === 'bailiff' && (form.askEmployer || form.askBanks || form.askVehicles) && ' Holt der Gerichtsvollzieher Auskünfte ein, ist das eine weitere Gebühr von 0,3 aus höchstens 2.000 €, zu buchen mit „Auskünfte eingeholt“.'}{form.kind === 'bailiff' && ` ${bailiffText(form)}`}</p>}
      </Form>
    </Sheet>
  )
}
/** The bailiff's own costs, with the shortest way. */
function bailiffText(form: Bailiff) {
  const cost = (failed: boolean) => formatEuro(bailiffBill({ items: expectedItems(form, failed), hours: 0, distance: 1, double: false, other: 0 }).total)
  return `Der Gerichtsvollzieher selbst kostet etwa ${form.seizure && form.settlement !== 'only' ? `${cost(false)}, wenn die Pfändung gelingt, und ${cost(true)}, wenn sie scheitert` : cost(false)} (GvKostG, Stand ${formatDate(scheduleSince)}).`
}
const Part = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => (
  <section className="grid gap-3"><h3 className="flex items-center justify-between gap-2 font-semibold">{title}{action}</h3>{children}</section>
)

function PersonFields({ value, onChange, error }: { value: FormPerson; onChange: (change: Partial<FormPerson>) => void; error?: string }) {
  const human = value.kind === 'mr' || value.kind === 'ms'
  return (
    <>
      <div className="grid gap-1"><Segmented<PersonKind | ''> label="Anrede" value={value.kind ?? ''} onChange={(kind) => kind && onChange({ kind })} items={Object.entries(personKinds).map(([k, label]) => ({ value: k as PersonKind, label }))} />{error && <p className="text-sm text-bad">{error}</p>}</div>
      <Fields>
        {human && <Field label="Vorname"><TextInput value={value.firstName} onChange={(firstName) => onChange({ firstName })} /></Field>}
        <Field label={human ? 'Nachname' : 'Name oder Firma'}><TextInput value={value.name} onChange={(name) => onChange({ name })} /></Field>
        <Field label="Straße"><TextInput value={value.street} onChange={(street) => onChange({ street })} /></Field><Field label="Hausnummer"><TextInput value={value.houseNumber} onChange={(houseNumber) => onChange({ houseNumber })} /></Field>
        <Field label="Postleitzahl"><TextInput value={value.zip} onChange={(zip) => onChange({ zip })} /></Field><Field label="Ort"><TextInput value={value.city} onChange={(city) => onChange({ city })} /></Field>
      </Fields>
    </>
  )
}

function Office({ form, set }: { form: Input; set: (change: Partial<Bailiff> | Partial<Attachment>) => void }) {
  const office = form.kind === 'bailiff' ? form.office : form.court
  const put = (change: Partial<typeof office>) => set(form.kind === 'bailiff' ? { office: { ...office, ...change } } : { court: { ...office, ...change } })
  return (
    <Part title={form.kind === 'bailiff' ? 'An den Gerichtsvollzieher' : 'An das Vollstreckungsgericht'}>
      <Fields>
        <Field label="Stelle" hint={form.kind === 'bailiff' ? 'Amtsgericht am Wohnsitz oder Sitz des Schuldners' : 'Amtsgericht am Wohnsitz oder Sitz des Schuldners (§ 828 Abs. 2 ZPO)'}><TextInput value={office.name} onChange={(name) => put({ name })} /></Field>
        <Field label="Straße oder Postfach"><TextInput value={office.street} onChange={(street) => put({ street })} /></Field><Field label="Postleitzahl und Ort"><TextInput value={office.city} onChange={(city) => put({ city })} /></Field>
      </Fields>
      <p className="text-sm text-muted">Welches Gericht zuständig ist, zeigt das <a className="text-accent underline" href="https://www.justizadressen.nrw.de" target="_blank" rel="noreferrer">Orts- und Gerichtsverzeichnis der Justiz</a>.</p>
    </Part>
  )
}

function BailiffPart({ form, set }: { form: Bailiff; set: (change: Partial<Bailiff>) => void }) {
  const force = form.settlement !== 'only'
  return (
    <Part title="Auftrag">
      <div className="grid gap-1.5"><p className="text-muted">Ratenzahlung</p><Segmented label="Ratenzahlung" value={form.settlement} onChange={(settlement) => set({ settlement })} items={Object.entries(settlements).map(([value, label]) => ({ value: value as Bailiff['settlement'], label }))} /></div>
      {form.settlement !== 'none' && <div className="max-w-60"><Field label="Mindestens im Monat"><MoneyInput value={form.minRate} onChange={(minRate) => set({ minRate })} /></Field></div>}
      {force && (
        <>
          <Switch checked={form.seizure} onChange={(seizure) => set({ seizure })} label="Sachen pfänden" hint="Mit Taschenpfändung, bei Unternehmen auch der Kasse (§ 808 ZPO)" />
          <Field label="Vermögensauskunft"><Select value={form.disclosure} onChange={(disclosure) => set({ disclosure })} options={{ none: 'nein', after: 'nach erfolgloser Pfändung (§ 807 ZPO)', direct: 'sofort, ohne Pfändungsversuch (§ 802c ZPO)' }} /></Field>
          {form.disclosure !== 'none' && <Switch checked={form.arrest} onChange={(arrest) => set({ arrest })} label="Haftbefehl, wenn der Schuldner nicht erscheint" hint="§ 802g ZPO; das Gericht erhebt dafür 24 € (Nr. 2114 KV GKG)" />}
          <Switch checked={form.notice} onChange={(notice) => set({ notice })} label="Bekannte Forderungen vorläufig pfänden" hint="Vorpfändung, § 845 ZPO" />
        </>
      )}
      <Switch checked={form.findAddress} onChange={(findAddress) => set({ findAddress })} label="Anschrift ermitteln, wenn sie nicht stimmt" hint="§ 755 ZPO" />
      {force && <div className="grid gap-2"><p className="text-muted">Auskünfte einholen (§ 802l ZPO), wenn die Vermögensauskunft ausbleibt oder nicht genug ergibt</p><Checkbox checked={form.askEmployer} onChange={(askEmployer) => set({ askEmployer })} label="Arbeitgeber, bei der Rentenversicherung" /><Checkbox checked={form.askBanks} onChange={(askBanks) => set({ askBanks })} label="Konten, beim Bundeszentralamt für Steuern" /><Checkbox checked={form.askVehicles} onChange={(askVehicles) => set({ askVehicles })} label="Fahrzeuge, beim Kraftfahrt-Bundesamt" /></div>}
      <Switch checked={form.serve} onChange={(serve) => set({ serve })} label="Titel erst noch zustellen" hint="Sonst liegt der Zustellungsnachweis bei" />
    </Part>
  )
}

function ThirdParties({ form, set }: { form: Attachment; set: (change: Partial<Attachment>) => void }) {
  type Party = Attachment['thirdParties'][number]
  const put = (n: number, change: Partial<Party>) => set({ thirdParties: form.thirdParties.map((t, k) => (k === n ? { ...t, ...change } : t)) })
  const add = (type: Party['type']) => set({ thirdParties: [...form.thirdParties, { type, kind: 'company', name: '', firstName: '', street: '', houseNumber: '', zip: '', city: '', ref: '', claim: '' }] })
  return (
    <Part title="Drittschuldner">
      {form.thirdParties.map((t, n) => (
        <div key={n} className="grid gap-3 rounded-lg border border-line p-3">
          <div className="flex items-end gap-2"><div className="flex-1"><Field label="Art"><Select value={t.type} onChange={(type) => put(n, { type })} options={thirdPartyKinds} /></Field></div><Button look="quiet" icon={X} aria-label="Drittschuldner entfernen" onClick={() => set({ thirdParties: form.thirdParties.filter((_, k) => k !== n) })} /></div>
          <PersonFields value={t} onChange={(change) => put(n, change)} />
          <Field label={{ bank: 'IBAN oder Kontonummer', employer: 'Personalnummer', taxOffice: 'Steuernummer des Schuldners', insurer: 'Vertragsnummer', other: 'Zeichen' }[t.type]}><TextInput value={t.ref} onChange={(ref) => put(n, { ref })} /></Field>
          {t.type === 'other' && <Field label="Welche Forderung"><TextInput value={t.claim} onChange={(claim) => put(n, { claim })} placeholder="z. B. Miete für die Halle, Gewerbepark 3" /></Field>}
        </div>
      ))}
      {form.thirdParties.length < 3 && <div className="flex flex-wrap gap-2">{(['bank', 'employer', 'taxOffice', 'insurer', 'other'] as const).map((type) => <Button key={type} size="sm" icon={Plus} onClick={() => add(type)}>{thirdPartyKinds[type]}</Button>)}</div>}
      <Switch checked={form.serveByCourt} onChange={(serveByCourt) => set({ serveByCourt })} label="Das Gericht vermittelt die Zustellung" />
      {form.serveByCourt && <Switch checked={form.askThirdParty} onChange={(askThirdParty) => set({ askThirdParty })} label="Drittschuldner soll sich erklären" hint="Innerhalb von zwei Wochen, § 840 ZPO" />}
      <Switch checked={form.askPapers} onChange={(askPapers) => set({ askPapers })} label="Lohnabrechnungen und Kontoauszüge herausverlangen" hint="§ 836 Abs. 3 ZPO" />
      <Switch checked={form.noticed} onChange={(noticed) => set({ noticed })} label="Es gibt schon eine Vorpfändung" hint="§ 845 ZPO" />
      <Field label="Nummer der elektronischen Kostenmarke" hint="Gerichtsgebühr 24 €; die Marke gibt es unter justiz.de"><TextInput value={form.stamp} onChange={(stamp) => set({ stamp })} /></Field>
    </Part>
  )
}
