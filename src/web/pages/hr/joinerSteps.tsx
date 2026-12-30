import type { ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { isIban } from '~/core/checks.ts'
import { isSvNumber, isTaxId } from '~/core/hr/numbers.ts'
import { formatEuro } from '~/core/money.ts'
import type { zJoinerForm } from '~/server/modules/hr/joiners.ts'
import type { Out } from '../../api.ts'
import { Button, Callout, Card, Checkbox, Combobox, DateInput, Field, Fields, MoneyInput, NumberInput, Segmented, Select, TextInput } from '../../kit/index.ts'

export type Offer = Out<'hr', 'joinerOpen'>
type Form = (typeof zJoinerForm)['_output']
export type Answers = Omit<Form, 'birthDate' | 'truth' | 'children' | 'taxId' | 'svNumber' | 'insurer'> & { birthDate: string | null; taxId: string; svNumber: string; insurer: string; children: { name: string; birthDate: string | null }[] }

export const emptyAnswers = (offer: Offer): Answers => {
  const [first = '', ...rest] = offer.name.split(' ')
  return {
    firstName: rest.length ? first : '', lastName: rest.join(' ') || first, birthName: null, birthDate: null, birthPlace: null, nationality: '', sex: 'x', street: '', zip: '', city: '', email: offer.email, phone: null, permit: null, permitUntil: null, disability: null,
    school: 'none', training: 'none', status: 'none', taxId: '', mainJob: offer.offer.kind !== 'minijob', svNumber: '', insurer: '', insurance: 'public', children: [], otherJobs: [], pensionOptOut: false, iban: '', accountHolder: null,
  }
}
type Errors = Partial<Record<string, string>>
export interface Step {
  title: string
  /** Fields the server may complain about. */
  fields: string[]
  check: (a: Answers) => Errors
  view: (a: Answers, set: (patch: Partial<Answers>) => void, errors: Errors) => ReactNode
}
const need = (a: Answers, keys: (keyof Answers)[]): Errors => Object.fromEntries(keys.filter((k) => !a[k]).map((k) => [k, 'Bitte ausfüllen']))
/** Former states and unions that the browser still has names for. */
const noCountry = new Set('AC AN BU CP CS CT DD DG DY EA EU EZ FQ FX HV IC JT MI NH NQ NT PC PU PZ QO RH SU TA TP UK UN VD WK XA XB YD YU ZR ZZ'.split(' '))
const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
const names = new Intl.DisplayNames('de', { type: 'region', fallback: 'none' })
const nations = letters.flatMap((x) => letters.map((y) => x + y)).filter((c) => !noCountry.has(c)).flatMap((value) => { const label = names.of(value); return label ? [{ value, label }] : [] }).sort((a, b) => a.label.localeCompare(b.label, 'de'))

const person: Step = {
  title: 'Zur Person', fields: ['firstName', 'lastName', 'birthDate', 'street', 'zip', 'city', 'email', 'phone', 'nationality', 'permit'],
  check: (a) => need(a, ['firstName', 'lastName', 'birthDate', 'street', 'zip', 'city', 'nationality']),
  view: (a, set, errors) => (
    <>
      <Fields>
        <Field label="Vorname" error={errors.firstName}><TextInput autoComplete="given-name" value={a.firstName} onChange={(firstName) => set({ firstName })} /></Field><Field label="Nachname" error={errors.lastName}><TextInput autoComplete="family-name" value={a.lastName} onChange={(lastName) => set({ lastName })} /></Field>
        <Field label="Geburtsname, wenn anders"><TextInput value={a.birthName} onChange={(birthName) => set({ birthName })} /></Field><Field label="Geschlecht"><Select value={a.sex} onChange={(sex) => set({ sex })} options={{ w: 'weiblich', m: 'männlich', d: 'divers', x: 'ohne Angabe' }} /></Field>
        <Field label="Geburtsdatum" error={errors.birthDate}><DateInput value={a.birthDate} onChange={(birthDate) => set({ birthDate })} /></Field><Field label="Geburtsort"><TextInput value={a.birthPlace} onChange={(birthPlace) => set({ birthPlace })} /></Field>
      </Fields>
      <Field label="Straße und Hausnummer" error={errors.street}><TextInput autoComplete="street-address" value={a.street} onChange={(street) => set({ street })} /></Field>
      <div className="grid grid-cols-[100px_1fr] gap-3"><Field label="PLZ" error={errors.zip}><TextInput inputMode="numeric" autoComplete="postal-code" value={a.zip} onChange={(zip) => set({ zip })} /></Field><Field label="Ort" error={errors.city}><TextInput autoComplete="address-level2" value={a.city} onChange={(city) => set({ city })} /></Field></div>
      <Fields><Field label="Telefon"><TextInput type="tel" autoComplete="tel" value={a.phone} onChange={(phone) => set({ phone })} /></Field><Field label="E-Mail" error={errors.email}><TextInput type="email" autoComplete="email" value={a.email} onChange={(email) => set({ email })} /></Field></Fields>
      <Field label="Staatsangehörigkeit" error={errors.nationality}><Select value={a.nationality} onChange={(nationality) => set({ nationality })} options={nations} /></Field>
      {a.nationality && a.nationality !== 'DE' && <Fields><Field label="Aufenthaltstitel, wenn Sie einen brauchen" hint="Bürger der EU, aus Island, Liechtenstein, Norwegen und der Schweiz brauchen keinen."><TextInput value={a.permit} onChange={(permit) => set({ permit })} placeholder="Aufenthaltserlaubnis" /></Field><Field label="Gültig bis"><DateInput value={a.permitUntil} onChange={(permitUntil) => set({ permitUntil })} /></Field></Fields>}
    </>
  ),
}
const work: Step = {
  title: 'Ausbildung und Beruf', fields: ['school', 'training', 'status', 'disability', 'otherJobs'],
  check: (a) => (a.otherJobs.some((j) => !j.employer.trim()) ? { otherJobs: 'Bitte den Arbeitgeber nennen oder die Zeile löschen.' } : {}),
  view: (a, set, errors) => (
    <>
      <Fields>
        <Field label="Höchster Schulabschluss"><Select value={a.school} onChange={(school) => set({ school })} options={{ none: 'Ohne Abschluss', haupt: 'Haupt- oder Volksschule', middle: 'Mittlere Reife', abitur: 'Abitur, Fachabitur' }} /></Field>
        <Field label="Höchste Berufsausbildung"><Select value={a.training} onChange={(training) => set({ training })} options={{ none: 'Ohne Berufsausbildung', job: 'Anerkannte Berufsausbildung', master: 'Meister, Techniker', bachelor: 'Bachelor', diploma: 'Diplom, Magister, Master, Staatsexamen', doctor: 'Promotion' }} /></Field>
        <Field label="Sind Sie zurzeit auch …?"><Select value={a.status} onChange={(status) => set({ status })} options={{ none: 'nichts davon', student: 'im Studium', pupil: 'in der Schule', unemployed: 'arbeitslos gemeldet', pension: 'in Altersrente', reducedPension: 'in Erwerbsminderungsrente', selfEmployed: 'selbstständig', housewife: 'Hausfrau oder Hausmann', parental: 'in Elternzeit', official: 'verbeamtet' }} /></Field>
        <Field label="Grad der Behinderung (freiwillig)" hint="Ab 50 haben Sie Anspruch auf mehr Urlaub."><NumberInput digits={0} value={a.disability} onChange={(disability) => set({ disability })} /></Field>
      </Fields>
      <Card title="Weitere Beschäftigungen">
        <p className="text-muted mb-3">Bitte alle nennen, auch Minijobs. Davon hängt ab, wie der Lohn versteuert und versichert wird.</p>
        <div className="grid grid-cols-1 gap-4">
          {a.otherJobs.map((j, i) => {
            const change = (patch: Partial<typeof j>) => set({ otherJobs: a.otherJobs.map((x, k) => (k === i ? { ...x, ...patch } : x)) })
            return (
              <div key={i} className="grid grid-cols-1 gap-3 border-t border-line pt-3">
                <Field label="Arbeitgeber"><TextInput value={j.employer} onChange={(employer) => change({ employer })} /></Field>
                <Field label="Art"><Select value={j.kind} onChange={(kind) => change({ kind })} options={{ main: 'Hauptbeschäftigung', minijob: 'Minijob', shortterm: 'Kurzfristig' }} /></Field>
                <div className="grid grid-cols-2 gap-3"><Field label="Seit"><DateInput value={j.since} onChange={(since) => change({ since })} /></Field><Field label="Brutto im Monat"><MoneyInput value={j.pay || null} onChange={(pay) => change({ pay: pay ?? 0 })} /></Field></div>
                <div><Button size="sm" look="quiet" icon={Trash2} onClick={() => set({ otherJobs: a.otherJobs.filter((_, k) => k !== i) })}>Entfernen</Button></div>
              </div>
            )
          })}
        </div>
        {errors.otherJobs && <p className="text-sm text-bad">{errors.otherJobs}</p>}
        <Button size="sm" icon={Plus} onClick={() => set({ otherJobs: [...a.otherJobs, { employer: '', kind: 'main', since: null, until: null, pay: 0 }] })}>Beschäftigung</Button>
      </Card>
    </>
  ),
}
const insurance = (offer: Offer): Step => ({
  title: 'Steuer und Versicherung', fields: ['taxId', 'mainJob', 'svNumber', 'insurer', 'insurance', 'children'],
  check: (a) => ({
    ...(a.taxId && !isTaxId(a.taxId) ? { taxId: 'Die Nummer hat elf Ziffern. Bitte vergleichen.' } : {}), ...(a.svNumber && !isSvNumber(a.svNumber) ? { svNumber: 'Bitte vergleichen, zum Beispiel 15 070649 C 103.' } : {}), ...(a.insurance !== 'private' && !a.insurer ? { insurer: 'Bitte wählen' } : {}),
    ...(a.children.some((c) => !c.birthDate) ? { children: 'Bitte bei jedem Kind den Geburtstag angeben.' } : {}),
  }),
  view: (a, set, errors) => (
    <>
      <Field label="Steuer-ID" error={errors.taxId} hint="Elf Ziffern, auf dem Steuerbescheid oder einer alten Lohnabrechnung. Kann nachgereicht werden."><TextInput inputMode="numeric" value={a.taxId} onChange={(taxId) => set({ taxId })} /></Field>
      {offer.offer.kind !== 'minijob' && <Checkbox checked={a.mainJob} onChange={(mainJob) => set({ mainJob })} label="Das ist meine Hauptbeschäftigung (sonst gilt Steuerklasse 6)" />}
      <Field label="Rentenversicherungsnummer" error={errors.svNumber} hint="Auf dem Versicherungsnummernachweis oder dem Sozialversicherungsausweis. Kann nachgereicht werden."><TextInput value={a.svNumber} onChange={(svNumber) => set({ svNumber: svNumber.toUpperCase() })} placeholder="15 070649 C 103" /></Field>
      <Field label="Krankenversicherung"><Segmented value={a.insurance} onChange={(kind) => set({ insurance: kind })} items={[{ value: 'public', label: 'Gesetzlich' }, { value: 'family', label: 'Familienversichert' }, { value: 'private', label: 'Privat' }]} /></Field>
      {a.insurance !== 'private' && <Field label="Name der Krankenkasse" error={errors.insurer}><Combobox value={a.insurer} onChange={(insurer) => set({ insurer })} options={offer.insurers.map((i) => ({ value: i.id, label: i.name }))} placeholder="Tippen zum Suchen" /></Field>}
      <Card title="Kinder">
        <p className="text-muted mb-3">Mit Kindern zahlen Sie weniger für die Pflegeversicherung.</p>
        <div className="grid grid-cols-1 gap-3">
          {a.children.map((c, i) => (
            <div key={i} className="flex items-end gap-2">
              <Field label="Vorname" className="flex-1"><TextInput value={c.name} onChange={(name) => set({ children: a.children.map((x, k) => (k === i ? { ...x, name } : x)) })} /></Field><Field label="Geboren am" className="w-32"><DateInput value={c.birthDate} onChange={(birthDate) => set({ children: a.children.map((x, k) => (k === i ? { ...x, birthDate } : x)) })} /></Field>
              <Button look="quiet" icon={Trash2} aria-label="Entfernen" onClick={() => set({ children: a.children.filter((_, k) => k !== i) })} />
            </div>
          ))}
          {errors.children && <p className="text-sm text-bad">{errors.children}</p>}
          <div><Button size="sm" icon={Plus} onClick={() => set({ children: [...a.children, { name: '', birthDate: null }] })}>Kind</Button></div>
        </div>
      </Card>
    </>
  ),
})
const pension = (offer: Offer): Step => {
  const pay = offer.offer.payKind === 'salary' ? offer.offer.salary : 0
  return {
    title: 'Rente im Minijob', fields: ['pensionOptOut'], check: () => ({}),
    view: (a, set) => (
      <>
        <p>Im Minijob sind Sie rentenversichert. Ihr Arbeitgeber zahlt 15 %, Sie legen 3,6 % drauf{pay > 17_500 && `, bei ${formatEuro(pay)} sind das ${formatEuro(Math.round(pay * 0.036))} im Monat`}. Sie können sich davon befreien lassen.</p>
        <Segmented value={a.pensionOptOut ? 'out' : 'in'} onChange={(v) => set({ pensionOptOut: v === 'out' })} items={[{ value: 'in', label: 'Versichert bleiben' }, { value: 'out', label: 'Befreiung beantragen' }]} />
        <Callout tone="plain" title={a.pensionOptOut ? 'Was Ihnen mit der Befreiung fehlt' : 'Was Sie davon haben'}>
          Volle Beitragsmonate zählen für die Wartezeiten der Rente, für Reha, für die Rente bei Erwerbsminderung und für die Riester-Förderung. {a.pensionOptOut ? 'Mit der Befreiung verzichten Sie darauf. Sie gilt für alle Ihre Minijobs gleichzeitig und solange dieser Minijob dauert; Ihre anderen Arbeitgeber müssen Sie informieren. Aufheben lässt sie sich nur einmal und nur für die Zukunft.' : 'Bei Verdiensten unter 175 Euro im Monat gilt ein Mindestbeitrag.'}
        </Callout>
        <p className="text-sm text-muted">Beratung kostenlos bei der Deutschen Rentenversicherung, Telefon 0800 1000 4800.</p>
      </>
    ),
  }
}
const bank: Step = {
  title: 'Bankverbindung', fields: ['iban', 'accountHolder'], check: (a) => (a.iban && !isIban(a.iban) ? { iban: 'Die IBAN stimmt nicht. Bitte vergleichen Sie die Ziffern.' } : {}),
  view: (a, set, errors) => (
    <>
      <Field label="IBAN" error={errors.iban} hint="Dahin geht Ihr Lohn. Kann nachgereicht werden."><TextInput value={a.iban} onChange={(iban) => set({ iban })} placeholder="DE00 0000 0000 0000 0000 00" /></Field>
      <Field label="Kontoinhaber, wenn nicht Sie selbst"><TextInput value={a.accountHolder} onChange={(accountHolder) => set({ accountHolder })} /></Field>
    </>
  ),
}
export const steps = (offer: Offer): Step[] => [person, work, insurance(offer), ...(offer.offer.kind === 'minijob' ? [pension(offer)] : []), bank]
