import { useEffect, useRef, useState } from 'react'
import { addDays, diffDays } from '~/core/dates.ts'
import { readNumber } from '~/core/input.ts'
import { round } from '~/core/money.ts'
import { foreignRate, itemsOf, type SalesKind, type SalesLine, suggestTaxCase, type TaxCase, taxCaseInfo } from '~/core/einvoice/sales.ts'
import { inSpan } from '~/core/vat/oss.ts'
import type { DocInput } from '~/server/modules/invoicing/docs.ts'
import { fileUrl, type Out } from '../../api.ts'
import { Badge, Callout, cx, ParsedInput, Spinner } from '../../kit/index.ts'

export type Row = Out<'invoicing', 'list'>[number]
export type Detail = Out<'invoicing', 'get'>
export type Customer = Out<'invoicing', 'customers'>[number]
export type Article = Out<'invoicing', 'articles'>[number]
export type Settings = Out<'invoicing', 'settings'>
export type PriceList = Out<'invoicing', 'priceLists'>[number]
export type { DocInput }

const states: Record<Row['state'], [label: string, tone: 'plain' | 'accent' | 'good' | 'warn' | 'bad']> = {
  draft: ['Entwurf', 'plain'], open: ['Offen', 'accent'], partial: ['Teils bezahlt', 'warn'], overdue: ['Überfällig', 'bad'], paid: ['Bezahlt', 'good'], cancelled: ['Storniert', 'plain'],
  accepted: ['Beauftragt', 'good'], rejected: ['Abgelehnt', 'plain'], expired: ['Abgelaufen', 'warn'], partly: ['In Arbeit', 'accent'], done: ['Erledigt', 'good'],
}
export const StateBadge = ({ state, kind }: { state: Row['state']; kind?: SalesKind }) => (state === 'done' && kind === 'cancel' ? null : <Badge tone={states[state][1]}>{states[state][0]}</Badge>)

/** Unit price in cents with up to four decimals of a euro, always at least two: "4,50", "0,0385". */
export const PriceInput = ({ value, onChange, ...rest }: { value: number | null; onChange: (cents: number | null) => void; 'aria-label'?: string; onKeyDown?: (e: React.KeyboardEvent) => void }) => (
  <ParsedInput<number> {...rest} inputMode="decimal" className="text-right" value={value} onChange={onChange} missing="Bitte einen Preis eingeben." format={(cents) => (cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}
    read={(text) => { const euro = readNumber(text, {}); return 'value' in euro ? { value: round(euro.value * 100, 2) } : euro }} />
)

/** Where a document of this kind is opened. */
export const pathOf = (kind: SalesKind, id: number | 'neu'): string =>
  kind === 'quote' || kind === 'order' || kind === 'delivery' ? `/auftrag/angebote/${id}${id === 'neu' ? `?art=${kind}` : ''}` : kind === 'purchase' ? `/auftrag/lager/${id}` : `/rechnungen/${id}`

export function blankDoc(kind: SalesKind, settings: Settings, date: string): DocInput {
  return {
    date, partnerId: null, language: 'de', currency: 'EUR', fxRate: null, taxCase: settings.smallBusiness ? 'small' : 'domestic', grossPrices: kind !== 'purchase' && settings.grossPrices, deliveryDate: kind === 'invoice' || kind === 'delivery' ? date : null, periodStart: null, periodEnd: null,
    dueDate: kind === 'invoice' ? addDays(date, settings.termDays) : null, validUntil: kind === 'quote' ? addDays(date, settings.quoteDays) : null, skontoDays: settings.skontoDays, skontoPercent: settings.skontoPercent, discountPercent: null, intro: null, closing: null,
    exemptionReason: settings.exemptionReason || null, buyerReference: null, orderNumber: null, contractNumber: null, title: null, format: kind === 'purchase' ? 'pdf' : settings.format, paymentMeans: 'transfer', lines: [],
  }
}

const mostlyServices = (lines: SalesLine[], articles: Article[]) => {
  const known = itemsOf({ lines }).map((l) => articles.find((a) => a.id === l.articleId)?.kind ?? (['HUR', 'DAY', 'MIN', 'MON', 'LS'].includes(l.unit) ? 'service' : 'product'))
  return known.length > 0 && known.filter((k) => k === 'service').length * 2 > known.length
}
/** Registered for the One-Stop-Shop on the day of the sale: the threshold does not count (§ 3f UStG). */
export const waivedOn = (doc: Pick<DocInput, 'date' | 'deliveryDate' | 'periodEnd'>, settings: Settings): boolean => inSpan(settings.ossWaiver, doc.deliveryDate ?? doc.periodEnd ?? doc.date)
export const caseLabels = Object.fromEntries(Object.entries(taxCaseInfo).map(([k, v]) => [k, v.label])) as Record<TaxCase, string>
/** Rates of the country of a customer in the EU, the usual one first. */
export const euRatesOf = (settings: Settings, country: string | undefined): number[] => settings.euRates.find((r) => r.country === country)?.rates ?? []
/** Another tax case brings the rates of its country along. */
export const withCase = (doc: DocInput, taxCase: TaxCase, rates: number[]): DocInput => ({
  ...doc, taxCase,
  lines: doc.lines.map((l) => ({ ...l, rate: foreignRate(taxCase) ? (foreignRate(doc.taxCase) && rates.includes(l.rate) ? l.rate : (rates[0] ?? 19)) : [19, 7, 0].includes(l.rate) ? l.rate : 19 })),
})
export const suggestedCase = (c: Pick<Customer, 'country' | 'vatId' | 'taxCase'>, doc: DocInput, settings: Settings, articles: Article[]): TaxCase =>
  doc.taxCase === 'margin' || doc.taxCase === 'travel' || doc.taxCase === 'ioss' ? doc.taxCase : c.taxCase ?? suggestTaxCase({ smallBusiness: settings.smallBusiness, country: c.country, vatId: c.vatId, service: mostlyServices(doc.lines, articles), waived: waivedOn(doc, settings) })

/** Which tax a consumer in another EU country pays; nothing for everybody else. */
export function ConsumerHint({ customer: c, doc, settings }: { customer: Pick<Customer, 'country' | 'vatId'>; doc: DocInput; settings: Settings }) {
  if (c.country === 'DE' || c.vatId || !euRatesOf(settings, c.country).length || !['domestic', 'small'].includes(doc.taxCase)) return null
  const waived = waivedOn(doc, settings)
  if (doc.taxCase === 'small') return waived && <Callout tone="warn" title="Privatkunde im EU-Ausland">Der Mandant ist zum One-Stop-Shop angemeldet. Waren und elektronische Leistungen werden deshalb im Land des Kunden versteuert (§ 3f UStG), und § 19 UStG befreit nur Umsätze in Deutschland. Ohne Steuer bleibt es, wenn der Mandant auch in diesem Land als Kleinunternehmer befreit ist (§ 19a UStG).</Callout>
  return waived
    ? <Callout tone="warn" title="Privatkunde im EU-Ausland">Für Waren und elektronische Leistungen gilt der Satz des Landes, denn der Mandant ist zum One-Stop-Shop angemeldet (§ 3f UStG). Für andere Leistungen bleibt es meist bei deutscher Umsatzsteuer.</Callout>
    : <Callout title="Privatkunde im EU-Ausland">Bis 10.000 € solcher Verkäufe im Jahr gilt deutsche Umsatzsteuer, darüber der Satz des Landes (One-Stop-Shop). Ab 2027 gilt er bei einer Anmeldung zum One-Stop-Shop vom ersten Verkauf an (§ 3f UStG). Die Anmeldung steht auf der Seite „One-Stop-Shop“.</Callout>
}

/** Takes over what is agreed with the customer: terms, language, format, reference. */
export function withCustomer(doc: DocInput, c: Customer, settings: Settings, articles: Article[]): DocInput {
  return {
    ...withCase(doc, suggestedCase(c, doc, settings, articles), euRatesOf(settings, c.country)), partnerId: c.id, language: c.language ?? (['DE', 'AT', 'CH', 'LI', 'LU'].includes(c.country) ? 'de' : 'en'), format: c.format ?? settings.format, buyerReference: c.buyerReference, paymentMeans: c.paymentMeans ?? 'transfer',
    dueDate: doc.dueDate ? addDays(doc.date, c.termDays ?? settings.termDays) : null, skontoDays: c.discountDays ?? settings.skontoDays, skontoPercent: c.discountPercent ?? settings.skontoPercent, discountPercent: c.rebate,
  }
}
/** A new date moves the due date along. */
export const withDate = (doc: DocInput, date: string): DocInput => ({
  ...doc, date, dueDate: doc.dueDate && addDays(date, diffDays(doc.date, doc.dueDate)), validUntil: doc.validUntil && addDays(date, diffDays(doc.date, doc.validUntil)), deliveryDate: doc.deliveryDate === doc.date ? date : doc.deliveryDate,
})
export const withGross = (price: number, rate: number, gross: boolean): number => round(gross ? price * (1 + rate / 100) : price / (1 + rate / 100), gross ? 0 : 2)

/** The PDF of what is on the screen, a moment after the last change. */
export function LivePreview({ clientId, body, className }: { clientId: number; body: unknown; className?: string }) {
  const text = JSON.stringify(body)
  const [urls, setUrls] = useState<{ shown: string | null; next: string | null }>({ shown: null, next: null })
  const [problem, setProblem] = useState<string | null>(null)
  const made = useRef<string[]>([])
  useEffect(() => {
    const abort = new AbortController()
    const timer = setTimeout(async () => {
      const response = await fetch(fileUrl(`invoicing/${clientId}/preview`), { method: 'POST', body: text, headers: { 'content-type': 'application/json' }, signal: abort.signal }).catch(() => null)
      if (!response || abort.signal.aborted) return
      if (!response.ok) return setProblem(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Die Vorschau ist gerade nicht möglich.')
      const next = URL.createObjectURL(await response.blob())
      made.current.push(next)
      setProblem(null)
      setUrls((u) => ({ shown: u.shown, next }))
    }, urls.shown || urls.next ? 600 : 0)
    return () => (clearTimeout(timer), abort.abort())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, clientId])
  useEffect(() => () => made.current.forEach((u) => URL.revokeObjectURL(u)), [])
  const frame = 'absolute inset-0 w-full h-full'
  return (
    <div className={cx('relative rounded-lg border border-line bg-sunken overflow-hidden min-h-[420px]', className)}>
      {!urls.shown && !urls.next && !problem && <Spinner label="Vorschau" />}
      {[urls.shown, urls.next].filter((u, i, all): u is string => Boolean(u) && all.indexOf(u) === i).map((url) => (
        <iframe key={url} title="Vorschau" src={`${url}#toolbar=0&navpanes=0&view=FitH`} className={cx(frame, url !== urls.shown && urls.shown && 'opacity-0')}
          onLoad={() => setTimeout(() => setUrls((u) => (u.next === url ? { shown: url, next: null } : u)), 120)} />
      ))}
      {problem && <p className="absolute inset-x-0 bottom-0 p-3 text-sm bg-surface border-t border-line text-muted">{problem}</p>}
    </div>
  )
}

export const useQueryParam = (name: string) => new URLSearchParams(location.search).get(name)

export const countries: Record<string, string> = Object.fromEntries(
  'DE AT CH BE BG CY CZ DK EE ES FI FR GR HR HU IE IT LI LT LU LV MT NL PL PT RO SE SI SK GB NO US CA CN JP AU TR AE'.split(' ').map((code) => [code, new Intl.DisplayNames('de', { type: 'region' }).of(code)!]),
)
