import { Plus, Trash2 } from 'lucide-react'
import { addMonths, formatDate } from '~/core/dates.ts'
import { churches, employmentKinds, endReasons, kindKeys, netPays, sexes, taxModes, weekHours, newCar, newBike } from '~/core/payroll/kinds.ts'
import { newPension } from '~/core/payroll/pensionKinds.ts'
import { newOfficial } from '~/core/payroll/official.ts'
import type { EmployeeRecord } from '~/core/payroll/record.ts'
import { Button, Callout, Card, Checkbox, CostInput, DateInput, Field, Fields, MoneyInput, NumberInput, Select, Switch, TextArea, TextInput } from '../../kit/index.ts'
import { AbroadFields } from './AbroadFields.tsx'
import { ConstructionFields } from './ConstructionSettings.tsx'
import { PartialRetirementFields } from './PartialRetirementFields.tsx'
import { JobFields } from './JobFields.tsx'
import { InsurerInput } from './parts.tsx'
import { OfficialFields, OfficialPay, OfficialSocial } from './OfficialFields.tsx'
import { PensionFields } from './PensionFields.tsx'
import { SeaFields } from './SeaFields.tsx'
import { TimeCreditFields } from './TimeCredit.tsx'
import { PayFields, TariffFields } from './TariffFields.tsx'

export interface FormProps {
  r: EmployeeRecord
  set: (patch: Partial<EmployeeRecord>) => void
  disabled: boolean
  /** Day the changes apply from. */
  from?: string | null
  /** Absences, for the time until the next step. */
  away?: { kind: string; start: string; end: string }[]
}
type Key<T> = { [K in keyof EmployeeRecord]-?: EmployeeRecord[K] extends T ? K : never }[keyof EmployeeRecord]

const Text = ({ r, set, name, label, hint, ...rest }: FormProps & { name: Key<string | null>; label: string; hint?: string; placeholder?: string }) => (
  <Field label={label} hint={hint}><TextInput value={r[name]} onChange={(v) => set({ [name]: v || null })} {...rest} /></Field>
)
const Day = ({ r, set, name, label, hint, disabled }: FormProps & { name: Key<string | null>; label: string; hint?: string }) => (
  <Field label={label} hint={hint}><DateInput value={r[name]} onChange={(v) => set({ [name]: v })} disabled={disabled} /></Field>
)
const Cents = ({ r, set, name, label, hint, disabled }: FormProps & { name: Key<number>; label: string; hint?: string }) => (
  <Field label={label} hint={hint}><MoneyInput value={r[name]} onChange={(v) => set({ [name]: v ?? 0 })} disabled={disabled} /></Field>
)
const countries = { DE: 'Deutschland', AT: 'Österreich', CH: 'Schweiz', FR: 'Frankreich', IT: 'Italien', PL: 'Polen', RO: 'Rumänien', BG: 'Bulgarien', HR: 'Kroatien', GR: 'Griechenland', HU: 'Ungarn', ES: 'Spanien', PT: 'Portugal', NL: 'Niederlande', TR: 'Türkei', UA: 'Ukraine', SY: 'Syrien', AF: 'Afghanistan', IN: 'Indien', GB: 'Großbritannien', US: 'USA' } as const
const countryOptions = (value: string) => ({ ...countries, ...(value in countries ? {} : { [value]: value }) }) as Record<string, string>

export function PersonFields(p: FormProps) {
  const { r, set, disabled } = p
  return (
    <div className="flex flex-col gap-5">
      <Fields columns={3}>
        <Field label="Vorname"><TextInput value={r.firstName} onChange={(firstName) => set({ firstName })} disabled={disabled} /></Field>
        <Field label="Nachname"><TextInput value={r.lastName} onChange={(lastName) => set({ lastName })} disabled={disabled} /></Field>
        <Text {...p} name="title" label="Titel" />
        <Day {...p} name="birthDate" label="Geburtsdatum" />
        <Text {...p} name="birthName" label="Geburtsname" />
        <Text {...p} name="birthPlace" label="Geburtsort" />
        <Field label="Geburtsland" hint="Für die Versicherungsnummer und A1-Anträge"><Select value={r.birthCountry} onChange={(birthCountry) => set({ birthCountry: birthCountry || null })} options={countryOptions(r.birthCountry ?? 'DE')} disabled={disabled} /></Field>
        <Field label="Geschlecht"><Select value={r.sex} onChange={(sex) => set({ sex })} options={sexes} disabled={disabled} /></Field>
        <Field label="Staatsangehörigkeit"><Select value={r.nationality} onChange={(nationality) => set({ nationality })} options={countryOptions(r.nationality)} disabled={disabled} /></Field>
      </Fields>
      <Fields columns={3}>
        <Text {...p} name="street" label="Straße und Hausnummer" /><Text {...p} name="zip" label="Postleitzahl" /><Text {...p} name="city" label="Ort" />
        <Field label="Land"><Select value={r.country} onChange={(country) => set({ country })} options={countryOptions(r.country)} disabled={disabled} /></Field>
        <Text {...p} name="email" label="E-Mail" /><Text {...p} name="phone" label="Telefon" />
      </Fields>
      <Fields columns={3}>
        <Field label="Auszahlung"><Select value={r.payBy} onChange={(payBy) => set({ payBy })} options={{ transfer: 'Überweisung', cash: 'Bar' }} disabled={disabled} /></Field>
        {r.payBy === 'transfer' && <><Text {...p} name="iban" label="IBAN" /><Text {...p} name="accountHolder" label="Kontoinhaber, wenn abweichend" /></>}
      </Fields>
      <Field label="Notizen"><TextArea value={r.notes} onChange={(notes) => set({ notes: notes || null })} disabled={disabled} rows={3} /></Field>
    </div>
  )
}

const givenLabels: Partial<Record<string, string>> = { employer: 'Gekündigt am', employee: 'Gekündigt am', agreement: 'Vertrag geschlossen am', retirement: 'Rente beantragt am' }
const days = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
export function ContractFields(p: FormProps) {
  const { r, set, disabled, from } = p
  const retired = r.kind === 'companyPension'
  const official = r.kind === 'official'
  const costs = r.costs.length ? r.costs : [{ nr: '', percent: 100 }]
  const setCosts = (list: EmployeeRecord['costs']) => set({ costs: list.filter((c) => c.nr || list.length > 1) })
  return (
    <div className="flex flex-col gap-5">
      <Fields columns={3}>
        <Field label="Art der Beschäftigung" hint="Setzt die üblichen Schlüssel für Steuer und Sozialversicherung"><Select value={r.kind} disabled={disabled} options={employmentKinds} onChange={(kind) => set({ kind, ...kindKeys[kind], ...(kind === 'official' ? { official: r.official ?? newOfficial(), tariff: null, payKind: 'salary' as const, netPay: null } : r.kind === 'official' ? { official: null, tariff: null } : {}), taxMode: kind === 'minijob' ? 'flat2' : kind === 'shortterm' ? 'flat25' : 'elstam', ...(kind === 'companyPension' ? { week: [0, 0, 0, 0, 0, 0, 0], salary: 0, tariff: null, pension: r.pension ?? newPension(from ?? r.start) } : {}) })} /></Field>
        {!retired && <><Text {...p} name="jobTitle" label="Tätigkeit" /><Text {...p} name="department" label="Abteilung" /></>}
        <Field label={retired ? 'Erste Zahlung' : 'Eintritt'}><DateInput value={r.start} onChange={(start) => start && set({ start })} disabled={disabled} /></Field>
        <Day {...p} name="end" label={retired ? 'Letzte Zahlung' : 'Austritt'} hint={retired ? 'Zum Beispiel der Todestag' : 'Letzter Tag der Beschäftigung'} />
        {r.kind === 'trainee' && <Day {...p} name="trainingFrom" label="Ausbildung begonnen am" hint="Leer: mit dem Eintritt. Danach richtet sich die Mindestvergütung" />}
        {r.end && !retired && <Field label="Grund des Austritts"><Select value={r.endReason} onChange={(endReason) => set({ endReason })} options={endReasons} disabled={disabled} /></Field>}
        {r.end && !retired && givenLabels[r.endReason ?? ''] && <Day {...p} name="endGiven" label={givenLabels[r.endReason ?? '']!} hint="Für Bescheinigungen und den Antrag auf Kurzarbeitergeld" />}
        {!retired && <><Day {...p} name="limitedUntil" label="Befristet bis" /><Day {...p} name="probationUntil" label="Probezeit bis" /><Text {...p} name="notice" label="Kündigungsfrist" placeholder="4 Wochen zum Monatsende" /></>}
      </Fields>
      {retired ? <PensionFields {...p} /> : <><Fields columns={3}>
        {official ? <OfficialPay {...p} /> : <PayFields {...p} />}
        {!official && <Field label="Abzüge" hint={r.netPay ? 'Das Entgelt oben ist netto vereinbart. Die Abrechnung rechnet es hoch (Lohnart 1096)' : undefined}><Select value={r.netPay ?? 'own'} onChange={(v) => set({ netPay: v === 'own' ? null : v })} options={{ own: 'Trägt der Mitarbeiter', all: `Nettolohn: ${netPays.all} trägt der Arbeitgeber`, tax: `Arbeitgeber trägt nur die Steuern`, social: 'Arbeitgeber trägt nur die Sozialversicherung' }} disabled={disabled} /></Field>}
        <Field label="Urlaubstage im Jahr"><NumberInput value={r.vacationDays} onChange={(v) => set({ vacationDays: v ?? 0 })} disabled={disabled} /></Field>
      </Fields>
      {official ? <OfficialFields {...p} /> : <><TariffFields {...p} />
      <div className="flex flex-wrap gap-2 [&>section]:w-full"><PartialRetirementFields {...p} /><TimeCreditFields {...p} /><SeaFields {...p} /></div>
      <ConstructionFields {...p} /></>}
      <Field label="Stunden an den Wochentagen" hint={`${weekHours(r).toLocaleString('de-DE')} Stunden in der Woche`}>
        <div className="grid grid-cols-7 gap-1.5 max-w-[560px]">
          {days.map((d, i) => <label key={d} className="text-sm text-muted text-center">{d}<NumberInput aria-label={`Stunden ${d}`} value={r.week[i] || null} disabled={disabled} onChange={(v) => set({ week: r.week.map((h, n) => (n === i ? (v ?? 0) : h)) })} /></label>)}
        </div>
      </Field></>}
      <Field label="Kostenstellen" hint={costs.length > 1 ? `Zusammen ${costs.reduce((n, c) => n + c.percent, 0).toLocaleString('de-DE')} %` : undefined}>
        <div className="flex flex-col gap-1.5 max-w-[560px]">
          {costs.map((c, i) => (
            <div key={i} className="flex items-center gap-2">
              <div className="flex-1"><CostInput dimension={1} value={c.nr} onChange={(nr) => setCosts(costs.map((x, n) => (n === i ? { ...x, nr } : x)))} disabled={disabled} /></div>
              <div className="w-24"><NumberInput aria-label="Anteil in Prozent" value={c.percent} disabled={disabled} onChange={(v) => setCosts(costs.map((x, n) => (n === i ? { ...x, percent: v ?? 0 } : x)))} /></div>%
              {!disabled && costs.length > 1 && <Button look="quiet" size="sm" icon={Trash2} aria-label="Kostenstelle entfernen" onClick={() => setCosts(costs.filter((_, n) => n !== i))} />}
            </div>
          ))}
          {!disabled && r.costs.length > 0 && <div><Button look="quiet" size="sm" icon={Plus} onClick={() => set({ costs: [...costs, { nr: '', percent: Math.max(0, 100 - costs.reduce((n, c) => n + c.percent, 0)) }] })}>Aufteilen</Button></div>}
        </div>
      </Field>
    </div>
  )
}

export function TaxFields(p: FormProps) {
  const { r, set, disabled } = p
  const flat = r.taxMode !== 'elstam'
  return (
    <div className="flex flex-col gap-5">
      <Callout tone="plain">Die Merkmale kommen von der Finanzverwaltung (ELStAM). Dieses Programm ruft sie noch nicht selbst ab: Bitte aus der Liste in Mein ELSTER übernehmen und unter „Meldungen“ jeden Monat vergleichen.{r.elstamDate && ` Zuletzt verglichen am ${formatDate(r.elstamDate)}.`}</Callout>
      <Fields columns={3}>
        <Field label="Besteuerung"><Select value={r.taxMode} onChange={(taxMode) => set({ taxMode })} options={taxModes} disabled={disabled} /></Field>
        <Text {...p} name="taxIdNumber" label="Steuer-Identifikationsnummer" />
        {!flat && <Field label="Steuerklasse"><Select value={r.taxClass} onChange={(taxClass) => set({ taxClass })} options={[1, 2, 3, 4, 5, 6].map((n) => ({ value: n, label: ['I', 'II', 'III', 'IV', 'V', 'VI'][n - 1]! }))} disabled={disabled} /></Field>}
        {!flat && r.taxClass === 4 && <Field label="Faktor"><NumberInput digits={3} value={r.factor} onChange={(factor) => set({ factor })} disabled={disabled} /></Field>}
        {!flat && <Field label="Kinderfreibeträge"><NumberInput digits={1} value={r.childAllowance} onChange={(v) => set({ childAllowance: v ?? 0 })} disabled={disabled} /></Field>}
        {!flat && <Field label="Kirchensteuer"><Select value={r.church} onChange={(church) => set({ church: church || null })} options={churches} empty="Keine" disabled={disabled} /></Field>}
        {!flat && r.church && [3, 4, 5].includes(r.taxClass ?? 0) && <Field label="Kirche des Ehepartners, wenn abweichend"><Select value={r.spouseChurch} onChange={(spouseChurch) => set({ spouseChurch: spouseChurch || null })} options={churches} empty="Gleich oder keine" disabled={disabled} /></Field>}
        {!flat && <Cents {...p} name="allowance" label="Freibetrag im Monat" />}
        {!flat && <Cents {...p} name="addition" label="Hinzurechnungsbetrag im Monat" />}
      </Fields>
      {!flat && (
        <div className="max-w-[640px]">
          <Switch checked={r.mainJob} disabled={disabled} onChange={(mainJob) => set({ mainJob })} label="Hauptbeschäftigung" hint="Bei einer Nebenbeschäftigung gilt Steuerklasse VI" />
          <Switch checked={r.activePension} disabled={disabled} onChange={(activePension) => set({ activePension })} label="Aktivrente" hint="Nach der Regelaltersgrenze bleiben bis zu 2.000 € im Monat steuerfrei (§ 3 Nr. 21 EStG)" />
        </div>
      )}
      <CarFields {...p} />
      <BikeFields {...p} />
      <AbroadFields {...p} />
    </div>
  )
}

function CarFields({ r, set, disabled }: FormProps) {
  const car = r.car
  const change = (patch: Partial<NonNullable<typeof car>>) => car && set({ car: { ...car, ...patch } })
  if (!car) return disabled ? null : <div><Button icon={Plus} onClick={() => set({ car: newCar() })}>Firmenwagen</Button></div>
  // For wage tax the costs count with VAT; an electric car needs its own figure.
  const costs = (patch: { privateNet?: number; privateNoVat?: number }) => {
    const next = { ...car, ...patch }
    change({ ...patch, ...(car.share === 1 ? { logbook: Math.round((next.privateNet ?? 0) * 1.19) + (next.privateNoVat ?? 0) } : {}) })
  }
  return (
    <Card title="Firmenwagen" actions={!disabled && <Button look="quiet" size="sm" icon={Trash2} onClick={() => set({ car: null })}>Entfernen</Button>}>
      <Fields columns={3}>
        <Field label="Kennzeichen"><TextInput value={car.plate} onChange={(plate) => change({ plate: plate || null })} disabled={disabled} /></Field>
        <Field label="Listenpreis brutto" hint="Inland, Erstzulassung, mit Sonderausstattung"><MoneyInput value={car.listPrice} onChange={(v) => change({ listPrice: v ?? 0 })} disabled={disabled} /></Field>
        <Field label="Ansatz"><Select value={car.share} onChange={(share) => change({ share })} options={[{ value: 1, label: 'Verbrenner, voll' }, { value: 0.5, label: 'Hybrid oder E-Auto, halb' }, { value: 0.25, label: 'E-Auto, ein Viertel' }]} disabled={disabled} /></Field>
        <Field label="Methode"><Select value={car.method} onChange={(method) => change({ method })} options={{ percent: '1-%-Regel', logbook: 'Fahrtenbuch' }} disabled={disabled} /></Field>
        {car.method === 'logbook' ? (
          <>
            <Field label="Private Kosten im Monat, mit Vorsteuer" hint="Netto, mit Arbeitsweg und Familienheimfahrten"><MoneyInput value={car.privateNet} onChange={(v) => costs({ privateNet: v ?? 0 })} disabled={disabled} /></Field>
            <Field label="Private Kosten im Monat, ohne Vorsteuer" hint="Zum Beispiel Versicherung und Kfz-Steuer"><MoneyInput value={car.privateNoVat} onChange={(v) => costs({ privateNoVat: v ?? 0 })} disabled={disabled} /></Field>
            <Field label="Wert für die Lohnsteuer im Monat" hint={car.share === 1 ? 'Kosten mit Umsatzsteuer, aus den Nettokosten gerechnet' : 'Beim E-Auto zählen Abschreibung oder Leasing nur anteilig'}><MoneyInput value={car.logbook} onChange={(v) => change({ logbook: v ?? 0 })} disabled={disabled} /></Field>
          </>
        ) : (
          <>
            <Field label="Entfernung Wohnung und Arbeit" hint="Einfache Strecke, volle Kilometer"><NumberInput digits={0} value={car.km} onChange={(v) => change({ km: Math.trunc(v ?? 0) })} disabled={disabled} /></Field>
            <Field label="Arbeitsweg"><Select value={car.commute} onChange={(commute) => change({ commute })} options={{ month: '0,03 % je Kilometer', trips: '0,002 % je Fahrt' }} disabled={disabled} /></Field>
            <Field label="Entfernung zur Familienwohnung" hint="Nur bei doppelter Haushaltsführung"><NumberInput digits={0} value={car.homeKm || null} onChange={(v) => change({ homeKm: Math.trunc(v ?? 0) })} disabled={disabled} /></Field>
          </>
        )}
        <Field label="Zuzahlung im Monat"><MoneyInput value={car.copay} onChange={(v) => change({ copay: v ?? 0 })} disabled={disabled} /></Field>
        {car.copay > 0 && <Field label="Zahlung der Zuzahlung"><Select value={car.copayWithheld === false ? 'own' : 'kept'} onChange={(v) => change({ copayWithheld: v === 'kept' })} options={{ kept: 'Wird vom Lohn einbehalten', own: 'Zahlt der Mitarbeiter selbst' }} disabled={disabled} /></Field>}
      </Fields>
      {car.method === 'percent' && (car.commute === 'trips' || car.homeKm > 0) && <p className="mt-3 text-sm text-muted">{[car.commute === 'trips' && 'Die Tage mit Fahrten zur Arbeit tragen Sie jeden Monat in den Bewegungsdaten ein (Lohnart 3003). Zum Lohnkonto gehört eine Erklärung des Mitarbeiters mit Datum je Fahrt.', car.homeKm > 0 && 'Familienheimfahrten tragen Sie dort mit 3006 und 3008 ein.'].filter(Boolean).join(' ')}</p>}
      {car.method === 'percent' && <div className="mt-3"><Checkbox checked={car.flat15} disabled={disabled} onChange={(flat15) => change({ flat15 })} label="Arbeitsweg bis zur Entfernungspauschale mit 15 % pauschal versteuern" /></div>}
    </Card>
  )
}

function BikeFields({ r, set, disabled }: FormProps) {
  const bike = r.bike
  if (!bike) return disabled ? null : <div><Button icon={Plus} onClick={() => set({ bike: newBike() })}>Dienstrad</Button></div>
  return (
    <Card title="Dienstrad" actions={!disabled && <Button look="quiet" size="sm" icon={Trash2} onClick={() => set({ bike: null })}>Entfernen</Button>}>
      <Fields columns={3}>
        <Field label="Preisempfehlung brutto" hint="Des Herstellers bei Inbetriebnahme"><MoneyInput value={bike.listPrice} onChange={(v) => set({ bike: { ...bike, listPrice: v ?? 0 } })} disabled={disabled} /></Field>
        <Field label="Überlassung" hint={bike.extra ? 'Lohnsteuerfrei (§ 3 Nr. 37 EStG), Umsatzsteuer fällt an' : 'Die Umwandlungsrate kommt als feste Zahlung mit Lohnart 5110 dazu'}><Select value={bike.extra ? 'extra' : 'instead'} onChange={(v) => set({ bike: { ...bike, extra: v === 'extra' } })} options={{ instead: 'Statt Lohn (Umwandlung)', extra: 'Zusätzlich zum Lohn' }} disabled={disabled} /></Field>
      </Fields>
      <p className="mt-3 text-sm text-muted">Fahrrad oder Pedelec ohne Kennzeichen. Ein S-Pedelec erfassen Sie als Firmenwagen mit einem Viertel.</p>
    </Card>
  )
}

export function SocialFields(p: FormProps) {
  const { r, set, disabled } = p
  const retired = r.kind === 'companyPension'
  const official = r.kind === 'official'
  const insured = r.personGroup !== '' && !official
  const privately = insured && r.contributionGroup[0] === '0' && !['109', '110', '106', '190'].includes(r.personGroup)
  const under25 = r.children.filter((c) => addMonths(c.birthDate, 300) > new Date().toISOString().slice(0, 10)).length
  return (
    <div className="flex flex-col gap-5">
      {official ? <OfficialSocial {...p} /> : <Fields columns={3}>
        <Text {...p} name="svNumber" label="Versicherungsnummer" placeholder="15070649C103" />
        <Field label="Krankenkasse" hint={r.personGroup === '109' ? 'Beiträge gehen an die Minijob-Zentrale' : undefined}><InsurerInput value={r.insurer} onChange={(insurer) => set({ insurer })} /></Field>
        {!retired && <><Text {...p} name="activityKey" label="Tätigkeitsschlüssel" hint="Neun Ziffern" />
        <Field label="Personengruppe" hint={insured ? undefined : 'Leer: nicht sozialversichert'}><TextInput value={r.personGroup} maxLength={3} onChange={(personGroup) => set({ personGroup })} disabled={disabled} /></Field>
        <Field label="Beitragsgruppen" hint="Kranken, Rente, Arbeitslosen, Pflege"><TextInput value={r.contributionGroup} maxLength={4} onChange={(contributionGroup) => set({ contributionGroup })} disabled={disabled} /></Field>
        <Text {...p} name="hazardClass" label="Gefahrtarifstelle" /></>}
      </Fields>}
      {(privately || r.kind === 'owner' || (retired && r.pension?.cover === 'private')) && (
        <Fields columns={3}>
          <Cents {...p} name="privateHealth" label="Private Krankenversicherung im Monat" /><Cents {...p} name="privateCare" label="Private Pflegeversicherung im Monat" />
          {privately && <div className="self-end"><Switch checked={r.privateSickPay} disabled={disabled} onChange={(privateSickPay) => set({ privateSickPay })} label="Mit Anspruch auf Krankengeld" /></div>}
        </Fields>
      )}
      {(insured || retired || (official && r.official?.health === 'voluntary')) && (
        <div className="max-w-[640px]">
          <Switch checked={r.parent} disabled={disabled} onChange={(parent) => set({ parent })} label="Elterneigenschaft nachgewiesen" hint="Dann entfällt der Zuschlag zur Pflegeversicherung" />
          {insured && !retired && <Switch checked={r.family} disabled={disabled} onChange={(family) => set({ family })} label="Ehegatte, Lebenspartner oder Nachkomme des Arbeitgebers" hint="Steht in der Anmeldung, die Rentenversicherung klärt dann den Status" />}
          {insured && !retired && <Switch checked={r.seasonal} disabled={disabled} onChange={(seasonal) => set({ seasonal })} label="Saisonarbeitnehmer aus dem Ausland" hint="Für höchstens acht Monate im Jahr, wird in der Anmeldung angegeben" />}
          {insured && <Switch checked={r.otherJobs} disabled={disabled} onChange={(otherJobs) => set({ otherJobs, ...(otherJobs ? {} : { jobs: [] }) })} label="Weitere Beschäftigungen" hint="Zählen für Beitragsgrenzen, Übergangsbereich und Minijob-Grenze zusammen" />}
        </div>
      )}
      {insured && r.otherJobs && <JobFields {...p} />}
      {(r.parent || r.children.length > 0) && (
        <Field label="Kinder" hint={under25 > 1 ? `${under25} Kinder unter 25 senken den Beitrag zur Pflegeversicherung` : 'Ab dem zweiten Kind unter 25 sinkt der Beitrag zur Pflegeversicherung'}>
          <div className="flex flex-col gap-1.5 max-w-[560px]">
            {r.children.map((c, i) => (
              <div key={i} className="flex gap-2">
                <TextInput aria-label="Name des Kindes" placeholder="Name" value={c.name} disabled={disabled} onChange={(name) => set({ children: r.children.map((x, n) => (n === i ? { ...x, name } : x)) })} />
                <DateInput aria-label="Geburtsdatum des Kindes" value={c.birthDate} disabled={disabled} onChange={(birthDate) => birthDate && set({ children: r.children.map((x, n) => (n === i ? { ...x, birthDate } : x)) })} />
                {!disabled && <Button look="quiet" icon={Trash2} aria-label="Kind entfernen" onClick={() => set({ children: r.children.filter((_, n) => n !== i) })} />}
              </div>
            ))}
            {!disabled && <div><Button size="sm" look="quiet" icon={Plus} onClick={() => set({ children: [...r.children, { name: '', birthDate: `${new Date().getFullYear() - 5}-01-01` }] })}>Kind</Button></div>}
          </div>
        </Field>
      )}
      <Fields columns={3}>
        {!retired && !official && <Cents {...p} name="pensionFund" label="Versorgungswerk im Monat" hint="Nur bei Befreiung von der Rentenversicherung" />}
        {r.pensionFund > 0 && <Text {...p} name="pensionFundNumber" label="Mitgliedsnummer Versorgungswerk" />}
        <Field label="Grad der Behinderung"><NumberInput digits={0} min={20} max={100} value={r.disability?.degree ?? null} disabled={disabled} onChange={(v) => set({ disability: v ? { degree: v, equal: r.disability?.equal ?? false, until: r.disability?.until ?? null } : null })} /></Field>
        {r.disability && <Field label="Ausweis gültig bis"><DateInput value={r.disability.until} disabled={disabled} onChange={(until) => set({ disability: { ...r.disability!, until } })} /></Field>}
        {r.disability && r.disability.degree < 50 && <div className="self-end"><Checkbox checked={r.disability.equal} disabled={disabled} onChange={(equal) => set({ disability: { ...r.disability!, equal } })} label="Gleichgestellt" /></div>}
      </Fields>
    </div>
  )
}
