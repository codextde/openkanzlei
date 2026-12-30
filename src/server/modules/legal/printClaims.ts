import type { Content } from 'pdfmake/interfaces'
import { z } from 'zod'
import { formatIban } from '../../../core/checks.ts'
import { addDays, formatDate, today } from '../../../core/dates.ts'
import type { RvgResult } from '../../../core/fees/rvg.ts'
import { claimStatement, type ClaimStatement, paymentPlan } from '../../../core/legal/claim.ts'
import { courtOrderFile, type OrderParty } from '../../../core/legal/eda.ts'
import type { InterestRow } from '../../../core/legal/enforcement.ts'
import { personOf } from '../../../core/legal/forms/fields.ts'
import { titleKinds } from '../../../core/legal/labels.ts'
import { enforcementOrderCosts, orderBasis, orderCosts } from '../../../core/legal/order.ts'
import { computePeriod, periodRule } from '../../../core/legal/periods.ts'
import { formatCents, formatEuro, sum } from '../../../core/money.ts'
import dunning from '../../../data/recht/mahnung.json'
import pack from '../../../../package.json' with { type: 'json' }
import { getClient } from '../../access.ts'
import { AppError, type Client, fileResponse, type RouteCtx } from '../../module.ts'
import { reportPdf } from '../../pdf.ts'
import { facts, h2, keep, small, table } from '../advisory/printKit.ts'
import { type FirmProfile, getSetting } from '../system/settings.ts'
import { legalSettings, type MatterRow, refundableVat, routeMatter } from './base.ts'
import { claimEntries, type ClaimRow, type Plan } from './claimData.ts'
import { inputTaxOf } from './inputTax.ts'
import { type PartyRow, partiesOf } from './matters.ts'

interface Papers {
  claim: ClaimRow
  matter: MatterRow
  client: Client
  debtor: PartyRow | null
  entries: ReturnType<typeof claimEntries>
  statement: ClaimStatement
  firm: FirmProfile
  deducts: boolean
  doubt: string | null
  /** Percent on the costs the debtor has to pay back. */
  vat: number
}
const warning = (text: string): Content => ({ text, bold: true, margin: [0, 0, 0, 8] })
const unsure = (p: Pick<Papers, 'deducts' | 'doubt'>): Content[] => (p.doubt ? [warning(`Vorsteuerabzug bitte prüfen, das Blatt rechnet mit „${p.deducts ? 'ja' : 'nein'}“. ${p.doubt} Festlegen lässt er sich in der Akte.`)] : [])
/** Without the line for 0 % VAT. */
const lines = (r: RvgResult) => r.lines.filter((l) => l.amount !== 0)
const place = (x: { street?: string | null; zip?: string | null; city?: string | null }) => [x.street, [x.zip, x.city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'fehlt'

function account(p: Papers): Content[] {
  const s = p.statement
  const plan = p.claim.plan ? (JSON.parse(p.claim.plan) as Plan) : null
  const rates = plan ? paymentPlan(p.entries, plan.first, plan.monthly, today(), p.claim.creditOrder) : null
  return [
    facts([['Gläubiger', p.client.name], ['Schuldner', p.debtor?.name ?? 'fehlt'], ['Grund', p.claim.reason ?? p.claim.title], ...(p.claim.titleKind ? [['Titel', `${titleKinds[p.claim.titleKind]} vom ${formatDate(p.claim.titleDate)}, ${p.claim.titleRef ?? ''}`] as [string, string]] : [])]),
    h2('Verlauf'),
    table(['Datum', 'Vorgang', 'Betrag', 'Kosten', 'Zinsen', 'Hauptforderung', 'Offen'], s.lines.map((l) => [formatDate(l.date), l.text, l.amount, l.costs || null, l.interest || null, l.principal || null, l.balance]), { widths: ['auto', '*', 'auto', 'auto', 'auto', 'auto', 'auto'] }),
    h2(`Offen am ${formatDate(today())}`),
    table(['', 'Betrag in €'], [['Hauptforderung', s.principal], ['Zinsen', s.interest], ['Kosten', s.costs], ['Zusammen', s.total]], { bold: [3] }),
    small(`Zinsen je weiterem Tag ${formatCents(s.perDay)} €. Zahlungen werden ${p.claim.creditOrder === 'loan' ? 'nach § 497 Abs. 3 BGB zuerst auf Kosten, dann auf die Hauptforderung, zuletzt auf Zinsen' : 'nach § 367 Abs. 1 BGB zuerst auf Kosten, dann auf Zinsen, zuletzt auf die Hauptforderung'} angerechnet. Verzugszinsen: §§ 247, 288 BGB.`),
    ...(rates && plan ? [h2(`Noch zu zahlende Raten: ${formatEuro(plan.monthly)} im Monat seit ${formatDate(plan.first)}`), table(['Rate', 'Fällig am', 'Betrag', 'Danach offen'], rates.rates.map((r) => [String(r.no), formatDate(r.date), r.amount, r.rest])), small(`Bis dahin kommen an Zinsen dazu: ${formatEuro(rates.interest)}.`)] : []),
  ]
}

const runs = (rows: InterestRow[]) => rows.map((r) => `${r.rate.toLocaleString('de-DE')} ${r.points ? 'Punkte über Basiszinssatz' : '%'} seit ${formatDate(r.from)}`).join(', ') || 'ohne'
/** Everything the online form of the Mahngerichte asks for, in its order. */
function courtOrder(p: Papers): Content[] {
  const b = orderBasis(p.entries, p.claim.creditOrder, today(), p.vat)
  const { court, lawyer, credit } = orderCosts(b, p.vat)
  const catalogue = dunning.catalogue.find(([no]) => no === p.claim.catalogue)
  const missing = [!p.debtor && 'Schuldner', p.debtor && !p.debtor.street && 'Straße des Schuldners', !catalogue && 'Katalognummer', !p.client.street && 'Straße des Gläubigers'].filter(Boolean)
  return [
    ...(missing.length ? [warning(`Vor dem Antrag ergänzen: ${missing.join(', ')}.`)] : []),
    ...(p.matter.area === 'labour' ? [warning('Ansprüche aus einem Arbeitsverhältnis gehören vor das Arbeitsgericht, auch im Mahnverfahren (§ 46a ArbGG). Dieses Blatt gilt für die zentralen Mahngerichte.')] : []),
    ...unsure(p),
    h2('1. Mahngericht'), { text: `${(dunning.courts as Record<string, string>)[p.client.state] ?? 'nach dem Sitz des Antragstellers'} (§ 689 Abs. 2 ZPO, Sitz des Antragstellers)` },
    h2('2. Antragsteller'), facts([['Name', p.client.name], ['Vertreten durch', p.client.contact ?? ''], ['Anschrift', place(p.client)], ['Konto', p.client.iban ? formatIban(p.client.iban) : ''], ['Vorsteuerabzug', p.deducts ? 'ja' : 'nein']]),
    h2('3. Prozessbevollmächtigter'), facts([['Name', p.firm.name], ['Anschrift', place(p.firm)], ['Geschäftszeichen', p.matter.number], ['Kennziffer', 'falls vergeben, bitte eintragen']]),
    h2('4. Antragsgegner'), facts([['Name', p.debtor?.name ?? 'fehlt'], ['Vertreten durch', p.debtor?.represented ?? ''], ['Anschrift', p.debtor ? place(p.debtor) : 'fehlt']]),
    h2('5. Hauptforderung'), table(['Katalog', 'Grund', 'Vom', 'Betrag', 'Zinsen'], b.main.map((m) => [catalogue ? `${catalogue[0]} ${catalogue[1]}` : 'fehlt', m.entry.text, formatDate(m.entry.date), m.open, runs(m.running)]), { widths: [110, '*', 'auto', 'auto', 130] }),
    ...(p.statement.paid ? [small(`Gezahlt sind ${formatEuro(p.statement.paid)}. Alle Beträge sind der Rest nach Anrechnung (${p.claim.creditOrder === 'loan' ? '§ 497 Abs. 3' : '§ 367 Abs. 1'} BGB).`)] : []),
    h2('6. Nebenforderungen'), b.interest || b.costs.length ? table(['', 'Vom', 'Betrag'], [...(b.interest ? [[`Ausgerechnete Zinsen vom ${formatDate(b.interest.from)} bis ${formatDate(b.interest.to)}`, '', b.interest.amount]] : []), ...b.costs.map((e) => [e.running ? `${e.text}, Zinsen: ${runs([e.running])}` : e.text, formatDate(e.date), e.amount])]) : { text: 'Keine.' },
    h2('7. Kosten des Mahnverfahrens'), table(['', 'Vorschrift', 'Betrag'], [[court.label, court.law, court.fee], ...lines(lawyer).map((l) => [l.label, l.law, l.amount]), ['Zusammen', '', court.fee + lawyer.total]], { bold: [lines(lawyer).length + 1] }),
    small(`Wert ${formatEuro(b.value)}: die noch offene Hauptforderung ohne Zinsen und Kosten (§ 43 GKG, § 23 RVG).${credit ? ` In den Online-Mahnantrag gehört als Minderungsbetrag der Gebühr Nr. 3305: ${formatEuro(credit)}.` : ''}`),
    h2('8. Bei Widerspruch'), { text: `Streitiges Verfahren vor: ${p.matter.court ?? `dem ${b.value > 10_000_00 && p.claim.catalogue !== 19 ? 'Landgericht' : 'Amtsgericht'} am Sitz des Schuldners`} (Gerichtsstand §§ 12 ff., 29 ZPO; Amtsgericht bis 10.000 € und bei Wohnraum, § 23 GVG)` },
    small('Datenblatt für den Online-Mahnantrag (www.online-mahnantrag.de). Rechtsanwälte müssen den Antrag in maschinell lesbarer Form stellen (§ 702 Abs. 2 ZPO): als Datei aus dem Online-Mahnantrag über beA. Mit einer Kennziffer der Mahngerichte entsteht die Datei auch hier, im Forderungskonto unter Mahnbescheid. Die Mitteilung, ob der Anspruch von einer Gegenleistung abhängt und ob sie erbracht ist, gehört dazu (§ 690 Abs. 1 Nr. 4 ZPO).'),
  ]
}

/** § 699 ZPO: everything the application for the Vollstreckungsbescheid asks for. */
function enforcementOrder(p: Papers): Content[] {
  const c = p.claim
  const { value } = orderBasis(p.entries, c.creditOrder, today(), p.vat)
  const costs = enforcementOrderCosts(c.orderServed ? orderBasis(p.entries, c.creditOrder, c.orderServed, p.vat).value : value, value, p.vat)
  const since = p.entries.filter((e) => e.kind === 'payment' && (!c.orderServed || e.date >= c.orderServed))
  const [first, last] = c.orderServed ? [addDays(computePeriod(periodRule('widerspruchMb')!, c.orderServed, p.matter.state).due, 1), computePeriod(periodRule('antragVb')!, c.orderServed, p.matter.state).due] : [null, null]
  return [
    ...(c.orderServed && c.orderRef ? [] : [warning('Vor dem Antrag unter Grundlage ergänzen: Geschäftsnummer des Mahngerichts und Tag der Zustellung.')]),
    ...(since.length && !p.entries.some((e) => e.costKind === 'order') ? [warning('Die Kosten des Mahnbescheids stehen noch nicht im Forderungskonto. Zahlungen gehen zuerst auf Kosten (§ 367 Abs. 1 BGB); bitte eintragen, sonst ist der Rest der Hauptforderung zu niedrig.')] : []),
    ...unsure(p),
    h2('1. Mahnverfahren'), facts([['Mahngericht', (dunning.courts as Record<string, string>)[p.client.state] ?? ''], ['Geschäftsnummer', c.orderRef ?? 'fehlt'], ['Mahnbescheid zugestellt am', formatDate(c.orderServed) || 'fehlt'], ['Antrag frühestens am', first ? `${formatDate(first)}, nach Ablauf der Widerspruchsfrist` : ''], ['Antrag spätestens am', last ? `${formatDate(last)} (§ 701 ZPO)` : '']]),
    h2('2. Parteien'), facts([['Antragsteller', `${p.client.name}, ${place(p.client)}`], ['Vorsteuerabzug', p.deducts ? 'ja' : 'nein'], ['Antragsgegner', p.debtor ? `${p.debtor.name}, ${place(p.debtor)}` : 'fehlt'], ['Unser Zeichen', p.matter.number]]),
    h2('3. Zahlungen auf den Mahnbescheid'), ...(since.length ? [table(['Datum', 'Zahlung', 'Betrag in €'], since.map((e) => [formatDate(e.date), e.text, e.amount])), small(`Danach offen: ${formatEuro(p.statement.principal)} Hauptforderung, ${formatEuro(p.statement.interest)} Zinsen und ${formatEuro(p.statement.costs)} Kosten.`)] : [{ text: 'Der Antragsgegner hat keine Zahlungen geleistet.' }]),
    h2('4. Kosten des Vollstreckungsbescheids'), table(['', 'Vorschrift', 'Betrag'], [...costs.map((l) => [l.label, l.law, l.amount]), ['Zusammen', '', sum(costs.map((l) => l.amount))]], { bold: [costs.length] }),
    small(`Wert ${formatEuro(value)}: die noch offene Hauptforderung. Die Pauschale Nr. 7002 entsteht mit dem Mahnbescheid zusammen nur einmal, höchstens 20,00 €. Das Gericht erhebt keine weitere Gebühr.`),
    h2('5. Zustellung'), { text: 'Durch das Gericht von Amts wegen, wenn nichts anderes beantragt wird (§ 699 Abs. 4 ZPO). Der Vollstreckungsbescheid steht einem vorläufig vollstreckbaren Versäumnisurteil gleich (§ 700 Abs. 1 ZPO).' },
    small('Datenblatt für den Antrag auf Erlass eines Vollstreckungsbescheids im Online-Mahnantrag oder auf dem Vordruck, den das Mahngericht mit der Zustellungsnachricht schickt. Ob und welche Zahlungen eingegangen sind, muss der Antrag erklären (§ 699 Abs. 1 ZPO).'),
  ]
}

const papers = { konto: { title: 'Forderungskonto', make: account, landscape: true }, mahnantrag: { title: 'Datenblatt Mahnbescheid', make: courtOrder, landscape: false }, vollstreckungsbescheid: { title: 'Datenblatt Vollstreckungsbescheid', make: enforcementOrder, landscape: false } } as const

const orderParty = (name: string, kind: 'mr' | 'ms' | 'company', at: { street?: string | null; zip?: string | null; city?: string | null }, representative: string | null): OrderParty => {
  const p = personOf({ ...at, name })
  return { kind, name: kind === 'company' ? name : p.name, firstName: kind === 'company' ? '' : p.firstName, street: at.street ?? '', zip: p.zip, city: p.city, representative: representative ?? '' }
}
const zOrder = z.object({ file: z.string(), court: z.coerce.number().int().min(0).max(1), service: z.enum(['0', '1']), trial: z.enum(['0', '1']), zip: z.string().regex(/^\d{5}$/, 'Bitte Postleitzahl und Ort des Prozessgerichts eintragen'), city: z.string().trim().min(2, 'Bitte Postleitzahl und Ort des Prozessgerichts eintragen').max(30), debtor: z.enum(['mr', 'ms', 'company']), creditor: z.enum(['mr', 'ms', 'company']) })

export const claimRoutes = {
  /** Application as a file for the Mahngericht; the court's own test has never been run. */
  'GET /legal/matters/:id/eda/:claim': (c: RouteCtx) => {
    const matter = routeMatter(c)
    const claim = c.db.one<ClaimRow>('SELECT * FROM legalClaims WHERE id = ? AND matterId = ?', [Number(c.params.claim), matter.id])
    if (!claim) throw new AppError('Diese Forderung gibt es nicht.', undefined, 404)
    const options = zOrder.safeParse(Object.fromEntries(c.url.searchParams))
    if (!options.success) throw new AppError(options.error.issues[0]!.message)
    const o = options.data
    const client = getClient(c.db, matter.clientId)
    const debtor = partiesOf(c.db, matter.id).find((p) => p.id === claim.debtorId)
    if (!debtor?.street || !debtor.zip) throw new AppError('Bitte zuerst die Anschrift des Schuldners in der Akte ergänzen.')
    const [zip, city] = (dunning.offices as Record<string, string[][]>)[client.state]?.[o.court] ?? (dunning.offices as Record<string, string[][]>)[client.state]![0]!
    try {
      const { name, bytes } = courtOrderFile({
        key: legalSettings(c.db).courtKey, fileId: o.file, date: today(), version: pack.version, ref: matter.number, court: { zip: zip!, city: city! }, catalogue: claim.catalogue, dependsOnService: o.service === '1', contested: o.trial === '1', instructedOn: matter.opened, noInputTax: !inputTaxOf(c.db, client, matter).deducts,
        creditor: orderParty(client.name, o.creditor, client, client.contact), debtor: orderParty(debtor.name, o.debtor, debtor, debtor.represented), trial: { zip: o.zip, city: o.city }, creditOrder: claim.creditOrder, entries: claimEntries(c.db, claim.id),
      })
      c.audit('eda', 'legalClaim', claim.id, { file: name })
      return fileResponse(bytes, name, 'application/octet-stream')
    } catch (cause) {
      if (cause instanceof RangeError) throw new AppError(cause.message)
      throw cause
    }
  },
  'GET /legal/matters/:id/claims/:claim/:paper': async (c: RouteCtx) => {
    const matter = routeMatter(c)
    const claim = c.db.one<ClaimRow>('SELECT * FROM legalClaims WHERE id = ? AND matterId = ?', [Number(c.params.claim), matter.id])
    const paper = papers[c.params.paper as keyof typeof papers]
    if (!claim || !paper) throw new AppError('Diese Forderung gibt es nicht.', undefined, 404)
    const entries = claimEntries(c.db, claim.id)
    const client = getClient(c.db, matter.clientId)
    const { deducts, doubt } = inputTaxOf(c.db, client, matter)
    const content = keep(paper.make({ deducts, doubt, vat: refundableVat(c.db, deducts), claim, matter, client, entries, debtor: partiesOf(c.db, matter.id).find((p) => p.id === claim.debtorId) ?? null, statement: claimStatement(entries, today(), claim.creditOrder), firm: getSetting<FirmProfile>(c.db, 'firm', { name: '' }) }))
    return fileResponse(await reportPdf(c.db, client, { title: paper.title, subtitle: `Akte ${matter.number}, ${claim.title}`, content, landscape: paper.landscape }), `${paper.title} ${matter.number.replace(/\W+/g, '-')}.pdf`, 'application/pdf', true)
  },
}
