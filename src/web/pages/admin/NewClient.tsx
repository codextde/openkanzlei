import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, FileInput, FileUp, IdCard, UserPlus } from 'lucide-react'
import { Link, useSearchParams } from 'wouter'
import { addDays, addMonths, formatDate, today, year } from '~/core/dates.ts'
import type { LegalForm } from '~/server/module.ts'
import type { IntakeField, IntakeForm } from '~/server/modules/clients/intakeForm.ts'
import { api } from '../../api.ts'
import { useMe } from '../../context.tsx'
import { Button, Callout, Card, Combobox, cx, DateInput, Field, Fields, Form, MoneyInput, NumberInput, Page, Select, Switch, TextInput } from '../../kit/index.ts'
import { charts, defaultsFor, inRegister, legalForms, paysTradeTax, periodFor, profitMethods, vatMethods, vatPeriods } from './legal.ts'
import { TaxFields } from './TaxFields.tsx'

const steps = ['Mandant', 'Buchführung', 'Steuern und Bank'] as const
type Input = Parameters<typeof api.clients.create.call>[0]
interface FormState extends Omit<Input, 'number' | 'fiscalYearEnd'> {
  number: number | null
  fiscalYearEnd: string | null
}
const start = (): FormState => ({ number: null, name: '', legalForm: 'gmbh', chart: 'skr03', accountLength: 4, ...defaultsFor('gmbh'), vatExtension: false, fiscalYearStart: `${year(today())}-01-01`, fiscalYearEnd: null, state: 'BW', country: 'DE', since: today() })

export default function NewClient() {
  const me = useMe()
  const next = api.clients.nextNumber.use()
  const clients = api.clients.list.use()
  const sites = api.system.sites.use()
  const [form, setForm] = useState(start)
  const [step, setStep] = useState(0)
  const [from, setFrom] = useState<number | null>(null)
  const [vatLastYear, setVatLastYear] = useState<number | null>(null)
  const [error, setError] = useState<{ field?: string; text: string }>()
  const [done, setDone] = useState<{ id: number; note?: string } | null>(null)
  const set = (change: Partial<FormState>) => setForm((f) => ({ ...f, ...change }))
  useEffect(() => {
    if (next.data) set({ number: next.data })
  }, [next.data])
  // Firms stay with one chart; take the one most clients have.
  const usual = useMemo(() => ((clients.data ?? []).filter((c) => c.chart === 'skr04').length > (clients.data?.length ?? 0) / 2 ? 'skr04' : 'skr03'), [clients.data])
  useEffect(() => set({ chart: usual, state: me.firm.state ?? 'BW' }), [usual, me.firm.state])
  const source = api.clients.get.use(from ? { clientId: from } : false)
  useEffect(() => {
    const c = source.data
    if (c && c.id === from) set({ chart: c.chart, accountLength: c.accountLength, legalForm: c.legalForm, profitMethod: c.profitMethod, vatMethod: c.vatMethod, vatPeriod: c.vatPeriod, vatExtension: c.vatExtension, state: c.state })
  }, [source.data, from])

  // From the form the client has filled in: everything stays open to change before it is saved.
  const intakeId = Number(useSearchParams()[0].get('bogen')) || null
  const intake = api.clients.intake.use(intakeId && !done ? { id: intakeId } : false)
  useEffect(() => {
    const f = intake.data?.form
    if (f) set({ ...(Object.fromEntries(intake.data!.fields.map((x) => [x.key, x.given])) as Pick<IntakeForm, IntakeField>), ...defaultsFor(f.legalForm), ...(f.founding !== 'running' && f.start?.startsWith(String(year(today()))) ? { fiscalYearStart: f.start, fiscalYearEnd: `${year(f.start)}-12-31` } : {}) })
  }, [intake.data])
  const take = api.clients.takeIntake.useMutation({ onSuccess: () => setDone((d) => d && { ...d, note: 'Personen und Unterlagen aus dem Aufnahmebogen sind übernommen.' }), onError: (e) => (setDone((d) => d && { ...d, note: `Personen und Unterlagen ließen sich nicht übernehmen: ${e.message}` }), true) })
  const copy = api.clients.copySetup.useMutation({ onError: (e) => (setDone((d) => d && { ...d, note: `Die Einrichtung ließ sich nicht übernehmen: ${e.message}` }), true) })
  const create = api.clients.create.useMutation({
    onSuccess: ({ id }) => {
      setDone({ id })
      if (intakeId && intake.data?.form) take.mutate({ id: intakeId, clientId: id, fields: [], files: intake.data.files.map((f) => f.id), people: true })
      if (from) copy.mutate({ clientId: id, fromId: from }, { onSuccess: (r) => setDone({ id, note: `Übernommen: ${r.accounts} eigene Konten und ${r.costCenters} Kostenstellen.` }) })
    },
    onError: (e) => {
      setError({ field: e.field, text: e.message })
      if (e.field) setStep(['number', 'name', 'email'].includes(e.field) ? 0 : ['fiscalYearStart', 'fiscalYearEnd'].includes(e.field) ? 1 : 2)
      return true
    },
  })
  const submit = () => {
    setError(undefined)
    if (step === 0 && form.name.trim().length < 2) return setError({ field: 'name', text: 'Bitte den Namen eintragen.' })
    if (step < 2) return setStep(step + 1)
    const { fiscalYearEnd, number, ...rest } = form
    create.mutate({ ...rest, number: number!, fiscalYearEnd: fiscalYearEnd ?? undefined })
  }
  const text = (key: 'name' | 'street' | 'zip' | 'city' | 'email' | 'phone' | 'contact' | 'industry' | 'taxId' | 'vatId' | 'iban' | 'bic' | 'bankName' | 'registerCourt' | 'registerNumber', label: string, hint?: string, extra: object = {}) => (
    <Field label={label} hint={hint} error={error?.field === key && error.text}><TextInput value={form[key]} onChange={(v) => set({ [key]: v })} {...extra} /></Field>
  )
  if (done) return <Done id={done.id} name={form.name} note={done.note} />
  const own = form.fiscalYearStart.slice(5) !== '01-01' || form.fiscalYearEnd !== null
  return (
    <Page title="Mandant anlegen" narrow>
      <ol className="flex flex-wrap gap-x-6 gap-y-1">
        {steps.map((s, i) => <li key={s}><button type="button" disabled={i > step} aria-current={i === step ? 'step' : undefined} onClick={() => setStep(i)} className={cx('flex items-center gap-2', i === step ? 'font-semibold' : 'text-muted')}><span className={cx('grid place-items-center size-6 rounded-full text-sm', i < step ? 'bg-good-soft text-good' : i === step ? 'bg-accent text-on-accent' : 'bg-sunken')}>{i < step ? <Check size={14} /> : i + 1}</span>{s}</button></li>)}
      </ol>
      {step === 0 && !intakeId && <p className="text-muted">Soll der Mandant seine Daten selbst eintragen? <Link className="text-accent" href="/mandanten?ansicht=aufnahme">Aufnahmebogen verschicken</Link></p>}
      {intake.data?.form && <Callout>Die Angaben kommen aus dem Aufnahmebogen von {intake.data.name}. Bitte prüfen Sie jedes Feld.</Callout>}
      <Form onSubmit={submit} className="grid gap-4">
        {step === 0 && (
          <Card>
            <div className="grid gap-3.5 pt-1">
              <Field label="Einrichtung übernehmen von (freiwillig)" hint="Kontenrahmen, eigene Konten, Kostenstellen und Einstellungen eines ähnlichen Mandanten."><Combobox value={from ? String(clients.data?.find((c) => c.id === from)?.number ?? '') : null} onChange={(nr) => setFrom(clients.data?.find((c) => String(c.number) === nr)?.id ?? null)} options={(clients.data ?? []).map((c) => ({ value: String(c.number), label: c.name }))} placeholder="Mandant suchen" /></Field>
              <div className="grid gap-3.5 sm:grid-cols-[140px_1fr]">
                <Field label="Nummer" error={error?.field === 'number' && error.text}><NumberInput digits={0} value={form.number} onChange={(number) => set({ number })} /></Field>
                {text('name', 'Name', undefined, { autoFocus: true, placeholder: 'Muster GmbH' })}
              </div>
              <Fields>
                <Field label="Rechtsform"><Select value={form.legalForm} onChange={(f: LegalForm) => set({ legalForm: f, ...defaultsFor(f) })} options={legalForms} /></Field>
                {text('contact', 'Ansprechperson')}
                {text('street', 'Straße')}
                <div className="grid grid-cols-[110px_1fr] gap-3">{text('zip', 'PLZ')}{text('city', 'Ort')}</div>
                {text('email', 'E-Mail')}
                {text('phone', 'Telefon')}
                {form.legalForm !== 'privat' && text('industry', 'Branche')}
                {!me.siteId && sites.data && sites.data.length > 0 && <Field label="Standort"><Select value={form.siteId ?? 0} onChange={(siteId) => set({ siteId: siteId || null })} options={[{ value: 0, label: 'Ganze Kanzlei' }, ...sites.data.map((s) => ({ value: s.id, label: s.name }))]} /></Field>}
                <Field label="Mandant seit"><DateInput value={form.since} onChange={(since) => set({ since })} /></Field>
              </Fields>
            </div>
          </Card>
        )}
        {step === 1 && (
          <Card>
            <div className="grid gap-4 pt-1">
              <Fields>
                <Field label="Gewinnermittlung" hint={form.profitMethod === 'euer' && ['einzelunternehmen', 'gbr'].includes(form.legalForm) ? 'Bilanz wird Pflicht über 800.000 € Umsatz oder 80.000 € Gewinn (§ 141 AO).' : undefined}><Select value={form.profitMethod} onChange={(profitMethod) => set({ profitMethod })} options={profitMethods} /></Field>
                <Field label="Kontenrahmen" hint={usual === form.chart ? 'Wie bei Ihren meisten Mandanten.' : 'Ihre meisten Mandanten haben den anderen.'}><Select value={form.chart} onChange={(chart) => set({ chart })} options={charts} /></Field>
                <Field label="Umsatzsteuer" hint={form.vatMethod === 'ist' ? 'Nur mit Genehmigung des Finanzamts, bis 800.000 € Umsatz oder ohne Buchführungspflicht (§ 20 UStG).' : undefined}><Select value={form.vatMethod} onChange={(vatMethod) => set({ vatMethod, vatPeriod: vatMethod === 'none' ? 'none' : form.vatPeriod === 'none' ? 'quarter' : form.vatPeriod })} options={vatMethods} /></Field>
                <Field label="Voranmeldung"><Select value={form.vatPeriod} disabled={form.vatMethod === 'none'} onChange={(vatPeriod) => set({ vatPeriod })} options={vatPeriods} /></Field>
                {form.vatMethod !== 'none' && <Field label="Umsatzsteuer im Vorjahr (freiwillig)" hint={vatLastYear === null ? 'Dann schlagen wir den Zeitraum vor.' : `Nach § 18 Abs. 2 UStG: ${vatPeriods[periodFor(vatLastYear)]}.`}><MoneyInput value={vatLastYear} onChange={(v) => (setVatLastYear(v), v !== null && set({ vatPeriod: periodFor(v) }))} /></Field>}
                <Field label="Stellen der Sachkonten" hint="4 passt fast immer. Muss zu importierten Daten passen."><Select value={form.accountLength ?? 4} onChange={(accountLength) => set({ accountLength })} options={[4, 5, 6, 7, 8].map((n) => ({ value: n, label: String(n) }))} /></Field>
              </Fields>
              {['month', 'quarter'].includes(form.vatPeriod) && <Switch checked={form.vatExtension ?? false} onChange={(vatExtension) => set({ vatExtension })} label="Dauerfristverlängerung" hint="Ein Monat mehr Zeit für jede Voranmeldung (§ 46 UStDV)." />}
              <Switch checked={own} onChange={(on) => set(on ? { fiscalYearStart: `${year(today())}-07-01`, fiscalYearEnd: null } : { fiscalYearStart: `${year(today())}-01-01`, fiscalYearEnd: null })} label="Wirtschaftsjahr weicht vom Kalenderjahr ab oder ist kürzer" hint="Zum Beispiel bei einer Gründung mitten im Jahr." />
              <Fields>
                <Field label="Erstes Jahr hier beginnt am" error={error?.field === 'fiscalYearStart' && error.text}><DateInput value={form.fiscalYearStart} onChange={(d) => d && set({ fiscalYearStart: d })} /></Field>
                {own && <Field label="Und endet am" hint={`Leer lassen für zwölf Monate, bis ${formatDate(addDays(addMonths(form.fiscalYearStart, 12), -1))}.`}><DateInput value={form.fiscalYearEnd} onChange={(fiscalYearEnd) => set({ fiscalYearEnd })} /></Field>}
              </Fields>
            </div>
          </Card>
        )}
        {step === 2 && (
          <Card>
            <div className="grid gap-3.5 pt-1">
              <Fields>
                <TaxFields value={{ state: form.state, taxNumber: form.taxNumber, taxOffice: form.taxOffice }} onChange={(c) => set(c as Partial<FormState>)} />
                {form.legalForm === 'privat' && text('taxId', 'Identifikationsnummer')}
                {form.vatMethod !== 'none' && text('vatId', 'USt-IdNr.', undefined, { placeholder: 'DE' })}
                {paysTradeTax(form.legalForm) && <Field label="Hebesatz der Gemeinde" hint="In Prozent, für die Gewerbesteuer."><NumberInput digits={0} value={form.tradeTaxRate} onChange={(tradeTaxRate) => set({ tradeTaxRate })} /></Field>}
                {inRegister(form.legalForm) && text('registerCourt', 'Registergericht')}
                {inRegister(form.legalForm) && text('registerNumber', 'Registernummer', undefined, { placeholder: 'HRB' })}
                {text('bankName', 'Bank')}
                {text('iban', 'IBAN')}
                {text('bic', 'BIC', 'Nur für Konten im Ausland nötig.')}
              </Fields>
            </div>
          </Card>
        )}
        {error && !['number', 'name', 'iban', 'bic', 'vatId', 'fiscalYearStart'].includes(error.field ?? '') && <Callout tone="bad">{error.text}</Callout>}
        <div className="flex justify-between gap-2">
          {step > 0 ? <Button onClick={() => setStep(step - 1)}>Zurück</Button> : <span />}
          <Button look="primary" type="submit" busy={create.isPending} disabled={!form.number}>{step < 2 ? 'Weiter' : 'Mandant anlegen'}</Button>
        </div>
      </Form>
    </Page>
  )
}

function Done({ id, name, note }: { id: number; name: string; note?: string }) {
  const me = useMe()
  const next = [
    { href: `/m/${id}/datev`, icon: FileInput, title: 'Bisherige Daten übernehmen', text: 'Buchungsstapel, Debitoren, Kreditoren und Kontenbeschriftungen im DATEV-Format, auch von einer anderen Kanzlei.' },
    { href: `/m/${id}/belege`, icon: FileUp, title: 'Erste Belege hochladen', text: 'Rechnungen als PDF, Foto oder E-Rechnung.' },
    ...(me.role === 'admin' || me.siteAdmin ? [{ href: '/verwaltung/personen', icon: UserPlus, title: 'Zugang für den Mandanten anlegen', text: 'Damit er Belege schickt, Nachrichten schreibt und Erklärungen freigibt.' }] : []),
    { href: `/m/${id}/stammdaten`, icon: IdCard, title: 'Stammdaten ansehen', text: 'Fehlendes ergänzen, weitere Wirtschaftsjahre anlegen.' },
  ]
  return (
    <Page title={`${name} ist angelegt`} narrow hint={note} actions={<Button look="primary" icon={ArrowRight} href={`/m/${id}`}>Zum Mandanten</Button>}>
      <Card title="Wie weiter" flush>
        {next.map((n) => <Link key={n.href} href={n.href} className="flex items-start gap-3 px-4 py-3 border-t border-line first:border-0 hover:bg-hover"><n.icon size={18} strokeWidth={1.8} className="text-muted mt-0.5 shrink-0" /><span><span className="block font-medium">{n.title}</span><span className="block text-muted">{n.text}</span></span></Link>)}
      </Card>
    </Page>
  )
}
