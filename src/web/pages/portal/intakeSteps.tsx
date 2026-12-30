import type { ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { isIban } from '~/core/checks.ts'
import type { IntakeInput } from '~/server/modules/clients/intakeForm.ts'
import type { Out } from '../../api.ts'
import { Button, Card, Checkbox, DateInput, Field, Fields, MoneyInput, NumberInput, Select, TextArea, TextInput } from '../../kit/index.ts'
import { legalForms } from '../admin/legal.ts'

export type Offer = Out<'clients', 'intakeOpen'>
type Person = NonNullable<IntakeInput['people']>[number]
export type Answers = Omit<IntakeInput, 'truth'> & { people: Person[] }
export type Errors = Partial<Record<string, string>>

const emptyPerson = (role: Person['role'], name = ''): Person => ({ name, role, nationality: 'DE' })
export const emptyAnswers = (offer: Offer): Answers => {
  const k = offer.known
  return {
    ...k, name: k?.name ?? '', legalForm: (k?.legalForm as Answers['legalForm']) ?? 'einzelunternehmen', street: k?.street ?? '', zip: k?.zip ?? '', city: k?.city ?? '', email: k?.email ?? offer.email, contact: k?.contact ?? offer.name,
    founding: k ? 'running' : 'new', smallBusiness: 'unsure', people: [emptyPerson('owner', offer.name)],
  }
}
/** One person runs it, so the questions are about them and not about shareholders. */
export const single = (a: Answers) => ['einzelunternehmen', 'freiberufler', 'privat'].includes(a.legalForm)

type Set = (patch: Partial<Answers>) => void
export interface Step {
  title: string
  /** Fields the server may complain about. */
  fields: string[]
  check: (a: Answers) => Errors
  view: (a: Answers, set: Set, errors: Errors) => ReactNode
}
const need = (a: Answers, keys: (keyof Answers)[]): Errors => Object.fromEntries(keys.filter((k) => !a[k]).map((k) => [k, 'Bitte ausfüllen']))

const company: Step = {
  title: 'Unternehmen', fields: ['name', 'legalForm', 'street', 'zip', 'city', 'email', 'phone', 'industry', 'registerCourt', 'registerNumber'],
  check: (a) => need(a, ['name', 'street', 'zip', 'city']),
  view: (a, set, errors) => (
    <>
      <Field label="Rechtsform"><Select value={a.legalForm} onChange={(legalForm: Answers['legalForm']) => set({ legalForm })} options={legalForms} /></Field>
      <Field label={a.legalForm === 'privat' ? 'Vor- und Nachname' : 'Name des Unternehmens'} error={errors.name}><TextInput autoComplete="organization" value={a.name} onChange={(name) => set({ name })} /></Field>
      <Field label="Straße und Hausnummer" error={errors.street}><TextInput autoComplete="street-address" value={a.street} onChange={(street) => set({ street })} /></Field>
      <div className="grid grid-cols-[100px_1fr] gap-3"><Field label="PLZ" error={errors.zip}><TextInput inputMode="numeric" autoComplete="postal-code" value={a.zip} onChange={(zip) => set({ zip })} /></Field><Field label="Ort" error={errors.city}><TextInput autoComplete="address-level2" value={a.city} onChange={(city) => set({ city })} /></Field></div>
      <Fields>
        <Field label="E-Mail" error={errors.email}><TextInput type="email" autoComplete="email" value={a.email} onChange={(email) => set({ email })} /></Field>
        <Field label="Telefon"><TextInput type="tel" autoComplete="tel" value={a.phone} onChange={(phone) => set({ phone })} /></Field>
        {!single(a) && <Field label="Registergericht"><TextInput value={a.registerCourt} onChange={(registerCourt) => set({ registerCourt })} /></Field>}
        {!single(a) && <Field label="Registernummer"><TextInput value={a.registerNumber} onChange={(registerNumber) => set({ registerNumber })} placeholder="HRB 12345" /></Field>}
      </Fields>
    </>
  ),
}

const people: Step = {
  title: 'Personen', fields: ['people'],
  check: (a) => (a.people.some((p) => p.name.trim().length < 3) ? { people: 'Bitte jeden Namen eintragen oder die Person entfernen.' } : {}),
  view: (a, set, errors) => {
    const change = (n: number, patch: Partial<Person>) => set({ people: a.people.map((p, k) => (k === n ? { ...p, ...patch } : p)) })
    return (
      <>
        <p className="text-muted">{single(a) ? 'Angaben zu Ihnen.' : 'Bitte alle Geschäftsführer und Gesellschafter.'} Die Kanzlei muss nach dem Geldwäschegesetz wissen, mit wem sie arbeitet.</p>
        {a.people.map((p, n) => (
          <Card key={n} title={p.name || `Person ${n + 1}`} actions={a.people.length > 1 && <Button size="sm" look="quiet" icon={Trash2} onClick={() => set({ people: a.people.filter((_, k) => k !== n) })}>Entfernen</Button>}>
            <div className="grid gap-3.5">
              <Field label="Vor- und Nachname"><TextInput autoComplete="name" value={p.name} onChange={(name) => change(n, { name })} /></Field>
              {!single(a) && <Fields>
                <Field label="Rolle"><Select value={p.role === 'owner' ? 'managing' : p.role} onChange={(role: Person['role']) => change(n, { role })} options={{ managing: 'Geschäftsführung', shareholder: 'Gesellschafter', other: 'Andere Person' }} /></Field>
                <Field label="Anteil in %"><NumberInput value={p.share ?? null} onChange={(share) => change(n, { share })} /></Field>
              </Fields>}
              <Fields>
                <Field label="Geburtsdatum"><DateInput value={p.birthDate ?? null} onChange={(birthDate) => change(n, { birthDate })} /></Field><Field label="Geburtsort"><TextInput value={p.birthPlace} onChange={(birthPlace) => change(n, { birthPlace })} /></Field>
                <Field label="Staatsangehörigkeit" hint="Zwei Buchstaben, zum Beispiel DE oder AT."><TextInput value={p.nationality} maxLength={2} onChange={(v) => change(n, { nationality: v.toUpperCase() })} /></Field><Field label="Steuer-ID"><TextInput inputMode="numeric" value={p.taxId} onChange={(taxId) => change(n, { taxId })} /></Field>
              </Fields>
              <Field label="Privatanschrift"><TextInput value={p.street} onChange={(street) => change(n, { street })} placeholder="Straße und Hausnummer" /></Field>
              <div className="grid grid-cols-[100px_1fr] gap-3"><Field label="PLZ"><TextInput inputMode="numeric" value={p.zip} onChange={(zip) => change(n, { zip })} /></Field><Field label="Ort"><TextInput value={p.city} onChange={(city) => change(n, { city })} /></Field></div>
              <Fields>
                <Field label="Ausweis"><Select value={p.idKind ?? ''} onChange={(v: string) => change(n, { idKind: (v || null) as Person['idKind'] })} options={{ '': 'Bitte wählen', idcard: 'Personalausweis', passport: 'Reisepass', permit: 'Aufenthaltstitel' }} /></Field><Field label="Ausweisnummer"><TextInput value={p.idNumber} onChange={(idNumber) => change(n, { idNumber })} /></Field>
                <Field label="Ausgestellt von"><TextInput value={p.idAuthority} onChange={(idAuthority) => change(n, { idAuthority })} /></Field><Field label="Gültig bis"><DateInput value={p.idExpires ?? null} onChange={(idExpires) => change(n, { idExpires })} /></Field>
              </Fields>
              <Checkbox checked={p.pep ?? false} onChange={(pep) => change(n, { pep })} label="Hat oder hatte ein hohes politisches Amt, oder ein enger Angehöriger hat es" />
            </div>
          </Card>
        ))}
        {errors.people && <p className="text-sm text-bad">{errors.people}</p>}
        <div><Button icon={Plus} onClick={() => set({ people: [...a.people, emptyPerson(single(a) ? 'other' : 'shareholder')] })}>Weitere Person</Button></div>
      </>
    )
  },
}

const activity: Step = {
  title: 'Tätigkeit', fields: ['start', 'activity', 'founding'],
  check: () => ({}),
  view: (a, set, errors) => (
    <>
      <Field label="Was machen Sie genau?" hint="Ein bis zwei Sätze. Das Finanzamt fragt danach."><TextArea rows={3} value={a.activity} onChange={(text) => set({ activity: text })} /></Field>
      <Fields>
        <Field label="Branche"><TextInput value={a.industry} onChange={(industry) => set({ industry })} /></Field>
        <Field label="Beginn der Tätigkeit" error={errors.start}><DateInput value={a.start ?? null} onChange={(start) => set({ start })} /></Field>
        <Field label="Es ist"><Select value={a.founding ?? 'new'} onChange={(founding: Answers['founding']) => set({ founding })} options={{ new: 'eine Neugründung', takeover: 'eine Übernahme', running: 'ein laufender Betrieb' }} /></Field>
        <Field label="Mitarbeiter"><NumberInput digits={0} value={a.employees ?? null} onChange={(employees) => set({ employees })} /></Field>
      </Fields>
      {a.founding !== 'running' && (
        <Card title="Ihre Schätzung">
          <p className="mb-3 text-muted">Eine grobe Zahl reicht. Danach richten sich die Vorauszahlungen.</p>
          <Fields>
            <Field label="Umsatz im ersten Jahr"><MoneyInput value={a.revenueFirst ?? null} onChange={(revenueFirst) => set({ revenueFirst })} /></Field><Field label="Umsatz im zweiten Jahr"><MoneyInput value={a.revenueNext ?? null} onChange={(revenueNext) => set({ revenueNext })} /></Field>
            <Field label="Gewinn im ersten Jahr"><MoneyInput value={a.profitFirst ?? null} onChange={(profitFirst) => set({ profitFirst })} /></Field><Field label="Gewinn im zweiten Jahr"><MoneyInput value={a.profitNext ?? null} onChange={(profitNext) => set({ profitNext })} /></Field>
            <Field label="Rechnungen ohne Umsatzsteuer (Kleinunternehmer)"><Select value={a.smallBusiness ?? 'unsure'} onChange={(smallBusiness: Answers['smallBusiness']) => set({ smallBusiness })} options={{ unsure: 'Bitte beraten Sie mich', yes: 'Ja', no: 'Nein' }} /></Field>
            {(a.employees ?? 0) > 0 && <Field label="Erste Lohnzahlung ab"><DateInput value={a.wagesFrom ?? null} onChange={(wagesFrom) => set({ wagesFrom })} /></Field>}
          </Fields>
          <div className="mt-3 grid gap-1">
            <Checkbox checked={a.euTrade ?? false} onChange={(euTrade) => set({ euTrade })} label="Wir kaufen oder verkaufen in anderen EU-Staaten" />
            <Checkbox checked={a.wantsVatId ?? false} onChange={(wantsVatId) => set({ wantsVatId })} label="Bitte eine USt-IdNr. beantragen" />
            {single(a) && <Checkbox checked={a.married ?? false} onChange={(married) => set({ married })} label="Verheiratet oder in eingetragener Partnerschaft" />}
          </div>
          {single(a) && <Field label="Religion" hint="Nur für die Kirchensteuer."><TextInput value={a.church} onChange={(church) => set({ church })} placeholder="keine" /></Field>}
        </Card>
      )}
    </>
  ),
}

const money: Step = {
  title: 'Steuern und Bank', fields: ['taxNumber', 'taxId', 'vatId', 'iban', 'bic', 'bankName'],
  check: (a) => (a.iban && !isIban(a.iban) ? { iban: 'Diese IBAN stimmt nicht.' } : {}),
  view: (a, set, errors) => (
    <>
      <Fields>
        <Field label="Steuernummer" hint="Steht auf dem letzten Bescheid."><TextInput value={a.taxNumber} onChange={(taxNumber) => set({ taxNumber })} /></Field>
        <Field label="USt-IdNr." error={errors.vatId}><TextInput value={a.vatId} onChange={(vatId) => set({ vatId })} placeholder="DE" /></Field>
        <Field label="IBAN" error={errors.iban}><TextInput value={a.iban} onChange={(iban) => set({ iban })} /></Field>
        <Field label="Bank"><TextInput value={a.bankName} onChange={(bankName) => set({ bankName })} /></Field>
      </Fields>
      <Field label="Wer hat Sie bisher steuerlich beraten?"><TextInput value={a.previousAdviser} onChange={(previousAdviser) => set({ previousAdviser })} /></Field>
      <Field label="Was sollen wir noch wissen?"><TextArea rows={3} value={a.remarks} onChange={(remarks) => set({ remarks })} /></Field>
    </>
  ),
}

export const steps = (a: Answers): Step[] => (a.legalForm === 'privat' ? [company, people, money] : [company, people, activity, money])
