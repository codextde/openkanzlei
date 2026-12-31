import { formatDate, type IsoDate } from '../../../core/dates.ts'
import { type Cents, formatCents, formatEuro, sum } from '../../../core/money.ts'
import type { Right, Salutation } from '../../../core/tax/deductions/bzstCsv.ts'
import { buildingLimit, buildingTax } from '../../../core/tax/deductions/construction.ts'
import { type ForeignForm, type ForeignKind, foreignTax, orderTax, licenceFree, licenceLimit, quarterOf, showLimit } from '../../../core/tax/deductions/foreign.ts'
import { type Db, json } from '../../db.ts'
import { AppError } from '../../module.ts'
import { readRows } from '../../rows.ts'
import { certificates as packCertificates } from '../industry/construction/certificates.ts'

export type PartyKind = 'foreign' | 'builder'
export interface PartyRow {
  id: number
  clientId: number
  kind: PartyKind
  partnerId: number | null
  form: ForeignForm
  salutation: Salutation | null
  first: string
  last: string
  organisation: string
  birthDate: string | null
  street: string
  zip: string
  city: string
  country: string
  /** Citizen and resident of the EU or EEA, or seat there (§ 50a Abs. 3 Satz 2, 3 EStG). */
  eea: number
  foreignTin: string
  bzstNumber: string
  /** Rate the treaty leaves for licences, hundredths of a percent. null: no treaty, or the small amount rule is not used. */
  treatyRate: number | null
  taxNumber: string | null
  taxOffice: string | null
  state: string | null
  note: string | null
}
export interface CertificateRow {
  id: number
  partyId: number
  number: string
  validFrom: string
  validTo: string
  receivedOn: string
  /** Text of the job when it covers only that one. */
  onlyFor: string | null
  rate: number
  share: number | null
  /** Also for payments before it came in (§ 50c Abs. 2 Satz 3 EStG). */
  earlier: number
  checkedOn: string | null
  revokedOn: string | null
  documentId: number | null
  /** Kulturorchestererlass: only for performances, of the tax office and not of the BZSt. */
  orchestra: number
}
export interface PaymentRow {
  id: number
  clientId: number
  partyId: number
  kind: ForeignKind | 'building' | 'ordered'
  paidOn: string
  amount: Cents
  costs: Cents
  expenses: Cents
  net: number
  shows: string
  members: number
  rightKind: Right | null
  rightText: string
  invoiceNo: string
  invoiceDate: string | null
  description: string
  reverseVat: Cents
  flats: number
  expected: Cents
  certificateId: number | null
  kept: number
  entryId: number | null
  orderId: number | null
  /** The income of the payer already bore the deduction, so he may leave it out (§ 50a Abs. 4 EStG). */
  secondStage: number
  /** Day he claimed expenses, an assessment or a refund: then the tax is due after all. */
  claimedOn: string | null
}
/** Order of the tax office of the payee, § 50a Abs. 7 EStG. */
export interface OrderRow {
  id: number
  partyId: number
  number: string
  orderedOn: string
  validTo: string | null
  /** What the order names, for example the price of a property. */
  income: string
  rate: number
  rhythm: 'quarter' | 'month'
  state: string
  taxNumber: string | null
  taxOffice: string | null
}
export interface Show {
  date: IsoDate
  count: number
}

export const nameOf = (p: Pick<PartyRow, 'form' | 'first' | 'last' | 'organisation'>): string => (p.form === 'person' && !p.organisation ? [p.first, p.last].filter(Boolean).join(' ') : p.organisation)

export function getParty(db: Db, clientId: number, id: number): PartyRow {
  const row = db.one<PartyRow>('SELECT * FROM withholdingParties WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diesen Empfänger gibt es nicht.', undefined, 404)
  return row
}
export function getPayment(db: Db, clientId: number, id: number): PaymentRow {
  const row = db.one<PaymentRow>('SELECT * FROM withholdingPayments WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Zahlung gibt es nicht.', undefined, 404)
  return row
}
export function getOrder(db: Db, clientId: number, id: number): OrderRow {
  const row = db.one<OrderRow>('SELECT * FROM withholdingOrders WHERE id = ? AND clientId = ?', [id, clientId])
  if (!row) throw new AppError('Diese Anordnung gibt es nicht.', undefined, 404)
  return row
}
/** Exemptions of suppliers kept in the construction pack; they count here as well and are changed there. Their ids are negative. */
export const packExemptions = (db: Db, clientId: number): (CertificateRow & { partnerId: number })[] =>
  packCertificates(db, clientId).flatMap((c) => (c.kind === 'exemption' && c.partnerId !== null && c.onlyFor === null ? [{ id: -c.id, partyId: 0, partnerId: c.partnerId, number: c.number ?? 'ohne Nummer', validFrom: c.validFrom, validTo: c.validTo, receivedOn: c.validFrom, onlyFor: null, rate: 0, share: null, earlier: 0, checkedOn: c.checkedOn, revokedOn: null, documentId: null, orchestra: 0 }] : []))
export function certificatesOf(db: Db, clientId: number): Map<number, CertificateRow[]> {
  const parties = db.all<{ id: number; partnerId: number }>("SELECT id, partnerId FROM withholdingParties WHERE clientId = ? AND kind = 'builder' AND partnerId IS NOT NULL", [clientId])
  const pack = parties.length ? packExemptions(db, clientId).flatMap(({ partnerId, ...c }) => parties.filter((p) => p.partnerId === partnerId).map((p) => ({ ...c, partyId: p.id }))) : []
  const own = db.all<CertificateRow>('SELECT * FROM withholdingCertificates WHERE clientId = ?', [clientId])
  return Map.groupBy([...own, ...pack].sort((a, b) => b.validTo.localeCompare(a.validTo) || b.id - a.id), (c) => c.partyId)
}

export interface Options {
  rentOnly: boolean
  bzstNumber: string
}
export function optionsOf(db: Db, clientId: number): Options {
  const row = db.one<{ rentOnly: number; bzstNumber: string }>('SELECT rentOnly, bzstNumber FROM withholdingOptions WHERE clientId = ?', [clientId])
  return { rentOnly: Boolean(row?.rentOnly), bzstNumber: row?.bzstNumber ?? '' }
}

/** Runs, in hand and not withdrawn on the day of payment; one for a single job only when the payment names it. */
export const covers = (c: CertificateRow, p: Pick<PaymentRow, 'paidOn' | 'certificateId' | 'kind'>): boolean =>
  (!c.orchestra || p.kind === 'performance') && c.validFrom <= p.paidOn && p.paidOn <= c.validTo && (Boolean(c.earlier) || c.receivedOn <= p.paidOn) && (!c.revokedOn || c.revokedOn > p.paidOn) && (c.onlyFor === null || c.id === p.certificateId)

export interface Line extends Omit<PaymentRow, 'shows'> {
  shows: Show[]
  party: PartyRow
  certificate: CertificateRow | null
  order: OrderRow | null
  /** Return it belongs to; null when none is due. */
  key: string | null
  /** Price or income the tax is taken from. */
  base: Cents
  tax: Cents
  soli: Cents
  payout: Cents
  /** Applied to the base, hundredths of a percent; higher than the rate of the law when the payer bears the tax. */
  rate: number
  legalRate: number
  free: 'show' | 'certificate' | 'limit' | 'flats' | 'stage' | null
  /** Part of the tax for earlier payments of the year. */
  madeUp: Cents
  reason: string
}
type Figures = Pick<Line, 'base' | 'tax' | 'soli' | 'payout' | 'rate' | 'legalRate' | 'free' | 'madeUp' | 'reason'>
const percent = (rate: number) => `${(rate / 100).toLocaleString('de-DE')} %`

function foreignFigures(p: PaymentRow, party: PartyRow, certificate: CertificateRow | null, earlierLicences: Cents): Figures {
  const income = p.amount + p.costs
  const limit = p.kind === 'rights' && party.treatyRate !== null && licenceFree(p.paidOn, income, earlierLicences)
  const relief = certificate ? { rate: certificate.rate, by: 'certificate' as const } : limit ? { rate: party.treatyRate!, by: 'limit' as const } : null
  const shows = json<Show[]>(p.shows, [])
  const t = foreignTax({ kind: p.kind as ForeignKind, paidOn: p.paidOn, form: party.form, amount: p.amount, costs: p.costs, expenses: p.expenses, net: Boolean(p.net), shows: sum(shows.map((s) => s.count)), members: p.members, relief })
  const left = relief?.rate ? `, ${percent(relief.rate)} bleiben` : ''
  const reason =
    t.free === 'show' ? `Höchstens ${formatEuro(showLimit(p.paidOn))} je Auftritt und Person (§ 50a Abs. 2 Satz 3 EStG)`
    : t.free === 'certificate' ? (certificate!.orchestra ? `Kulturorchestererlass, Bescheinigung ${certificate!.number} (§ 50 Abs. 4 Nr. 2 EStG)` : `Freistellungsbescheinigung ${certificate!.number}${left}`)
    : t.free === 'limit' ? `Freigrenze ${formatEuro(licenceLimit(p.paidOn))} im Jahr (§ 50c Abs. 2 Satz 1 Nr. 2 EStG)${left}`
    : `${p.kind === 'rights' && party.treatyRate !== null ? `Freigrenze ${formatEuro(licenceLimit(p.paidOn))} überschritten: ` : ''}${percent(t.legalRate)} ${p.expenses ? 'nach Betriebsausgaben' : 'der Einnahmen'} und SolZ${p.net ? `, vom Zahler getragen: ${formatCents(t.rate)} % und ${formatCents(t.soliRate)} %` : ''}`
  return { base: t.base, tax: t.tax, soli: t.soli, payout: t.payout, rate: t.rate, legalRate: t.legalRate, free: t.free, madeUp: 0, reason }
}

const buildingReason = (t: Omit<ReturnType<typeof buildingTax>[number], 'id'>, certificate: CertificateRow | null, rentOnly: boolean) =>
  t.free === 'certificate' ? `Freistellungsbescheinigung ${certificate!.number}`
  : t.free === 'flats' ? 'Höchstens zwei vermietete Wohnungen (§ 48 Abs. 1 Satz 2 EStG)'
  : t.free === 'limit' ? `Im Jahr voraussichtlich höchstens ${formatEuro(buildingLimit(rentOnly))} (§ 48 Abs. 2 EStG)`
  : `15 % der Gegenleistung${t.madeUp ? `, davon ${formatEuro(t.madeUp)} für frühere Zahlungen` : ''}`

export const foreignKey = (day: IsoDate) => `ausland-${quarterOf(day)}`
export const orderKey = (o: Pick<OrderRow, 'id' | 'rhythm'>, day: IsoDate) => `anordnung-${o.id}-${o.rhythm === 'month' ? day.slice(0, 7) : quarterOf(day)}`
export const buildingKey = (partyId: number, day: IsoDate) => `bau-${partyId}-${day.slice(0, 7)}`

/** All payments with their tax, oldest first; a second stage that was made up for stands there twice. `extra` is a payment that is only being typed; it replaces the one with its id. */
export function linesOf(db: Db, clientId: number, extra?: PaymentRow): Line[] {
  const parties = new Map(db.all<PartyRow>('SELECT * FROM withholdingParties WHERE clientId = ?', [clientId]).map((p) => [p.id, p]))
  const certificates = certificatesOf(db, clientId)
  const { rentOnly } = optionsOf(db, clientId)
  const stored = db.all<PaymentRow>('SELECT * FROM withholdingPayments WHERE clientId = ?', [clientId])
  const rows = (extra ? [...stored.filter((p) => p.id !== extra.id), extra] : stored).sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.id - b.id)
  const certificateFor = (p: PaymentRow) => certificates.get(p.partyId)?.find((c) => covers(c, p)) ?? null
  const building = new Map(
    [...Map.groupBy(rows.filter((p) => p.kind === 'building'), (p) => p.partyId).values()].flatMap((list) =>
      buildingTax(list.map((p) => ({ id: p.id, paidOn: p.paidOn, amount: p.amount, reverseVat: p.reverseVat, expected: p.expected, free: p.flats ? 'flats' as const : certificateFor(p) ? 'certificate' as const : null })), rentOnly).map((t) => [t.id, t] as const)),
  )
  const orders = new Map(db.all<OrderRow>('SELECT * FROM withholdingOrders WHERE clientId = ?', [clientId]).map((o) => [o.id, o]))
  const licences = new Map<string, Cents>()
  return readRows('Zahlung mit Steuerabzug', rows, (p): Line[] => {
    const party = parties.get(p.partyId)!
    const certificate = certificateFor(p)
    const common = { ...p, shows: json<Show[]>(p.shows, []), party, certificate, order: orders.get(p.orderId ?? 0) ?? null }
    if (p.kind === 'building') {
      const t = building.get(p.id)!
      return [{ ...common, key: t.tax ? buildingKey(p.partyId, p.paidOn) : null, base: t.base, tax: t.tax, soli: 0, payout: t.payout, rate: t.tax ? 1_500 : 0, legalRate: 1_500, free: t.free, madeUp: t.madeUp, reason: buildingReason(t, certificate, rentOnly) }]
    }
    const year = `${p.partyId}-${p.paidOn.slice(0, 4)}`
    const before = licences.get(year) ?? 0
    if (p.kind === 'rights') licences.set(year, before + p.amount + p.costs)
    if (common.order) {
      const { order } = common
      const { income: _, soliRate: __, ...t } = orderTax({ amount: p.amount, costs: p.costs, net: Boolean(p.net), rate: order.rate })
      return [{ ...common, key: orderKey(order, p.paidOn), ...t, legalRate: order.rate, free: null, madeUp: 0, reason: `Anordnung vom ${formatDate(order.orderedOn)}: ${percent(order.rate)} der gesamten Einnahmen und SolZ${p.net ? ', vom Zahler getragen' : ''} (§ 50a Abs. 7 EStG)` }]
    }
    const figures = foreignFigures(p, party, certificate, before)
    if (!p.secondStage || !figures.tax) return [{ ...common, key: foreignKey(p.paidOn), ...figures }]
    const waived: Line = { ...common, key: foreignKey(p.paidOn), ...figures, tax: 0, soli: 0, payout: p.amount, rate: 0, legalRate: 0, free: 'stage', reason: 'Zweite Stufe: Die Einnahme des Zahlers unterlag schon dem Steuerabzug (§ 50a Abs. 4 Satz 1 EStG)' }
    return p.claimedOn ? [waived, { ...common, key: foreignKey(p.claimedOn), ...figures, payout: p.amount, reason: `Zweite Stufe, am ${formatDate(p.claimedOn)} nachzuholen (§ 50a Abs. 4 Satz 2 EStG). ${figures.reason}` }] : [waived]
  }).flat()
}
