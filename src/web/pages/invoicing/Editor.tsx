import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CircleX, Eye, Pencil, Plus, Trash2 } from 'lucide-react'
import { useLocation } from 'wouter'
import { formatDate, today } from '~/core/dates.ts'
import { formatEuro, sum } from '~/core/money.ts'
import { foreignRate, isBill, itemsOf, type SalesKind, salesKinds, salesTotals, taxCaseInfo } from '~/core/einvoice/sales.ts'
import { api, type ApiError, fileUrl, queryClient } from '../../api.ts'
import { useCan, useClient } from '../../context.tsx'
import { Button, Callout, Card, Combobox, confirm, DateInput, Details, Dialog, Field, Fields, NumberInput, Page, Select, Spinner, Switch, TextArea, TextInput, toast } from '../../kit/index.ts'
import { CustomerSheet, formats, means } from './CustomerForm.tsx'
import { Lines, Sums } from './Lines.tsx'
import { blankDoc, caseLabels, ConsumerHint, type Customer, countries, type Detail, type DocInput, euRatesOf, LivePreview, pathOf, suggestedCase, useQueryParam, withCase, withCustomer, withDate, withGross } from './shared.tsx'

const docInput = ({ doc }: Pick<Detail, 'doc'>): DocInput => ({
  date: doc.date, partnerId: doc.partnerId, language: doc.language, currency: doc.currency, fxRate: doc.fxRate, taxCase: doc.taxCase, grossPrices: doc.grossPrices, deliveryDate: doc.deliveryDate, periodStart: doc.periodStart, periodEnd: doc.periodEnd, dueDate: doc.dueDate, validUntil: doc.validUntil,
  skontoDays: doc.skontoDays, skontoPercent: doc.skontoPercent, discountPercent: doc.discountPercent, intro: doc.intro, closing: doc.closing, exemptionReason: doc.exemptionReason, buyerReference: doc.buyerReference, orderNumber: doc.orderNumber, contractNumber: doc.contractNumber, title: doc.title, format: doc.format,
  paymentMeans: doc.paymentMeans, lines: doc.lines.map(({ id: _, net: __, ...l }) => l),
})

interface Props {
  kind: SalesKind
  detail?: Detail
  /** The first save of a new document gave it this id. */
  onCreated: (id: number) => void
}

/** A draft: form left, the finished page right, saved while typing. */
export function Editor({ kind, detail, onCreated }: Props) {
  const client = useClient()
  const settings = api.invoicing.settings.use({ clientId: client.id })
  const customers = api.invoicing.customers.use(kind === 'purchase' ? false : { clientId: client.id })
  const suppliers = api.invoicing.suppliers.use(kind === 'purchase' ? { clientId: client.id } : false)
  const articles = api.invoicing.articles.use({ clientId: client.id })
  const lists = api.invoicing.priceLists.use({ clientId: client.id })
  const margin = api.margin.choices.use(kind === 'purchase' ? false : { clientId: client.id })
  if (!settings.data || !articles.data || !lists.data || (kind !== 'purchase' && !margin.data) || (kind === 'purchase' ? !suppliers.data : !customers.data)) return <Spinner />
  return <Form kind={kind} detail={detail} onCreated={onCreated} settings={settings.data} customers={customers.data ?? []} suppliers={suppliers.data ?? []} articles={articles.data} lists={lists.data} margin={margin.data ?? { items: [], trips: [] }} />
}

type Loaded = { settings: Parameters<typeof blankDoc>[1]; customers: Customer[]; suppliers: { id: number; name: string; account: string; city: string | null }[]; articles: Parameters<typeof Lines>[0]['articles']; lists: NonNullable<Parameters<typeof Lines>[0]['priceList']>[]; margin: NonNullable<Parameters<typeof Lines>[0]['margin']> }

function Form({ kind, detail, onCreated, settings, customers, suppliers, articles, lists, margin }: Props & Loaded) {
  const client = useClient()
  const [, navigate] = useLocation()
  const mayWrite = useCan('auftrag:write')
  const preset = Number(useQueryParam('kunde')) || null
  const [piece, trip] = [Number(useQueryParam('stueck')), Number(useQueryParam('reise'))]
  const [doc, setDoc] = useState<DocInput>(() => {
    if (detail) return docInput(detail)
    const blank = blankDoc(kind, settings, today())
    const first = { ...blank, lines: [{ type: 'item' as const, articleId: null, articleNumber: null, name: '', details: null, quantity: 1, unit: 'H87', unitPrice: 0, discountPercent: null, rate: 19, costCenter: null, rootLineId: null }] }
    const [item, tour] = [margin.items.find((x) => x.id === piece), margin.trips.find((x) => x.id === trip)]
    if (item) Object.assign(first, { taxCase: 'margin', lines: [{ ...first.lines[0]!, name: item.name, articleId: item.articleId, marginItemId: item.id }] })
    if (tour) Object.assign(first, { taxCase: 'travel', deliveryDate: tour.endsOn, lines: [{ ...first.lines[0]!, name: tour.name, marginTripId: tour.id }] })
    const known = customers.find((c) => c.id === preset)
    return known ? withCustomer(first, known, settings, articles) : first
  })
  const id = useRef<number | null>(detail?.doc.id ?? null)
  const version = useRef(detail?.doc.updatedAt)
  const [customerForm, setCustomerForm] = useState<{ customer: Customer | null; name?: string } | null>(null)
  const [checking, setChecking] = useState(false)
  const [period, setPeriod] = useState(Boolean(doc.periodStart))
  const { save, status } = useAutosave(doc, async (value) => {
    if (id.current === null && !value.partnerId && !value.lines.some((l) => l.name.trim())) return false
    const result = await api.invoicing.save.call({ clientId: client.id, id: id.current ?? undefined, kind: kind as 'invoice', updatedAt: version.current, doc: { ...value, lines: value.lines.filter((l) => l.name.trim() || l.unitPrice || value.lines.length === 1) } })
    version.current = result.updatedAt
    if (id.current === null) {
      id.current = result.id
      onCreated(result.id)
    }
    return true
  }, mayWrite)

  const set = (change: Partial<DocInput>) => setDoc((d) => ({ ...d, ...change }))
  const customer = customers.find((c) => c.id === doc.partnerId) ?? null
  const partner = customer ?? suppliers.find((s) => s.id === doc.partnerId) ?? null
  const options = useMemo(() => (kind === 'purchase' ? suppliers : customers).map((c) => ({ value: String(c.id), label: c.name, note: c.city ?? undefined })), [kind, customers, suppliers])
  const choose = (value: string) => {
    if (value === '') return set({ partnerId: null })
    const known = customers.find((c) => c.id === Number(value))
    if (kind === 'purchase') set({ partnerId: Number(value) })
    else if (known) setDoc((d) => withCustomer(d, known, settings, articles))
    else setCustomerForm({ customer: null, name: value })
  }
  // A customer that was just created arrives with the next load of the list.
  const fresh = useRef<number | null>(null)
  useEffect(() => {
    const known = customers.find((c) => c.id === fresh.current)
    if (known) (fresh.current = null, setDoc((d) => withCustomer(d, known, settings, articles)))
  }, [customers, settings, articles])

  const bill = isBill(kind)
  const suggestion = customer && bill ? suggestedCase(customer, doc, settings, articles) : doc.taxCase
  const ossRates = euRatesOf(settings, customer?.country)
  const title = doc.title || salesKinds[kind].title
  const list = customer ? (lists.find((l) => l.id === customer.priceListId) ?? null) : null
  const advances = detail?.advances ?? []
  const due = salesTotals({ ...doc, prepaid: sum(advances.map((a) => a.gross)) }).due / (doc.fxRate ?? 1)
  const overLimit = customer !== null && customer.creditLimit !== null && !['quote', 'credit'].includes(kind) && customer.owes! + due > customer.creditLimit
  const openAdvances = advances.filter((a) => a.gross === 0 || a.open > 0)

  const remove = async () => {
    if (!(await confirm({ title: 'Entwurf löschen?', text: 'Der Entwurf hat noch keine Nummer. Es entsteht keine Lücke.', action: 'Löschen', danger: true }))) return
    if (id.current) await api.invoicing.remove.call({ clientId: client.id, id: id.current })
    navigate(pathOf(kind, 'neu').replace(/\/neu.*/, ''))
    toast('Entwurf gelöscht')
  }
  const finish = async () => {
    if (!(await save())) return toast('Bitte zuerst Kunde und Position eintragen.', 'bad')
    setChecking(true)
  }

  return (
    <Page title={detail?.doc.number ? `${title} ${detail.doc.number}` : `${title}, Entwurf`} hint={status} fill
      actions={mayWrite && <>
        <Button look="quiet" icon={Eye} className="lg:hidden" onClick={() => void save().then((ok) => ok && window.open(fileUrl(`invoicing/${client.id}/${id.current}/pdf`), '_blank'))}>Vorschau</Button>
        {id.current !== null && <Button look="quiet" icon={Trash2} aria-label="Entwurf löschen" onClick={() => void remove()} />}
        <Button look="primary" onClick={() => void finish()}>{kind === 'invoice' ? 'Rechnung fertigstellen' : 'Fertigstellen'}</Button>
      </>}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,34%)] lg:flex-1 lg:min-h-0">
        <div className="grid gap-4 content-start lg:overflow-y-auto lg:pb-4 min-w-0">
          <Card>
            <div className="grid gap-4 pt-1">
              <div className="grid sm:grid-cols-[minmax(0,1fr)_auto] gap-2 items-end">
                <Field label={kind === 'purchase' ? 'Lieferant' : 'Kunde'}>
                  <Combobox value={partner ? partner.name : ''} options={options} free={(text) => kind !== 'purchase' && !options.some((o) => o.label.toLowerCase().includes(text.toLowerCase()))} placeholder={kind === 'purchase' ? 'Lieferant suchen' : 'Name suchen oder neu eintippen'} onChange={choose} />
                </Field>
                {kind !== 'purchase' && (customer
                  ? <Button icon={Pencil} onClick={() => setCustomerForm({ customer })}>Ändern</Button>
                  : <Button icon={Plus} onClick={() => setCustomerForm({ customer: null })}>Neuer Kunde</Button>)}
              </div>
              {customer && <p className="text-muted -mt-2">{[customer.street, [customer.zip, customer.city].filter(Boolean).join(' '), customer.country !== 'DE' && countries[customer.country], customer.vatId].filter(Boolean).join(', ') || 'Die Adresse fehlt noch.'}</p>}
              {overLimit && <Callout tone="warn" title="Kreditlimit überschritten">{customer.name} schuldet schon {formatEuro(customer.owes!)}. Das Limit liegt bei {formatEuro(customer.creditLimit!)}.</Callout>}
              <Fields columns={4}>
                <Field label="Datum"><DateInput value={doc.date} onChange={(v) => v && setDoc((d) => withDate(d, v))} /></Field>
                {kind === 'quote' ? <Field label="Gültig bis"><DateInput value={doc.validUntil} reference={doc.date} onChange={(v) => set({ validUntil: v })} /></Field>
                  : kind === 'advance' ? null
                  : period ? <Field label="Leistung von / bis" className="sm:col-span-2"><div className="grid grid-cols-[1fr_1fr_auto] gap-2"><DateInput aria-label="Von" value={doc.periodStart} reference={doc.date} onChange={(v) => set({ periodStart: v })} /><DateInput aria-label="Bis" value={doc.periodEnd} reference={doc.date} onChange={(v) => set({ periodEnd: v })} /><Button look="quiet" onClick={() => (setPeriod(false), set({ periodStart: null, periodEnd: null, deliveryDate: doc.periodEnd ?? doc.date }))}>Ein Tag</Button></div></Field>
                  : <Field label={kind === 'purchase' ? 'Lieferung bis' : kind === 'delivery' ? 'Geliefert am' : 'Geleistet am'} hint={bill && <button type="button" className="text-accent" onClick={() => (setPeriod(true), set({ deliveryDate: null, periodStart: doc.deliveryDate, periodEnd: doc.date }))}>Zeitraum angeben</button>}><DateInput value={doc.deliveryDate} reference={doc.date} onChange={(v) => set({ deliveryDate: v })} /></Field>}
                {doc.dueDate !== null && ['invoice', 'advance', 'final'].includes(kind) && <Field label="Zahlbar bis"><DateInput value={doc.dueDate} reference={doc.date} onChange={(v) => v && set({ dueDate: v })} /></Field>}
                {kind !== 'purchase' && kind !== 'delivery' && <Field label="Umsatzsteuer" className={period ? 'sm:col-span-2' : ''}><Select value={doc.taxCase} options={caseLabels} onChange={(taxCase) => setDoc((d) => withCase(d, taxCase, ossRates))} /></Field>}
              </Fields>
              {bill && doc.taxCase !== 'domestic' && <p className="text-muted -mt-1">{taxCaseInfo[doc.taxCase].hint}{taxCaseInfo[doc.taxCase].text && ` Auf der Rechnung steht: „${taxCaseInfo[doc.taxCase].text}“`}</p>}
              {suggestion !== doc.taxCase && <Callout tone="warn" title={`Für diesen Kunden passt eher: ${taxCaseInfo[suggestion].label}`} actions={<Button size="sm" onClick={() => setDoc((d) => withCase(d, suggestion, ossRates))}>Übernehmen</Button>}>{taxCaseInfo[suggestion].hint}</Callout>}
              {customer && <ConsumerHint customer={customer} doc={doc} settings={settings} />}
              {doc.taxCase === 'exempt' && <Field label="Grund der Steuerbefreiung"><TextInput placeholder="Heilbehandlung, steuerfrei nach § 4 Nr. 14 UStG" value={doc.exemptionReason} onChange={(v) => set({ exemptionReason: v || null })} /></Field>}
            </div>
          </Card>
          <Card>
            <div className="pt-1 grid gap-5">
              <Lines doc={doc} onChange={(lines) => set({ lines })} articles={articles} margin={margin} priceList={list} grossMaster={settings.grossPrices} ossRates={ossRates} mode={kind === 'purchase' ? 'purchase' : kind === 'delivery' ? 'quantity' : 'sale'} />
              {kind !== 'delivery' && <Sums doc={doc} advances={advances} />}
              {openAdvances.length > 0 && <Callout tone="warn" title="Abschlag noch offen">{openAdvances.map((a) => `${a.number}: ${formatEuro(a.open)} offen.`).join(' ')} Abgezogen wird nur, was bezahlt ist (§ 14 Abs. 5 UStG).</Callout>}
            </div>
          </Card>
          <Card><Extras kind={kind} doc={doc} set={set} settings={settings} /></Card>
        </div>
        <LivePreview clientId={client.id} body={{ kind, id: id.current ?? undefined, doc }} className="max-lg:hidden min-h-0! lg:aspect-[210/303] lg:max-h-full w-full self-start" />
      </div>
      {customerForm && <CustomerSheet {...customerForm} onClose={() => setCustomerForm(null)} onSaved={(newId) => (fresh.current = newId)} />}
      {checking && id.current !== null && <Finish id={id.current} kind={kind} doc={doc} onClose={() => setChecking(false)} />}
    </Page>
  )
}

/** Saves a moment after the last change and when the page is left. */
function useAutosave(doc: DocInput, write: (doc: DocInput) => Promise<boolean>, enabled: boolean) {
  const text = JSON.stringify(doc)
  const saved = useRef(text)
  const latest = useRef({ doc, text, write })
  latest.current = { doc, text, write }
  const running = useRef<Promise<boolean>>(Promise.resolve(true))
  const [status, setStatus] = useState('Wird beim Schreiben gespeichert')
  const exists = useRef(false)
  const save = () => {
    running.current = running.current.then(async () => {
      const now = latest.current
      if (saved.current === now.text && exists.current) return true
      setStatus('Speichert')
      try {
        const done = await now.write(now.doc)
        if (done) (saved.current = now.text, exists.current = true)
        setStatus(done ? 'Gespeichert' : 'Wird beim Schreiben gespeichert')
        return done
      } catch (error) {
        setStatus(`Nicht gespeichert: ${(error as ApiError).message}`)
        return false
      }
    })
    return running.current
  }
  useEffect(() => {
    if (!enabled || saved.current === text) return
    const timer = setTimeout(() => void save(), 700)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, enabled])
  useEffect(() => () => {
    const last = enabled && saved.current !== latest.current.text ? latest.current.write(latest.current.doc).catch(() => null) : Promise.resolve()
    // The loaded draft is older than what was written since; whoever comes back must not start from it.
    void last.then(() => queryClient.removeQueries({ queryKey: ['invoicing', 'get'], type: 'inactive' }))
  }, [enabled])
  return { save, status }
}

function Extras({ kind, doc, set, settings }: { kind: SalesKind; doc: DocInput; set: (change: Partial<DocInput>) => void; settings: Loaded['settings'] }) {
  const priced = kind !== 'delivery'
  const standard = (part: 'intro' | 'closing') => settings.texts[`${kind}.${doc.language}.${part}`] ?? settings.standard[`${kind}.${doc.language}.${part}`] ?? ''
  const count = [doc.orderNumber, doc.contractNumber, doc.buyerReference, doc.title, doc.discountPercent, doc.intro, doc.closing].filter(Boolean).length
  return (
    <div className="-my-1">
      <Details label={`Weitere Angaben${count ? ` (${count})` : ''}`}>
        <div className="grid gap-4">
          <Fields columns={3}>
            <Field label="Bestellnummer des Kunden"><TextInput value={doc.orderNumber} onChange={(v) => set({ orderNumber: v || null })} /></Field>
            <Field label="Leitweg-ID oder Referenz"><TextInput value={doc.buyerReference} onChange={(v) => set({ buyerReference: v || null })} /></Field>
            <Field label="Vertragsnummer"><TextInput value={doc.contractNumber} onChange={(v) => set({ contractNumber: v || null })} /></Field>
            <Field label="Überschrift"><TextInput placeholder={salesKinds[kind].title} value={doc.title} onChange={(v) => set({ title: v || null })} /></Field>
            <Field label="Sprache"><Select value={doc.language} options={{ de: 'Deutsch', en: 'Englisch' }} onChange={(v) => set({ language: v })} /></Field>
            {isBill(kind) && <Field label="Format"><Select value={doc.format} options={formats} onChange={(v) => set({ format: v })} /></Field>}
            {priced && kind !== 'purchase' && <Field label="Zahlungsart"><Select value={doc.paymentMeans} options={means} onChange={(v) => set({ paymentMeans: v })} /></Field>}
            {priced && <Field label="Rabatt auf alles in %"><NumberInput value={doc.discountPercent} onChange={(v) => set({ discountPercent: v })} /></Field>}
            {priced && kind !== 'credit' && <Field label="Skonto"><div className="flex items-center gap-2"><NumberInput aria-label="Prozent" value={doc.skontoPercent} onChange={(v) => set({ skontoPercent: v })} /><span className="text-muted">%</span><NumberInput aria-label="Tage" digits={0} value={doc.skontoDays} onChange={(v) => set({ skontoDays: v })} /><span className="text-muted">Tage</span></div></Field>}
            {priced && <Field label="Währung"><Combobox value={doc.currency} options={['EUR', 'USD', 'CHF', 'GBP', 'PLN', 'CZK', 'DKK', 'SEK', 'NOK'].map((c) => ({ value: c, label: new Intl.DisplayNames('de', { type: 'currency' }).of(c)! }))} onChange={(v) => set({ currency: v || 'EUR', fxRate: null })} /></Field>}
            {priced && doc.currency !== 'EUR' && <Field label={`Kurs: ${doc.currency} für 1 €`} hint="Umrechnungskurs des Bundesfinanzministeriums für den Monat"><NumberInput digits={5} value={doc.fxRate} onChange={(v) => set({ fxRate: v || null })} /></Field>}
          </Fields>
          {priced && kind !== 'purchase' && <Switch label="Preise enthalten die Umsatzsteuer" hint="Für Rechnungen an Privatkunden." checked={doc.grossPrices} onChange={(gross) => set({ grossPrices: gross, lines: doc.lines.map((l) => ({ ...l, unitPrice: doc.taxCase === 'domestic' || foreignRate(doc.taxCase) ? withGross(l.unitPrice, l.rate, gross) : l.unitPrice })) })} />}
          <Fields>
            <Field label="Text vor den Positionen"><TextArea rows={3} value={doc.intro ?? standard('intro')} onChange={(v) => set({ intro: v === standard('intro') ? null : v })} /></Field>
            <Field label="Text am Ende"><TextArea rows={3} value={doc.closing ?? standard('closing')} onChange={(v) => set({ closing: v === standard('closing') ? null : v })} /></Field>
          </Fields>
        </div>
      </Details>
    </div>
  )
}

/** Shows what is missing, then finishes: number, filing and booking in one step. */
function Finish({ id, kind, doc, onClose }: { id: number; kind: SalesKind; doc: DocInput; onClose: () => void }) {
  const client = useClient()
  const issues = api.invoicing.issues.use({ clientId: client.id, id }, { keepPrevious: false })
  const settings = api.invoicing.settings.use({ clientId: client.id })
  const finalize = api.invoicing.finalize.useMutation({ success: (r) => `${salesKinds[r.kind].title} ${r.number} ist fertig`, onSuccess: onClose })
  const errors = issues.data?.filter((i) => i.level === 'error') ?? []
  const warnings = issues.data?.filter((i) => i.level === 'warning') ?? []
  const next = settings.data?.numbers.find((n) => n.circle === salesKinds[kind].circle)?.next.number
  const totals = salesTotals(doc)
  return (
    <Dialog open size="sm" title={errors.length ? 'Es fehlt noch etwas' : `${salesKinds[kind].title} fertigstellen?`} onClose={onClose}
      footer={errors.length ? <Button look="primary" onClick={onClose}>Ergänzen</Button> : <><Button onClick={onClose}>Zurück</Button><Button look="primary" autoFocus busy={finalize.isPending || !issues.data} onClick={() => finalize.mutate({ clientId: client.id, id })}>Fertigstellen</Button></>}>
      {!issues.data ? <Spinner label="Prüft" /> : (
        <div className="grid gap-3">
          {errors.length === 0 && <p className="text-muted">{isBill(kind) ? `Sie bekommt die Nummer ${next}, wird mit ${formatEuro(Math.round(totals.gross / (doc.fxRate ?? 1)))} gebucht und im Archiv abgelegt. Danach lässt sie sich nur noch stornieren.` : `${itemsOf(doc).length} Positionen, Nummer ${next}, Datum ${formatDate(doc.date)}.`}</p>}
          {[...errors, ...warnings].map((i) => <p key={i.path + i.message} className="flex gap-2">{i.level === 'error' ? <CircleX size={17} className="text-bad shrink-0 mt-0.5" /> : <AlertTriangle size={17} className="text-warn shrink-0 mt-0.5" />}<span>{i.message}</span></p>)}
        </div>
      )}
    </Dialog>
  )
}
