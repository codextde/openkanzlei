import type { Cents } from '../../money.ts'
import { formatDate } from '../../dates.ts'

export const donationKinds = { money: 'Geldspende', goods: 'Sachspende', waiver: 'Verzicht auf Aufwandsersatz', fee: 'Mitgliedsbeitrag' } as const
export type DonationKind = keyof typeof donationKinds
export const donationKindIds = Object.keys(donationKinds) as [DonationKind, ...DonationKind[]]
export const goodsOrigins = { business: 'Betriebsvermögen', private: 'Privatvermögen', unknown: 'Keine Angabe trotz Aufforderung' } as const
export type GoodsOrigin = keyof typeof goodsOrigins

const small = ['null', 'ein', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn']
const tens = ['', '', 'zwanzig', 'dreißig', 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig']
function below1000(n: number): string {
  const hundred = Math.floor(n / 100)
  const rest = n % 100
  const two = rest < 20 ? (rest ? small[rest]! : '') : `${rest % 10 ? `${small[rest % 10]}und` : ''}${tens[Math.floor(rest / 10)]}`
  return `${hundred ? `${small[hundred]}hundert` : ''}${two}`
}
/** "eintausendzweihundertvierunddreißig", up to 999,999. */
export function numberInWords(n: number): string {
  if (n === 0) return 'null'
  if (n >= 1_000_000) return [...String(n)].map((d) => (d === '1' ? 'eins' : small[Number(d)]!)).join(' - ')
  const thousand = Math.floor(n / 1000)
  const text = `${thousand ? `${below1000(thousand)}tausend` : ''}${below1000(n % 1000)}`
  return n % 100 === 1 ? `${text}s` : text
}
export function amountInWords(amount: Cents): string {
  const cents = amount % 100
  const euros = Math.floor(amount / 100)
  const whole = euros % 100 === 1 ? numberInWords(euros).slice(0, -1) : numberInWords(euros)
  return `${whole} Euro${cents ? ` und ${cents % 100 === 1 ? 'ein' : numberInWords(cents)} Cent` : ''}`
}

/** What the tax office has said about the body: assessment notice, or § 60a AO for the statutes alone. */
export interface Notice {
  kind: 'freistellung' | 'anlage' | 'satzung'
  office: string
  taxNumber: string
  date: string
  /** Last year that was assessed. */
  period: string | null
  /** "Förderung des Sports" */
  purposes: string
}
/** § 63 Abs. 5 AO: last day a receipt may be given on this notice. */
export function noticeUntil(n: Pick<Notice, 'kind' | 'date'>, years: { notice: number; statute: number }): string {
  const y = Number(n.date.slice(0, 4)) + (n.kind === 'satzung' ? years.statute : years.notice)
  const day = n.date.slice(4)
  return `${y}${day === '-02-29' && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? '-02-28' : day}`
}
const purposes = (text: string) => text.replace(/^(wegen\s+)?Förderung\s+/i, '')

/** The passages of the official templates that depend on the notice, in their wording and order. */
export function noticeText(n: Notice): string {
  if (n.kind === 'satzung') return `Die Einhaltung der satzungsmäßigen Voraussetzungen nach den §§ 51, 59, 60 und 61 AO wurde vom Finanzamt ${n.office}, StNr. ${n.taxNumber}, mit Bescheid vom ${formatDate(n.date)} nach § 60a AO gesondert festgestellt. Wir fördern nach unserer Satzung ${purposes(n.purposes)}.`
  return `Wir sind wegen Förderung ${purposes(n.purposes)} nach ${n.kind === 'freistellung' ? 'dem Freistellungsbescheid' : 'der Anlage zum Körperschaftsteuerbescheid'} des Finanzamtes ${n.office}, StNr. ${n.taxNumber}, vom ${formatDate(n.date)} für den letzten Veranlagungszeitraum ${n.period ?? ''} nach § 5 Abs. 1 Nr. 9 des Körperschaftsteuergesetzes von der Körperschaftsteuer und nach § 3 Nr. 6 des Gewerbesteuergesetzes von der Gewerbesteuer befreit.`
}
export const useText = (n: Pick<Notice, 'purposes'>): string => `Es wird bestätigt, dass die Zuwendung nur zur Förderung ${purposes(n.purposes)} verwendet wird.`
export const receiptTexts = {
  club: 'im Sinne des § 10b des Einkommensteuergesetzes an eine der in § 5 Abs. 1 Nr. 9 des Körperschaftsteuergesetzes bezeichneten Körperschaften, Personenvereinigungen oder Vermögensmassen',
  foundation: 'im Sinne des § 10b des Einkommensteuergesetzes an inländische Stiftungen des privaten Rechts',
  notAFee: 'Es wird bestätigt, dass es sich nicht um einen Mitgliedsbeitrag handelt, dessen Abzug nach § 10b Abs. 1 des Einkommensteuergesetzes ausgeschlossen ist.',
  toAssets: 'Die Zuwendung erfolgte in das zu erhaltende Vermögen (Vermögensstock).',
  notConsumed: 'Es handelt sich nicht um Zuwendungen in das verbrauchbare Vermögen einer Stiftung.',
  collectiveOnce: 'Es wird bestätigt, dass über die in der Gesamtsumme enthaltenen Zuwendungen keine weiteren Bestätigungen, weder formelle Zuwendungsbestätigungen noch Beitragsquittungen oder ähnliches ausgestellt wurden und werden.',
  collectiveWaiver: 'Ob es sich um den Verzicht auf Erstattung von Aufwendungen handelt, ist der Anlage zur Sammelbestätigung zu entnehmen.',
  goods: {
    business: 'Die Sachzuwendung stammt nach den Angaben des Zuwendenden aus dem Betriebsvermögen. Die Zuwendung wurde nach dem Wert der Entnahme (ggf. mit dem niedrigeren gemeinen Wert) und nach der Umsatzsteuer, die auf die Entnahme entfällt, bewertet.',
    private: 'Die Sachzuwendung stammt nach den Angaben des Zuwendenden aus dem Privatvermögen.',
    unknown: 'Der Zuwendende hat trotz Aufforderung keine Angaben zur Herkunft der Sachzuwendung gemacht.',
  } satisfies Record<GoodsOrigin, string>,
  goodsProof: 'Geeignete Unterlagen, die zur Wertermittlung gedient haben, z. B. Rechnung, Gutachten, liegen vor.',
  liability: 'Wer vorsätzlich oder grob fahrlässig eine unrichtige Zuwendungsbestätigung erstellt oder veranlasst, dass Zuwendungen nicht zu den in der Zuwendungsbestätigung angegebenen steuerbegünstigten Zwecken verwendet werden, haftet für die entgangene Steuer (§ 10b Abs. 4 EStG, § 9 Abs. 3 KStG, § 9 Nr. 5 GewStG).',
  age: 'Diese Bestätigung wird nicht als Nachweis für die steuerliche Berücksichtigung der Zuwendung anerkannt, wenn das Datum des Freistellungsbescheides länger als 5 Jahre bzw. das Datum der Feststellung der Einhaltung der satzungsmäßigen Voraussetzungen nach § 60a Abs. 1 AO länger als 3 Jahre seit Ausstellung des Bescheides zurückliegt (§ 63 Abs. 5 AO).',
} as const

export interface ReceiptGift {
  kind: DonationKind
  amount: Cents
  donor: string
  street: string | null
  city: string | null
  goods: string | null
  origin: GoodsOrigin | null
  receiptId: number | null
}
/** Why no receipt can be given for these gifts, in the words for the user. */
export function receiptProblems(gifts: ReceiptGift[], notice: Notice | null, day: string, rules: { until: string | null; feesDeductible: boolean }): string[] {
  const problems: string[] = []
  if (!gifts.length) problems.push('Wählen Sie mindestens eine Zuwendung.')
  if (gifts.some((g) => g.receiptId)) problems.push('Für eine der Zuwendungen gibt es schon eine Bestätigung.')
  if (!notice) problems.push('Tragen Sie zuerst den Bescheid des Finanzamts in den Einstellungen ein.')
  else if (rules.until && day > rules.until) problems.push(`Der Bescheid vom ${formatDate(notice.date)} ist zu alt. Bestätigungen waren nur bis ${formatDate(rules.until)} zulässig (§ 63 Abs. 5 AO).`)
  if (new Set(gifts.map((g) => g.donor)).size > 1) problems.push('Eine Bestätigung gilt nur für eine Person.')
  if (gifts.some((g) => !g.street || !g.city)) problems.push('Die Anschrift des Zuwendenden fehlt.')
  if (gifts.some((g) => g.kind === 'fee') && !rules.feesDeductible) problems.push('Mitgliedsbeiträge dieses Vereins sind nicht abziehbar (§ 10b Abs. 1 Satz 8 EStG).')
  if (gifts.length > 1 && gifts.some((g) => g.kind === 'goods')) problems.push('Sachspenden brauchen je eine eigene Bestätigung.')
  if (gifts.some((g) => g.kind === 'goods' && (!g.goods || !g.origin))) problems.push('Beschreiben Sie die Sachspende mit Alter, Zustand und Kaufpreis und geben Sie die Herkunft an.')
  return problems
}
